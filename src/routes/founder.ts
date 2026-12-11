import express from 'express';
import type { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import QRCode from 'qrcode';
import { asc, desc, eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import {
  cafes,
  notifications,
  organizations,
  paymentRequests,
  paymentTransactions,
  platformAdmins,
  platformSettings,
  subscriptionAuditLogs,
  subscriptionPlans,
  subscriptions,
  users,
} from '../db/schema.ts';
import { ensureSeedData } from '../db/seed.ts';
import {
  requireFounderAuth,
  type AuthedRequest,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import {
  getAllPlans,
  getPlatformSettingsRow,
  serializePlan,
} from '../services/entitlements.ts';
import {
  activateVerifiedSubscription,
  getRazorpayCredentials,
} from '../services/payments.ts';

const qrUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});

const founderAuthLimiter = createRateLimiter({
  name: 'founder-auth',
  windowMs: 60 * 1000,
  maxRequests: 20,
});

function detectImageMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

function computeTrialMetricsAndRows(params: {
  allOrgs: Array<typeof organizations.$inferSelect>;
  allSubs: Array<typeof subscriptions.$inferSelect>;
  allUsers: Array<typeof users.$inferSelect>;
}) {
  const now = new Date();
  const orgMap = new Map(params.allOrgs.map((o) => [o.id, o]));
  const ownerByOrg = new Map<number, typeof users.$inferSelect>();
  for (const u of params.allUsers) {
    if (u.role === 'owner' && !ownerByOrg.has(u.organizationId)) {
      ownerByOrg.set(u.organizationId, u);
    }
  }

  // Deduplicate latest subscription per org for accurate org-level trial funnel stats
  const latestSubByOrg = new Map<number, typeof subscriptions.$inferSelect>();
  for (const s of [...params.allSubs].sort((a, b) => b.id - a.id)) {
    if (!latestSubByOrg.has(s.organizationId)) {
      latestSubByOrg.set(s.organizationId, s);
    }
  }

  const trialRows: Array<{
    subscriptionId: number;
    organizationId: number;
    organizationName: string;
    ownerName: string;
    ownerEmail: string;
    planCode: string;
    subscriptionStatus: string;
    trialStatus: 'active' | 'expired' | 'converted';
    trialStartedAt: string | null;
    trialEndsAt: string | null;
    trialConvertedAt: string | null;
    durationDays: number;
    daysRemaining: number;
  }> = [];

  for (const sub of latestSubByOrg.values()) {
    const org = orgMap.get(sub.organizationId);
    const hadTrial = Boolean(
      sub.isTrial ||
        org?.hasUsedTrial ||
        sub.trialEndsAt ||
        org?.trialEndsAt ||
        sub.status === 'trialing'
    );
    if (!hadTrial) continue;

    const convertedAt = sub.trialConvertedAt ?? org?.trialConvertedAt ?? null;
    const startedAt = sub.trialStartedAt ?? org?.trialStartedAt ?? sub.startsAt ?? null;
    const endsAt = sub.trialEndsAt ?? org?.trialEndsAt ?? null;

    let trialStatus: 'active' | 'expired' | 'converted';
    if (convertedAt || sub.status === 'active') {
      trialStatus = 'converted';
    } else if (sub.status === 'trialing' && (!endsAt || endsAt.getTime() > now.getTime())) {
      trialStatus = 'active';
    } else {
      trialStatus = 'expired';
    }

    const durationDays =
      startedAt && endsAt
        ? Math.max(1, Math.round((endsAt.getTime() - startedAt.getTime()) / 86400000))
        : 7;
    const daysRemaining =
      trialStatus === 'active' && endsAt
        ? Math.max(0, Math.ceil((endsAt.getTime() - now.getTime()) / 86400000))
        : 0;

    const owner = ownerByOrg.get(sub.organizationId);
    trialRows.push({
      subscriptionId: sub.id,
      organizationId: sub.organizationId,
      organizationName: org?.name ?? `Org #${sub.organizationId}`,
      ownerName: owner?.name ?? '—',
      ownerEmail: owner?.email ?? '—',
      planCode: org?.trialPlanCode ?? sub.planCode,
      subscriptionStatus: sub.status,
      trialStatus,
      trialStartedAt: startedAt ? startedAt.toISOString() : null,
      trialEndsAt: endsAt ? endsAt.toISOString() : null,
      trialConvertedAt: convertedAt ? convertedAt.toISOString() : null,
      durationDays,
      daysRemaining,
    });
  }

  trialRows.sort((a, b) => {
    const tA = a.trialStartedAt ? new Date(a.trialStartedAt).getTime() : 0;
    const tB = b.trialStartedAt ? new Date(b.trialStartedAt).getTime() : 0;
    return tB - tA || b.subscriptionId - a.subscriptionId;
  });

  const activeTrials = trialRows.filter((t) => t.trialStatus === 'active').length;
  const expiredTrials = trialRows.filter((t) => t.trialStatus === 'expired').length;
  const convertedTrials = trialRows.filter((t) => t.trialStatus === 'converted').length;
  const totalTrials = trialRows.length;
  const trialConversionRate =
    totalTrials > 0 ? Number(((convertedTrials / totalTrials) * 100).toFixed(1)) : 0;

  return {
    metrics: {
      totalTrials,
      activeTrials,
      expiredTrials,
      convertedTrials,
      trialConversionRate,
    },
    trials: trialRows,
  };
}

export const founderRouter = express.Router();

// Check whether Founder console has a password claimed yet (safe metadata only)
founderRouter.get('/api/founder/auth/status', async (_req: Request, res: Response) => {
  try {
    await ensureSeedData();
    const admins = await db.select().from(platformAdmins);
    const hasPasswordClaimed = admins.some((a) => Boolean(a.passwordHash));
    const founderEmails = admins.map((a) => a.email);
    res.json({
      hasPasswordClaimed,
      founderEmailHint: founderEmails[0] ?? '',
    });
  } catch (error) {
    console.error('Founder status error:', error);
    res.status(500).json({ error: 'Unable to check founder status.' });
  }
});

// One-time Founder First-Run Passcode Setup (atomically locks once claimed)
founderRouter.post(
  '/api/founder/auth/bootstrap',
  founderAuthLimiter,
  async (req: Request, res: Response) => {
    try {
      await ensureSeedData();
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const name = String(req.body?.name ?? 'Dineli Founder').trim() || 'Dineli Founder';
      const password = String(req.body?.password ?? '');

      if (!email || password.length < 8) {
        res.status(400).json({
          error: 'Founder email and password (minimum 8 characters) are required.',
        });
        return;
      }

      const existingAdmins = await db.select().from(platformAdmins);
      if (existingAdmins.some((a) => Boolean(a.passwordHash))) {
        res.status(409).json({
          error: 'Founder password has already been claimed. Sign in with your founder credentials or Google.',
        });
        return;
      }

      const hash = bcrypt.hashSync(password, 10);
      const [matching] = existingAdmins.filter((a) => a.email === email);
      let adminRow: typeof platformAdmins.$inferSelect;
      if (matching) {
        const [updated] = await db
          .update(platformAdmins)
          .set({ passwordHash: hash, name, lastLoginAt: new Date() })
          .where(eq(platformAdmins.id, matching.id))
          .returning();
        adminRow = updated;
      } else {
        const [inserted] = await db
          .insert(platformAdmins)
          .values({
            email,
            name,
            passwordHash: hash,
            role: 'founder',
            isActive: true,
            lastLoginAt: new Date(),
          })
          .returning();
        adminRow = inserted;
      }

      req.session.founder_admin_id = adminRow.id;
      req.session.founder_email = adminRow.email;
      req.session.founder_name = adminRow.name;
      req.session.founder_role = adminRow.role;

      res.status(201).json({
        success: true,
        admin: { id: adminRow.id, email: adminRow.email, name: adminRow.name, role: adminRow.role },
      });
    } catch (error) {
      console.error('Founder bootstrap error:', error);
      res.status(500).json({ error: 'Unable to claim founder access.' });
    }
  }
);

founderRouter.post(
  '/api/founder/auth/login',
  founderAuthLimiter,
  async (req: Request, res: Response) => {
    try {
      await ensureSeedData();
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const password = String(req.body?.password ?? '');
      if (!email || !password) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      const [admin] = await db
        .select()
        .from(platformAdmins)
        .where(eq(platformAdmins.email, email))
        .limit(1);

      if (!admin || !admin.isActive || !admin.passwordHash || !bcrypt.compareSync(password, admin.passwordHash)) {
        res.status(401).json({ error: 'Invalid founder credentials.' });
        return;
      }

      await db
        .update(platformAdmins)
        .set({ lastLoginAt: new Date() })
        .where(eq(platformAdmins.id, admin.id));

      req.session.founder_admin_id = admin.id;
      req.session.founder_email = admin.email;
      req.session.founder_name = admin.name;
      req.session.founder_role = admin.role;

      res.json({
        success: true,
        admin: { id: admin.id, email: admin.email, name: admin.name, role: admin.role },
      });
    } catch (error) {
      console.error('Founder login error:', error);
      res.status(500).json({ error: 'Unable to sign in.' });
    }
  }
);

founderRouter.post(
  '/api/founder/auth/firebase-sync',
  async (req: Request, res: Response) => {
    try {
      await ensureSeedData();
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Missing Firebase token.' });
        return;
      }
      const decoded = await adminAuth.verifyIdToken(authHeader.slice('Bearer '.length).trim());
      const email = (decoded.email ?? '').trim().toLowerCase();

      const [admin] = await db
        .select()
        .from(platformAdmins)
        .where(eq(platformAdmins.email, email))
        .limit(1);

      if (!admin || !admin.isActive) {
        res.status(403).json({
          error: `Google account "${email}" is not authorized as a Dineli platform administrator.`,
        });
        return;
      }

      await db
        .update(platformAdmins)
        .set({ uid: decoded.uid, lastLoginAt: new Date() })
        .where(eq(platformAdmins.id, admin.id));

      res.json({
        success: true,
        admin: { id: admin.id, email: admin.email, name: admin.name, role: admin.role },
      });
    } catch (error) {
      console.error('Founder firebase sync error:', error);
      res.status(401).json({ error: 'Unable to verify Google Founder sign-in.' });
    }
  }
);

founderRouter.post('/api/founder/auth/logout', (req: Request, res: Response) => {
  delete req.session.founder_admin_id;
  delete req.session.founder_email;
  delete req.session.founder_name;
  delete req.session.founder_role;
  res.json({ success: true });
});

founderRouter.get(
  '/api/founder/auth/me',
  requireFounderAuth,
  (req: AuthedRequest, res: Response) => {
    res.json({ admin: req.founderAdmin });
  }
);

// =========================================================================
// Founder Dashboard Overview & Revenue Analytics
// =========================================================================
founderRouter.get(
  '/api/founder/overview',
  requireFounderAuth,
  async (_req: AuthedRequest, res: Response) => {
    try {
      const [allOrgs, allCafes, allUsers, allSubs, allReqs, allTxns, plans, logs] =
        await Promise.all([
          db.select().from(organizations),
          db.select().from(cafes),
          db.select().from(users),
          db.select().from(subscriptions),
          db.select().from(paymentRequests),
          db.select().from(paymentTransactions),
          getAllPlans(true),
          db
            .select()
            .from(subscriptionAuditLogs)
            .orderBy(desc(subscriptionAuditLogs.createdAt))
            .limit(20),
        ]);

      const owners = allUsers.filter((u) => u.role === 'owner');
      const verifiedTxns = allTxns.filter(
        (t) => t.status === 'verified' || t.status === 'captured'
      );
      const pendingUpiReqs = allReqs.filter(
        (r) => r.paymentMethod === 'upi_direct' && (r.status === 'pending' || r.status === 'submitted')
      );
      const failedTxns = allTxns.filter((t) => t.status === 'failed');
      const refundedTxns = allTxns.filter((t) => t.status === 'refunded');

      const totalCollectedRevenue = verifiedTxns.reduce((s, t) => s + t.amount, 0);
      const pendingPaymentValue = pendingUpiReqs.reduce((s, r) => s + r.amount, 0);
      const failedPaymentValue = failedTxns.reduce((s, t) => s + t.amount, 0);
      const refundedValue = refundedTxns.reduce((s, t) => s + t.amount, 0);

      // Monthly recurring revenue from active subscriptions
      const planMap = new Map(plans.map((p) => [p.code, p]));
      const activeSubs = allSubs.filter((s) => s.status === 'active');
      const mrr = activeSubs.reduce((sum, s) => {
        const plan = planMap.get(s.planCode);
        if (s.billingCycle === 'yearly') {
          return sum + (s.amount > 0 ? s.amount / 12 : (plan?.yearlyPrice ?? 0) / 12);
        }
        return sum + (s.amount > 0 ? s.amount : plan?.monthlyPrice ?? 0);
      }, 0);

      // Plan distribution
      const planDistribution = plans.map((p) => {
        const count = allSubs.filter((s) => s.planCode === p.code).length;
        return { planCode: p.code, planName: p.name, count };
      });

      // Monthly verified revenue trend (last 6 months)
      const monthBuckets = new Map<string, { label: string; revenue: number; count: number }>();
      const now = new Date();
      for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const label = d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
        monthBuckets.set(key, { label, revenue: 0, count: 0 });
      }
      for (const txn of verifiedTxns) {
        const dt = new Date(txn.verifiedAt ?? txn.createdAt);
        const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
        const b = monthBuckets.get(key);
        if (b) {
          b.revenue += txn.amount;
          b.count += 1;
        }
      }

      const trialSummary = computeTrialMetricsAndRows({
        allOrgs,
        allSubs,
        allUsers,
      });

      res.json({
        kpis: {
          totalCafes: allCafes.length,
          activeCafes: allCafes.filter((c) => c.isActive).length,
          totalOwners: owners.length,
          totalOrganizations: allOrgs.length,
          activeSubscriptions: activeSubs.length,
          trialingSubscriptions: trialSummary.metrics.activeTrials,
          activeTrials: trialSummary.metrics.activeTrials,
          expiredTrials: trialSummary.metrics.expiredTrials,
          convertedTrials: trialSummary.metrics.convertedTrials,
          totalTrials: trialSummary.metrics.totalTrials,
          trialConversionRate: trialSummary.metrics.trialConversionRate,
          pendingSubscriptions: allSubs.filter((s) => s.status === 'pending_payment').length,
          expiredSubscriptions: allSubs.filter((s) => s.status === 'expired').length,
          cancelledSubscriptions: allSubs.filter(
            (s) => s.status === 'cancelled' || s.status === 'cancellation_requested'
          ).length,
          pendingUpiPayments: pendingUpiReqs.length,
          verifiedPayments: verifiedTxns.length,
          totalCollectedRevenue: Number(totalCollectedRevenue.toFixed(2)),
          pendingPaymentValue: Number(pendingPaymentValue.toFixed(2)),
          failedPaymentValue: Number(failedPaymentValue.toFixed(2)),
          refundedValue: Number(refundedValue.toFixed(2)),
          mrr: Number(mrr.toFixed(2)),
        },
        planDistribution,
        revenueTrend: Array.from(monthBuckets.values()),
        recentAuditLogs: logs,
      });
    } catch (error) {
      console.error('Founder overview error:', error);
      res.status(500).json({ error: 'Failed to load founder dashboard.' });
    }
  }
);

// =========================================================================
// Cafes, Organizations & Owners Management
// =========================================================================
founderRouter.get(
  '/api/founder/cafes',
  requireFounderAuth,
  async (_req: AuthedRequest, res: Response) => {
    try {
      const [allOrgs, allCafes, allUsers, allSubs, allReqs] = await Promise.all([
        db.select().from(organizations).orderBy(desc(organizations.createdAt)),
        db.select().from(cafes).orderBy(desc(cafes.createdAt)),
        db.select().from(users),
        db.select().from(subscriptions),
        db.select().from(paymentRequests).orderBy(desc(paymentRequests.createdAt)),
      ]);

      const orgMap = new Map(allOrgs.map((o) => [o.id, o]));
      const subMap = new Map(allSubs.map((s) => [s.organizationId, s]));

      const cafeList = allCafes.map((c) => {
        const org = orgMap.get(c.organizationId);
        const sub = subMap.get(c.organizationId);
        const owner = allUsers.find(
          (u) => u.organizationId === c.organizationId && u.role === 'owner'
        );
        const payments = allReqs
          .filter((r) => r.organizationId === c.organizationId)
          .map((r) => ({
            id: r.id,
            amount: r.amount,
            method: r.paymentMethod,
            status: r.status,
            utrReference: r.utrReference,
            createdAt: r.createdAt,
          }));
        return {
          ...c,
          organizationName: org?.name ?? c.name,
          isSuspended: org?.isSuspended ?? false,
          suspensionReason: org?.suspensionReason ?? null,
          subscriptionPlan: sub?.planCode ?? org?.subscriptionPlan ?? 'starter',
          subscriptionStatus: sub?.status ?? org?.subscriptionStatus ?? 'active',
          billingCycle: sub?.billingCycle ?? org?.billingCycle ?? 'monthly',
          renewalDate: (sub?.renewalDate ?? org?.renewalDate)?.toISOString() ?? null,
          ownerName: owner?.name ?? '—',
          ownerEmail: owner?.email ?? c.email ?? '—',
          ownerLastLoginAt: owner?.lastLoginAt?.toISOString() ?? null,
          paymentHistory: payments,
        };
      });

      const ownerList = allUsers
        .filter((u) => u.role === 'owner')
        .map((u) => {
          const org = orgMap.get(u.organizationId);
          const sub = subMap.get(u.organizationId);
          const branches = allCafes.filter((c) => c.organizationId === u.organizationId);
          return {
            id: u.id,
            name: u.name,
            email: u.email,
            isActive: u.isActive,
            lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
            createdAt: u.createdAt.toISOString(),
            organizationId: u.organizationId,
            organizationName: org?.name ?? '',
            isSuspended: org?.isSuspended ?? false,
            subscriptionPlan: sub?.planCode ?? org?.subscriptionPlan ?? 'starter',
            subscriptionStatus: sub?.status ?? org?.subscriptionStatus ?? 'active',
            branchCount: branches.length,
            branches: branches.map((b) => ({ id: b.id, name: b.name, slug: b.slug })),
          };
        });

      res.json({ cafes: cafeList, owners: ownerList });
    } catch (error) {
      console.error('Founder cafes error:', error);
      res.status(500).json({ error: 'Failed to load cafés and owners.' });
    }
  }
);

founderRouter.patch(
  '/api/founder/organizations/:id/suspend',
  requireFounderAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const orgId = Number(req.params.id);
      const suspend = Boolean(req.body?.suspend);
      const reason = String(req.body?.reason ?? '').trim();

      if (suspend && !reason) {
        res.status(400).json({ error: 'Provide an audit reason when suspending an account.' });
        return;
      }

      const [org] = await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);
      if (!org) {
        res.status(404).json({ error: 'Organization not found.' });
        return;
      }

      await db
        .update(organizations)
        .set({
          isSuspended: suspend,
          suspensionReason: suspend ? reason : null,
        })
        .where(eq(organizations.id, orgId));

      await db
        .update(cafes)
        .set({ isActive: !suspend })
        .where(eq(cafes.organizationId, orgId));

      await db.insert(subscriptionAuditLogs).values({
        organizationId: orgId,
        actorType: 'founder_admin',
        actorEmail: req.founderAdmin!.email,
        action: suspend ? 'ACCOUNT_SUSPENDED' : 'ACCOUNT_ACTIVATED',
        details: suspend
          ? `Suspended "${org.name}": ${reason}`
          : `Re-activated "${org.name}"`,
      });

      res.json({ success: true, isSuspended: suspend });
    } catch (error) {
      console.error('Founder suspend error:', error);
      res.status(500).json({ error: 'Failed to update account status.' });
    }
  }
);

// =========================================================================
// Configurable Subscription Plans & Subscriptions Management
// =========================================================================
founderRouter.get(
  '/api/founder/plans',
  requireFounderAuth,
  async (_req: AuthedRequest, res: Response) => {
    try {
      const plans = await getAllPlans(true);
      res.json({ plans });
    } catch (error) {
      console.error('Founder plans error:', error);
      res.status(500).json({ error: 'Failed to load plans.' });
    }
  }
);

founderRouter.post(
  '/api/founder/plans',
  requireFounderAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const code = String(req.body?.code ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
      const name = String(req.body?.name ?? '').trim();
      if (!code || !name) {
        res.status(400).json({ error: 'Plan code and name are required.' });
        return;
      }

      const [created] = await db
        .insert(subscriptionPlans)
        .values({
          code,
          name,
          tagline: String(req.body?.tagline ?? '').trim(),
          monthlyPrice: Number(req.body?.monthlyPrice) || 0,
          yearlyPrice: Number(req.body?.yearlyPrice) || 0,
          currency: 'INR',
          maxBranches: Math.max(1, Number(req.body?.maxBranches) || 1),
          maxStaff: Math.max(1, Number(req.body?.maxStaff) || 5),
          maxMenuItems: Math.max(10, Number(req.body?.maxMenuItems) || 150),
          maxMonthlyOrders: Math.max(0, Number(req.body?.maxMonthlyOrders) || 0),
          featuresJson: JSON.stringify(
            Array.isArray(req.body?.features) ? req.body.features : []
          ),
          hasAnalytics: Boolean(req.body?.hasAnalytics),
          hasAiFeatures: Boolean(req.body?.hasAiFeatures),
          hasPdfImport: Boolean(req.body?.hasPdfImport),
          hasReports: Boolean(req.body?.hasReports),
          hasStaffManagement: Boolean(req.body?.hasStaffManagement),
          supportLevel: String(req.body?.supportLevel ?? 'Standard support').trim(),
          trialDays: Math.max(0, Number(req.body?.trialDays) || 0),
          isTrialAvailable: Boolean(req.body?.isTrialAvailable),
          isActive: req.body?.isActive !== undefined ? Boolean(req.body.isActive) : true,
          sortOrder: Number(req.body?.sortOrder) || 10,
        })
        .returning();

      await db.insert(subscriptionAuditLogs).values({
        actorType: 'founder_admin',
        actorEmail: req.founderAdmin!.email,
        action: 'PLAN_CREATED',
        details: `Created subscription plan ${created.name} (${created.code}) at INR ${created.monthlyPrice}/mo`,
      });

      res.status(201).json({ plan: serializePlan(created) });
    } catch (error) {
      console.error('Create plan error:', error);
      res.status(400).json({ error: 'Failed to create plan (ensure code is unique).' });
    }
  }
);

founderRouter.put(
  '/api/founder/plans/:id',
  requireFounderAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const [existing] = await db
        .select()
        .from(subscriptionPlans)
        .where(eq(subscriptionPlans.id, id))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Plan not found.' });
        return;
      }

      const [updated] = await db
        .update(subscriptionPlans)
        .set({
          name: String(req.body?.name ?? existing.name).trim(),
          tagline: String(req.body?.tagline ?? existing.tagline).trim(),
          monthlyPrice:
            req.body?.monthlyPrice !== undefined ? Number(req.body.monthlyPrice) : existing.monthlyPrice,
          yearlyPrice:
            req.body?.yearlyPrice !== undefined ? Number(req.body.yearlyPrice) : existing.yearlyPrice,
          maxBranches:
            req.body?.maxBranches !== undefined
              ? Math.max(1, Number(req.body.maxBranches))
              : existing.maxBranches,
          maxStaff:
            req.body?.maxStaff !== undefined
              ? Math.max(1, Number(req.body.maxStaff))
              : existing.maxStaff,
          maxMenuItems:
            req.body?.maxMenuItems !== undefined
              ? Math.max(10, Number(req.body.maxMenuItems))
              : existing.maxMenuItems,
          maxMonthlyOrders:
            req.body?.maxMonthlyOrders !== undefined
              ? Math.max(0, Number(req.body.maxMonthlyOrders))
              : existing.maxMonthlyOrders,
          featuresJson: Array.isArray(req.body?.features)
            ? JSON.stringify(req.body.features)
            : existing.featuresJson,
          hasAnalytics:
            req.body?.hasAnalytics !== undefined ? Boolean(req.body.hasAnalytics) : existing.hasAnalytics,
          hasAiFeatures:
            req.body?.hasAiFeatures !== undefined ? Boolean(req.body.hasAiFeatures) : existing.hasAiFeatures,
          hasPdfImport:
            req.body?.hasPdfImport !== undefined ? Boolean(req.body.hasPdfImport) : existing.hasPdfImport,
          hasReports:
            req.body?.hasReports !== undefined ? Boolean(req.body.hasReports) : existing.hasReports,
          hasStaffManagement:
            req.body?.hasStaffManagement !== undefined
              ? Boolean(req.body.hasStaffManagement)
              : existing.hasStaffManagement,
          supportLevel: String(req.body?.supportLevel ?? existing.supportLevel).trim(),
          trialDays:
            req.body?.trialDays !== undefined
              ? Math.max(0, Number(req.body.trialDays))
              : existing.trialDays,
          isTrialAvailable:
            req.body?.isTrialAvailable !== undefined
              ? Boolean(req.body.isTrialAvailable)
              : existing.isTrialAvailable,
          isActive: req.body?.isActive !== undefined ? Boolean(req.body.isActive) : existing.isActive,
          updatedAt: new Date(),
        })
        .where(eq(subscriptionPlans.id, id))
        .returning();

      await db.insert(subscriptionAuditLogs).values({
        actorType: 'founder_admin',
        actorEmail: req.founderAdmin!.email,
        action: 'PLAN_UPDATED',
        details: `Updated ${updated.name} (INR ${updated.monthlyPrice}/mo, ${updated.yearlyPrice}/yr, ${updated.maxBranches} branches, ${updated.maxMenuItems} menu items)`,
      });

      res.json({ plan: serializePlan(updated) });
    } catch (error) {
      console.error('Update plan error:', error);
      res.status(500).json({ error: 'Failed to update plan.' });
    }
  }
);

founderRouter.get(
  '/api/founder/subscriptions',
  requireFounderAuth,
  async (_req: AuthedRequest, res: Response) => {
    try {
      const [allSubs, allOrgs] = await Promise.all([
        db.select().from(subscriptions).orderBy(desc(subscriptions.updatedAt)),
        db.select().from(organizations),
      ]);
      const orgMap = new Map(allOrgs.map((o) => [o.id, o]));
      res.json({
        subscriptions: allSubs.map((s) => ({
          ...s,
          organizationName: orgMap.get(s.organizationId)?.name ?? `Org #${s.organizationId}`,
          isSuspended: orgMap.get(s.organizationId)?.isSuspended ?? false,
        })),
      });
    } catch (error) {
      console.error('Founder subscriptions list error:', error);
      res.status(500).json({ error: 'Failed to load subscriptions.' });
    }
  }
);

founderRouter.post(
  '/api/founder/subscriptions/:id/extend',
  requireFounderAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const extendDays = Math.max(1, Math.min(365, Number(req.body?.days) || 30));
      const reason = String(req.body?.reason ?? '').trim();
      const status = req.body?.status ? String(req.body.status).trim() : null;

      if (!reason) {
        res.status(400).json({ error: 'Audit reason is required to modify a subscription.' });
        return;
      }

      const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.id, id)).limit(1);
      if (!sub) {
        res.status(404).json({ error: 'Subscription not found.' });
        return;
      }

      const baseDate = sub.expiryDate > new Date() ? sub.expiryDate : new Date();
      const nextDate = new Date(baseDate.getTime() + extendDays * 86400000);
      const nextStatus = status || 'active';

      await db
        .update(subscriptions)
        .set({
          status: nextStatus,
          renewalDate: nextDate,
          expiryDate: nextDate,
          updatedAt: new Date(),
        })
        .where(eq(subscriptions.id, id));

      await db
        .update(organizations)
        .set({
          subscriptionStatus: nextStatus,
          renewalDate: nextDate,
          expiryDate: nextDate,
        })
        .where(eq(organizations.id, sub.organizationId));

      await db.insert(subscriptionAuditLogs).values({
        organizationId: sub.organizationId,
        actorType: 'founder_admin',
        actorEmail: req.founderAdmin!.email,
        action: 'SUBSCRIPTION_EXTENDED',
        details: `Extended subscription #${id} by ${extendDays} days (status: ${nextStatus}). Reason: ${reason}`,
      });

      res.json({ success: true, nextExpiry: nextDate.toISOString(), status: nextStatus });
    } catch (error) {
      console.error('Extend subscription error:', error);
      res.status(500).json({ error: 'Failed to extend subscription.' });
    }
  }
);

// =========================================================================
// Founder Free Trial Management, Policy & Conversion Analytics
// =========================================================================
founderRouter.get(
  '/api/founder/trials',
  requireFounderAuth,
  async (_req: AuthedRequest, res: Response) => {
    try {
      const [settings, plans, allOrgs, allSubs, allUsers] = await Promise.all([
        getPlatformSettingsRow(),
        getAllPlans(true),
        db.select().from(organizations),
        db.select().from(subscriptions),
        db.select().from(users),
      ]);

      const { metrics, trials } = computeTrialMetricsAndRows({
        allOrgs,
        allSubs,
        allUsers,
      });

      res.json({
        policy: {
          trialEnabled: Boolean(settings?.trialEnabled ?? true),
          trialDurationDays: Math.max(1, settings?.trialDurationDays ?? 7),
          defaultTrialPlanCode: settings?.defaultTrialPlanCode || 'professional',
          trialMaxBranches: settings?.trialMaxBranches ?? 3,
          trialMaxStaff: settings?.trialMaxStaff ?? 15,
          trialMaxMenuItems: settings?.trialMaxMenuItems ?? 600,
          trialMaxMonthlyOrders: settings?.trialMaxMonthlyOrders ?? 8000,
          trialHasAnalytics: Boolean(settings?.trialHasAnalytics ?? true),
          trialHasAiFeatures: Boolean(settings?.trialHasAiFeatures ?? false),
          trialHasPdfImport: Boolean(settings?.trialHasPdfImport ?? true),
          trialHasReports: Boolean(settings?.trialHasReports ?? true),
          trialHasStaffManagement: Boolean(settings?.trialHasStaffManagement ?? true),
        },
        availablePlans: plans.map((p) => ({ code: p.code, name: p.name })),
        metrics,
        trials,
      });
    } catch (error) {
      console.error('Founder trials fetch error:', error);
      res.status(500).json({ error: 'Failed to load trial policy & tracker.' });
    }
  }
);

founderRouter.put(
  '/api/founder/trials/policy',
  requireFounderAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const current = await getPlatformSettingsRow();
      const trialEnabled =
        req.body?.trialEnabled !== undefined
          ? Boolean(req.body.trialEnabled)
          : Boolean(current?.trialEnabled ?? true);
      const trialDurationDays = Math.max(
        1,
        Math.min(
          90,
          Number.parseInt(String(req.body?.trialDurationDays ?? current?.trialDurationDays ?? 7), 10) || 7
        )
      );
      const requestedPlan = String(
        req.body?.defaultTrialPlanCode ?? current?.defaultTrialPlanCode ?? 'professional'
      )
        .trim()
        .toLowerCase();

      const plans = await getAllPlans(true);
      const validPlan = plans.find((p) => p.code.toLowerCase() === requestedPlan);
      if (!validPlan) {
        res.status(400).json({ error: `Invalid default trial plan "${requestedPlan}".` });
        return;
      }

      const trialMaxBranches = Math.max(
        1,
        Math.min(100, Number(req.body?.trialMaxBranches ?? current?.trialMaxBranches ?? 3) || 3)
      );
      const trialMaxStaff = Math.max(
        1,
        Math.min(500, Number(req.body?.trialMaxStaff ?? current?.trialMaxStaff ?? 15) || 15)
      );
      const trialMaxMenuItems = Math.max(
        10,
        Math.min(20000, Number(req.body?.trialMaxMenuItems ?? current?.trialMaxMenuItems ?? 600) || 600)
      );
      const trialMaxMonthlyOrders = Math.max(
        0,
        Number(req.body?.trialMaxMonthlyOrders ?? current?.trialMaxMonthlyOrders ?? 8000) || 0
      );

      const trialHasAnalytics =
        req.body?.trialHasAnalytics !== undefined
          ? Boolean(req.body.trialHasAnalytics)
          : Boolean(current?.trialHasAnalytics ?? true);
      const trialHasAiFeatures =
        req.body?.trialHasAiFeatures !== undefined
          ? Boolean(req.body.trialHasAiFeatures)
          : Boolean(current?.trialHasAiFeatures ?? false);
      const trialHasPdfImport =
        req.body?.trialHasPdfImport !== undefined
          ? Boolean(req.body.trialHasPdfImport)
          : Boolean(current?.trialHasPdfImport ?? true);
      const trialHasReports =
        req.body?.trialHasReports !== undefined
          ? Boolean(req.body.trialHasReports)
          : Boolean(current?.trialHasReports ?? true);
      const trialHasStaffManagement =
        req.body?.trialHasStaffManagement !== undefined
          ? Boolean(req.body.trialHasStaffManagement)
          : Boolean(current?.trialHasStaffManagement ?? true);

      const [updated] = await db
        .update(platformSettings)
        .set({
          trialEnabled,
          trialDurationDays,
          defaultTrialPlanCode: validPlan.code,
          trialMaxBranches,
          trialMaxStaff,
          trialMaxMenuItems,
          trialMaxMonthlyOrders,
          trialHasAnalytics,
          trialHasAiFeatures,
          trialHasPdfImport,
          trialHasReports,
          trialHasStaffManagement,
          updatedByAdminEmail: req.founderAdmin!.email,
          updatedAt: new Date(),
        })
        .where(eq(platformSettings.key, 'default'))
        .returning();

      await db.insert(subscriptionAuditLogs).values({
        actorType: 'founder_admin',
        actorEmail: req.founderAdmin!.email,
        action: 'TRIAL_POLICY_UPDATED',
        details: `Trial policy: ${trialEnabled ? 'ENABLED' : 'DISABLED'}, ${trialDurationDays} days on ${validPlan.name} (${trialMaxBranches} branches, ${trialMaxStaff} staff, ${trialMaxMenuItems} items)`,
      });

      res.json({
        success: true,
        policy: {
          trialEnabled: updated.trialEnabled,
          trialDurationDays: updated.trialDurationDays,
          defaultTrialPlanCode: updated.defaultTrialPlanCode,
          trialMaxBranches: updated.trialMaxBranches,
          trialMaxStaff: updated.trialMaxStaff,
          trialMaxMenuItems: updated.trialMaxMenuItems,
          trialMaxMonthlyOrders: updated.trialMaxMonthlyOrders,
          trialHasAnalytics: updated.trialHasAnalytics,
          trialHasAiFeatures: updated.trialHasAiFeatures,
          trialHasPdfImport: updated.trialHasPdfImport,
          trialHasReports: updated.trialHasReports,
          trialHasStaffManagement: updated.trialHasStaffManagement,
        },
      });
    } catch (error) {
      console.error('Update trial policy error:', error);
      res.status(500).json({ error: 'Failed to update trial policy.' });
    }
  }
);

founderRouter.post(
  '/api/founder/trials/:id/extend',
  requireFounderAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const subId = Number(req.params.id);
      const extendDays = Math.max(
        1,
        Math.min(90, Number.parseInt(String(req.body?.days ?? '7'), 10) || 7)
      );
      const reason = String(req.body?.reason ?? '').trim();

      if (!reason) {
        res.status(400).json({ error: 'Audit reason is required to extend a café trial.' });
        return;
      }

      const [sub] = await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, subId))
        .limit(1);

      if (!sub) {
        res.status(404).json({ error: 'Trial subscription not found.' });
        return;
      }

      const now = new Date();
      const baseDate =
        sub.trialEndsAt && sub.trialEndsAt.getTime() > now.getTime()
          ? sub.trialEndsAt
          : now;
      const nextEndsAt = new Date(baseDate.getTime() + extendDays * 86400000);

      await db
        .update(subscriptions)
        .set({
          status: 'trialing',
          isTrial: true,
          trialStartedAt: sub.trialStartedAt ?? sub.startsAt ?? now,
          trialEndsAt: nextEndsAt,
          renewalDate: nextEndsAt,
          expiryDate: nextEndsAt,
          updatedAt: now,
        })
        .where(eq(subscriptions.id, subId));

      await db
        .update(organizations)
        .set({
          subscriptionStatus: 'trialing',
          hasUsedTrial: true,
          trialEndsAt: nextEndsAt,
          renewalDate: nextEndsAt,
          expiryDate: nextEndsAt,
        })
        .where(eq(organizations.id, sub.organizationId));

      await db.insert(subscriptionAuditLogs).values({
        organizationId: sub.organizationId,
        actorType: 'founder_admin',
        actorEmail: req.founderAdmin!.email,
        action: 'TRIAL_EXTENDED',
        details: `Extended trial #${subId} by +${extendDays} day(s) until ${nextEndsAt.toLocaleDateString('en-GB')}. Reason: ${reason}`,
      });

      await db.insert(notifications).values({
        organizationId: sub.organizationId,
        cafeId: null,
        type: 'subscription',
        severity: 'info',
        title: `Free Trial Extended (+${extendDays} Days)`,
        message: `Your Dineli free trial has been extended until ${nextEndsAt.toLocaleDateString('en-GB')}. Reason: ${reason}`,
        isRead: false,
      });

      res.json({
        success: true,
        trialEndsAt: nextEndsAt.toISOString(),
        status: 'trialing',
      });
    } catch (error) {
      console.error('Extend trial error:', error);
      res.status(500).json({ error: 'Failed to extend trial.' });
    }
  }
);

// =========================================================================
// Founder Payment Verification & Revenue Operations
// =========================================================================
founderRouter.get(
  '/api/founder/payments',
  requireFounderAuth,
  async (_req: AuthedRequest, res: Response) => {
    try {
      const [reqs, txns, orgs, allCafes] = await Promise.all([
        db.select().from(paymentRequests).orderBy(desc(paymentRequests.createdAt)),
        db.select().from(paymentTransactions).orderBy(desc(paymentTransactions.createdAt)),
        db.select().from(organizations),
        db.select().from(cafes),
      ]);
      const orgMap = new Map(orgs.map((o) => [o.id, o]));
      const cafeMap = new Map(allCafes.map((c) => [c.id, c]));

      res.json({
        requests: reqs.map((r) => ({
          ...r,
          organizationName: orgMap.get(r.organizationId)?.name ?? `Org #${r.organizationId}`,
          cafeName: r.cafeId ? cafeMap.get(r.cafeId)?.name ?? '' : '',
        })),
        transactions: txns.map((t) => ({
          ...t,
          organizationName: orgMap.get(t.organizationId)?.name ?? `Org #${t.organizationId}`,
          cafeName: t.cafeId ? cafeMap.get(t.cafeId)?.name ?? '' : '',
        })),
      });
    } catch (error) {
      console.error('Founder payments error:', error);
      res.status(500).json({ error: 'Failed to load payment records.' });
    }
  }
);

founderRouter.post(
  '/api/founder/payments/:id/approve',
  requireFounderAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const reqId = Number(req.params.id);
      const [payReq] = await db
        .select()
        .from(paymentRequests)
        .where(eq(paymentRequests.id, reqId))
        .limit(1);

      if (!payReq) {
        res.status(404).json({ error: 'Payment request not found.' });
        return;
      }
      if (payReq.status === 'approved' || payReq.status === 'paid') {
        res.status(400).json({ error: 'This payment request has already been verified.' });
        return;
      }

      await db
        .update(paymentRequests)
        .set({
          status: 'approved',
          reviewedByAdminId: req.founderAdmin!.id,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(paymentRequests.id, reqId));

      await db
        .update(paymentTransactions)
        .set({
          status: 'verified',
          verifiedAt: new Date(),
        })
        .where(eq(paymentTransactions.paymentRequestId, reqId));

      await activateVerifiedSubscription({
        organizationId: payReq.organizationId,
        cafeId: payReq.cafeId,
        planCode: payReq.planCode,
        billingCycle: payReq.billingCycle === 'yearly' ? 'yearly' : 'monthly',
        amount: payReq.amount,
        currency: payReq.currency,
        paymentMethod: 'upi_direct',
        actorType: 'founder_admin',
        actorEmail: req.founderAdmin!.email,
        referenceLabel: payReq.utrReference || `UPI-${payReq.id}`,
      });

      res.json({ success: true });
    } catch (error) {
      console.error('Approve UPI payment error:', error);
      res.status(500).json({ error: 'Failed to approve payment request.' });
    }
  }
);

founderRouter.post(
  '/api/founder/payments/:id/reject',
  requireFounderAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const reqId = Number(req.params.id);
      const reason = String(req.body?.reason ?? '').trim();
      if (!reason) {
        res.status(400).json({ error: 'A rejection reason is required for the audit log.' });
        return;
      }

      const [payReq] = await db
        .select()
        .from(paymentRequests)
        .where(eq(paymentRequests.id, reqId))
        .limit(1);

      if (!payReq) {
        res.status(404).json({ error: 'Payment request not found.' });
        return;
      }

      await db
        .update(paymentRequests)
        .set({
          status: 'rejected',
          rejectionReason: reason,
          reviewedByAdminId: req.founderAdmin!.id,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(paymentRequests.id, reqId));

      await db
        .update(paymentTransactions)
        .set({
          status: 'rejected',
          failureReason: reason,
        })
        .where(eq(paymentTransactions.paymentRequestId, reqId));

      await db.insert(subscriptionAuditLogs).values({
        organizationId: payReq.organizationId,
        cafeId: payReq.cafeId,
        actorType: 'founder_admin',
        actorEmail: req.founderAdmin!.email,
        action: 'UPI_PAYMENT_REJECTED',
        details: `Rejected UPI payment #${reqId} (UTR: ${payReq.utrReference ?? 'N/A'}). Reason: ${reason}`,
      });

      res.json({ success: true });
    } catch (error) {
      console.error('Reject UPI payment error:', error);
      res.status(500).json({ error: 'Failed to reject payment request.' });
    }
  }
);

// =========================================================================
// Platform UPI & Production Deployment Settings
// =========================================================================
founderRouter.get(
  '/api/founder/settings',
  requireFounderAuth,
  async (_req: AuthedRequest, res: Response) => {
    try {
      const [settings] = await db
        .select()
        .from(platformSettings)
        .where(eq(platformSettings.key, 'default'))
        .limit(1);
      const rzp = getRazorpayCredentials();

      const sampleUpiId = settings?.upiId?.trim() || '';
      const sampleName = settings?.businessName?.trim() || 'DINELI';
      const upiPreviewQrDataUrl = sampleUpiId
        ? await QRCode.toDataURL(
            `upi://pay?pa=${encodeURIComponent(sampleUpiId)}&pn=${encodeURIComponent(sampleName)}&am=2499.00&cu=INR&tn=${encodeURIComponent('Dineli PROFESSIONAL monthly Subscription')}`,
            { width: 220, margin: 2, color: { dark: '#241610', light: '#FAF6F0' } }
          )
        : null;

      res.json({
        settings,
        upiPreviewQrDataUrl,
        envStatus: {
          baseUrlEnv: process.env['BASE_URL'] || '',
          razorpayKeyConfigured: Boolean(rzp.keyId),
          razorpaySecretConfigured: Boolean(rzp.keySecret),
          razorpayWebhookConfigured: Boolean(rzp.webhookSecret),
          razorpayMode: rzp.mode,
          geminiConfigured: Boolean(process.env['GEMINI_API_KEY']),
        },
      });
    } catch (error) {
      console.error('Founder settings error:', error);
      res.status(500).json({ error: 'Failed to load platform settings.' });
    }
  }
);

founderRouter.post(
  '/api/founder/settings/upload-upi-qr',
  requireFounderAuth,
  qrUpload.single('qr'),
  async (req: AuthedRequest, res: Response) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Please select a QR image file.' });
        return;
      }
      const mime = detectImageMime(req.file.buffer);
      if (!mime) {
        res.status(400).json({ error: 'QR image must be PNG, JPG, or WEBP.' });
        return;
      }
      const dataUrl = `data:${mime};base64,${req.file.buffer.toString('base64')}`;
      await db
        .update(platformSettings)
        .set({ upiQrDataUrl: dataUrl, updatedByAdminEmail: req.founderAdmin!.email, updatedAt: new Date() })
        .where(eq(platformSettings.key, 'default'));
      res.json({ upiQrDataUrl: dataUrl });
    } catch (error) {
      console.error('Upload UPI QR error:', error);
      res.status(500).json({ error: 'Failed to upload UPI QR image.' });
    }
  }
);

founderRouter.put(
  '/api/founder/settings',
  requireFounderAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const businessName = String(req.body?.businessName ?? 'DINELI').trim() || 'DINELI';
      const upiId = String(req.body?.upiId ?? '').trim();
      const paymentInstructions = String(req.body?.paymentInstructions ?? '').trim();
      const supportEmail = String(req.body?.supportEmail ?? '').trim();
      const supportPhone = String(req.body?.supportPhone ?? '').trim();
      const productionBaseUrl = String(req.body?.productionBaseUrl ?? '')
        .trim()
        .replace(/\/+$/, '');
      const razorpayMode = req.body?.razorpayMode === 'live' ? 'live' : 'test';

      if (upiId && !/^[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}$/.test(upiId)) {
        res.status(400).json({
          error: 'Please enter a valid UPI ID (e.g. 9359283004@axl or business@okaxis).',
        });
        return;
      }

      if (productionBaseUrl && !/^https?:\/\//i.test(productionBaseUrl)) {
        res.status(400).json({ error: 'Production BASE_URL must start with https:// or http://' });
        return;
      }

      const [updated] = await db
        .update(platformSettings)
        .set({
          businessName,
          upiId,
          upiQrDataUrl:
            req.body?.upiQrDataUrl !== undefined
              ? req.body.upiQrDataUrl
                ? String(req.body.upiQrDataUrl)
                : null
              : undefined,
          paymentInstructions,
          supportEmail,
          supportPhone,
          productionBaseUrl,
          razorpayMode,
          updatedByAdminEmail: req.founderAdmin!.email,
          updatedAt: new Date(),
        })
        .where(eq(platformSettings.key, 'default'))
        .returning();

      await db.insert(subscriptionAuditLogs).values({
        actorType: 'founder_admin',
        actorEmail: req.founderAdmin!.email,
        action: 'PLATFORM_SETTINGS_UPDATED',
        details: `Updated platform settings (UPI ID: ${upiId || 'unset'}, Base URL: ${productionBaseUrl || 'auto'}, Razorpay mode: ${razorpayMode})`,
      });

      const upiPreviewQrDataUrl = upiId
        ? await QRCode.toDataURL(
            `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(businessName)}&am=2499.00&cu=INR&tn=${encodeURIComponent('Dineli PROFESSIONAL monthly Subscription')}`,
            { width: 220, margin: 2, color: { dark: '#241610', light: '#FAF6F0' } }
          )
        : null;

      res.json({ settings: updated, upiPreviewQrDataUrl });
    } catch (error) {
      console.error('Update founder settings error:', error);
      res.status(500).json({ error: 'Failed to save platform settings.' });
    }
  }
);
