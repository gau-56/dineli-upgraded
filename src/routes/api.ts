import express from 'express';
import type { Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import multer from 'multer';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import JSZip from 'jszip';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import {
  cafes,
  cafeTables,
  customerFeedback,
  menuCategories,
  menuItems,
  notifications,
  orderItems,
  orders,
  organizations,
  staffActivityLogs,
  users,
} from '../db/schema.ts';
import {
  ensureSeedData,
  generateUniqueCafeSlug,
  populateSampleDataForCafe,
  provisionNewWorkspace,
  TrialPolicyError,
} from '../db/seed.ts';
import {
  requireApiAuth,
  requireRoles,
  resolveTargetCafeId,
  type AuthedRequest,
  type StaffRole,
} from '../middleware/auth.ts';
import {
  getAdvancedAnalytics,
  getCafeDashboardMetrics,
  resolveDateRange,
} from '../services/analytics.ts';
import { generateDineliIntelligence } from '../services/intelligence.ts';
import {
  generateCsvExport,
  generatePdfExport,
  type ExportReportType,
} from '../services/exports.ts';
import {
  getOrganizationEntitlements,
  resolvePublicBaseUrl,
} from '../services/entitlements.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});

function detectImageMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

async function bumpCafeMenuVersion(cafeId: number): Promise<void> {
  await db
    .update(cafes)
    .set({
      menuVersion: sql`${cafes.menuVersion} + 1`,
      menuUpdatedAt: new Date(),
    })
    .where(eq(cafes.id, cafeId));
}

function normalizeJsonArrayField(val: unknown): string {
  if (Array.isArray(val)) return JSON.stringify(val);
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) return JSON.stringify(parsed);
    } catch {
      return '[]';
    }
  }
  return '[]';
}

async function renderTableStandPdfBuffer(
  cafe: typeof cafes.$inferSelect,
  tableRows: Array<typeof cafeTables.$inferSelect>,
  baseUrl: string
): Promise<Buffer> {
  return new Promise(async (resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A5', margin: 36, autoFirstPage: false });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      for (const tbl of tableRows) {
        doc.addPage();
        const menuUrl = `${baseUrl}/cafe/${encodeURIComponent(cafe.slug)}/menu?table=${encodeURIComponent(tbl.qrToken)}`;
        const qrPng = await QRCode.toBuffer(menuUrl, {
          type: 'png',
          width: 480,
          margin: 2,
          color: { dark: '#241610', light: '#FFFDF9' },
        });

        doc.rect(0, 0, doc.page.width, doc.page.height).fill('#FAF6F0');
        doc.rect(0, 0, doc.page.width, 76).fill('#241610');

        doc
          .fillColor('#DFC89F')
          .font('Helvetica-Bold')
          .fontSize(9)
          .text('DINELI · SCAN. ORDER. REPEAT.', 36, 22, {
            width: doc.page.width - 72,
            align: 'center',
          });
        doc
          .fillColor('#FAF6F0')
          .font('Helvetica-Bold')
          .fontSize(18)
          .text(cafe.name, 36, 38, {
            width: doc.page.width - 72,
            align: 'center',
          });

        doc
          .fillColor('#241610')
          .font('Helvetica-Bold')
          .fontSize(22)
          .text(tbl.label || `Table ${tbl.tableNumber}`, 36, 98, {
            width: doc.page.width - 72,
            align: 'center',
          });
        doc
          .fillColor('#5A3D2E')
          .font('Helvetica')
          .fontSize(10)
          .text(`Table #${tbl.tableNumber} · ${tbl.seats} Seats`, 36, 126, {
            width: doc.page.width - 72,
            align: 'center',
          });

        const cardW = 240;
        const cardX = (doc.page.width - cardW) / 2;
        doc.roundedRect(cardX, 152, cardW, cardW, 14).fillAndStroke('#FFFDF9', '#E5D9C8');
        doc.image(qrPng, cardX + 18, 170, { width: cardW - 36, height: cardW - 36 });

        doc
          .fillColor('#241610')
          .font('Helvetica-Bold')
          .fontSize(12)
          .text('Scan with your phone camera to order', 36, 412, {
            width: doc.page.width - 72,
            align: 'center',
          });
        doc
          .fillColor('#5A3D2E')
          .font('Helvetica')
          .fontSize(8.5)
          .text('Instant contactless menu · Live kitchen tracking', 36, 430, {
            width: doc.page.width - 72,
            align: 'center',
          });
        doc
          .fillColor('#8C6D46')
          .font('Helvetica')
          .fontSize(7.5)
          .text(menuUrl, 36, 456, {
            width: doc.page.width - 72,
            align: 'center',
          });
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

async function logActivity(params: {
  cafeId: number;
  userId?: number | null;
  actorName: string;
  actorRole: string;
  action: string;
  details: string;
}) {
  try {
    await db.insert(staffActivityLogs).values({
      cafeId: params.cafeId,
      userId: params.userId ?? null,
      actorName: params.actorName,
      actorRole: params.actorRole,
      action: params.action,
      details: params.details,
    });
  } catch (err) {
    console.warn('Activity log write skipped:', err);
  }
}

async function ensureOperationalAccess(
  organizationId: number,
  cafeId: number,
  res: Response
): Promise<Awaited<ReturnType<typeof getOrganizationEntitlements>> | null> {
  const entitlements = await getOrganizationEntitlements(organizationId, cafeId);
  if (!entitlements.isAllowedOperational) {
    res.status(402).json({
      error: entitlements.trialInfo.isTrialExpired
        ? 'Your 7-day free trial has ended with no automatic charges. Upgrade via Razorpay or Direct UPI to restore access.'
        : 'An active subscription or free trial is required to perform this action.',
      subscriptionRequired: true,
      trialExpired: entitlements.trialInfo.isTrialExpired,
      subscriptionStatus: entitlements.subscriptionStatus,
    });
    return null;
  }
  return entitlements;
}

export const apiRouter = express.Router();

// ============================================================================
// Authentication & Workspace Resolution
// ============================================================================
apiRouter.get('/api/auth/me', requireApiAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const authUser = req.authUser!;
    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, authUser.organizationId))
      .limit(1);

    const orgBranches = await db
      .select()
      .from(cafes)
      .where(eq(cafes.organizationId, authUser.organizationId));

    const visibleBranches =
      authUser.role === 'owner'
        ? orgBranches
        : orgBranches.filter((b) => b.id === authUser.cafeId);

    const entitlements = await getOrganizationEntitlements(
      authUser.organizationId,
      authUser.cafeId
    );

    res.json({
      user: authUser,
      organization: org
        ? {
            id: org.id,
            name: org.name,
            slug: org.slug,
            subscriptionPlan: entitlements.plan.code,
            subscriptionPlanName: entitlements.plan.name,
            subscriptionStatus: entitlements.subscriptionStatus,
            billingCycle: org.billingCycle,
            renewalDate: org.renewalDate.toISOString(),
            expiryDate: (org.expiryDate ?? org.renewalDate).toISOString(),
            trialEndsAt: org.trialEndsAt ? org.trialEndsAt.toISOString() : null,
            isSuspended: org.isSuspended,
            suspensionReason: org.suspensionReason ?? null,
          }
        : null,
      entitlements: {
        planCode: entitlements.plan.code,
        planName: entitlements.plan.name,
        isAllowedOperational: entitlements.isAllowedOperational,
        hasAnalytics: entitlements.plan.hasAnalytics,
        hasAiFeatures: entitlements.plan.hasAiFeatures,
        hasPdfImport: entitlements.plan.hasPdfImport,
        hasReports: entitlements.plan.hasReports,
        hasStaffManagement: entitlements.plan.hasStaffManagement,
        maxBranches: entitlements.plan.maxBranches,
        maxStaff: entitlements.plan.maxStaff,
        maxMenuItems: entitlements.plan.maxMenuItems,
        maxMonthlyOrders: entitlements.plan.maxMonthlyOrders,
      },
      trialInfo: entitlements.trialInfo,
      branches: visibleBranches.map((b) => ({
        id: b.id,
        name: b.name,
        slug: b.slug,
        branchCode: b.branchCode,
        city: b.city,
        address: b.address,
        phone: b.phone,
        email: b.email,
        currency: b.currency,
        isActive: b.isActive,
        menuVersion: b.menuVersion,
      })),
    });
  } catch (error) {
    console.error('Failed to fetch /api/auth/me:', error);
    res.status(500).json({ error: 'Unable to load workspace session.' });
  }
});

apiRouter.post('/api/auth/firebase-sync', async (req: AuthedRequest, res: Response) => {
  try {
    await ensureSeedData();
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing Firebase token.' });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email ?? '').trim().toLowerCase();
    const displayName =
      typeof decoded.name === 'string' && decoded.name.trim()
        ? decoded.name.trim()
        : email.split('@')[0] || 'Hospitality Owner';

    let [user] = await db
      .select()
      .from(users)
      .where(eq(users.uid, decoded.uid))
      .limit(1);

    if (!user && email) {
      const [byEmail] = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
      if (byEmail) {
        const [updated] = await db
          .update(users)
          .set({ uid: decoded.uid, lastLoginAt: new Date() })
          .where(eq(users.id, byEmail.id))
          .returning();
        user = updated;
      }
    }

    if (!user) {
      // Optional inline onboarding if cafeName supplied; otherwise return needsOnboarding
      const requestedCafeName = String(req.body?.cafeName ?? '').trim();
      if (!requestedCafeName) {
        res.status(200).json({
          needsOnboarding: true,
          profile: { email, name: displayName },
        });
        return;
      }

      const startWithTrial =
        req.body?.startWithTrial !== undefined ? Boolean(req.body.startWithTrial) : true;
      const provisioned = await provisionNewWorkspace({
        uid: decoded.uid,
        ownerName: String(req.body?.ownerName ?? displayName).trim() || displayName,
        email: email || `${decoded.uid}@dineli.local`,
        cafeName: requestedCafeName,
        currency: String(req.body?.currency ?? '₹').trim() || '₹',
        city: String(req.body?.city ?? '').trim(),
        startWithTrial,
      });
      user = provisioned.user;
    } else {
      await db
        .update(users)
        .set({ lastLoginAt: new Date() })
        .where(eq(users.id, user.id));
    }

    if (!user.isActive) {
      res.status(403).json({ error: 'Your user account is deactivated.' });
      return;
    }

    res.json({ needsOnboarding: false, role: user.role });
  } catch (error) {
    if (error instanceof TrialPolicyError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Firebase sync failed:', error);
    res.status(401).json({ error: 'Unable to verify Google Sign-In.' });
  }
});

apiRouter.post('/api/auth/onboarding', async (req: AuthedRequest, res: Response) => {
  try {
    await ensureSeedData();
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing Firebase token.' });
      return;
    }
    const token = authHeader.slice('Bearer '.length).trim();
    const decoded = await adminAuth.verifyIdToken(token);

    const cafeName = String(req.body?.cafeName ?? '').trim();
    const ownerName = String(req.body?.ownerName ?? decoded.name ?? 'Owner').trim();
    const currency = String(req.body?.currency ?? '₹').trim() || '₹';
    const city = String(req.body?.city ?? '').trim();
    const includeSampleData = Boolean(req.body?.includeSampleData);
    const planCode = String(req.body?.planCode ?? 'starter').trim();
    const billingCycle = req.body?.billingCycle === 'yearly' ? 'yearly' : 'monthly';
    const startWithTrial =
      req.body?.startWithTrial !== undefined ? Boolean(req.body.startWithTrial) : true;
    const email = (decoded.email ?? `${decoded.uid}@dineli.local`).trim().toLowerCase();

    if (!cafeName) {
      res.status(400).json({ error: 'Café or restaurant name is required.' });
      return;
    }

    const existing = await db
      .select()
      .from(users)
      .where(eq(users.uid, decoded.uid))
      .limit(1);

    if (existing.length > 0) {
      res.json({ success: true });
      return;
    }

    const { org, cafe, sub, selectedPlan } = await provisionNewWorkspace({
      uid: decoded.uid,
      ownerName,
      email,
      cafeName,
      currency,
      city,
      planCode,
      billingCycle,
      startWithTrial,
    });

    if (includeSampleData) {
      await populateSampleDataForCafe(cafe.id, org.id);
    }

    res.status(201).json({
      success: true,
      cafeId: cafe.id,
      cafeSlug: cafe.slug,
      subscription: sub,
      selectedPlan,
      paymentRequired: sub.status === 'pending_payment',
    });
  } catch (error) {
    if (error instanceof TrialPolicyError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Workspace onboarding failed:', error);
    res.status(500).json({ error: 'Failed to create café workspace.' });
  }
});

apiRouter.post('/api/auth/login', async (req: AuthedRequest, res: Response) => {
  try {
    await ensureSeedData();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user || !user.isActive || !user.passwordHash || !bcrypt.compareSync(password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password, or account inactive.' });
      return;
    }

    const [cafe] = await db.select().from(cafes).where(eq(cafes.id, user.cafeId)).limit(1);
    if (!cafe || !cafe.isActive) {
      res.status(403).json({ error: 'Assigned branch is inactive.' });
      return;
    }

    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));

    if (user.role === 'owner' || user.role === 'manager') {
      req.session.user_id = user.id;
      req.session.cafe_id = cafe.id;
      req.session.cafe_slug = cafe.slug;
      req.session.cafe_name = cafe.name;
      req.session.role = user.role;
      req.session.user_name = user.name;
    } else {
      req.session.staff_user_id = user.id;
      req.session.staff_cafe_id = cafe.id;
      req.session.staff_cafe_slug = cafe.slug;
      req.session.staff_name = user.name;
      req.session.staff_role = user.role;
    }

    await logActivity({
      cafeId: cafe.id,
      userId: user.id,
      actorName: user.name,
      actorRole: user.role,
      action: 'LOGIN',
      details: `${user.role} signed in via Dineli console`,
    });

    res.json({ success: true, role: user.role, cafeSlug: cafe.slug });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Unable to sign in.' });
  }
});

apiRouter.post('/api/auth/signup', async (req: AuthedRequest, res: Response) => {
  try {
    await ensureSeedData();
    const cafeName = String(req.body?.cafeName ?? '').trim();
    const ownerName = String(req.body?.ownerName ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const currency = String(req.body?.currency ?? '₹').trim() || '₹';
    const city = String(req.body?.city ?? '').trim();
    const planCode = String(req.body?.planCode ?? 'starter').trim();
    const billingCycle = req.body?.billingCycle === 'yearly' ? 'yearly' : 'monthly';
    const startWithTrial =
      req.body?.startWithTrial !== undefined ? Boolean(req.body.startWithTrial) : true;

    if (!cafeName || !ownerName || !email || !password) {
      res.status(400).json({ error: 'All fields are required.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must contain at least 8 characters.' });
      return;
    }

    const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing.length > 0) {
      res.status(409).json({ error: 'This email is already registered.' });
      return;
    }

    const { cafe, user, sub, selectedPlan } = await provisionNewWorkspace({
      ownerName,
      email,
      passwordHash: bcrypt.hashSync(password, 10),
      cafeName,
      currency,
      city,
      planCode,
      billingCycle,
      startWithTrial,
    });

    req.session.user_id = user.id;
    req.session.cafe_id = cafe.id;
    req.session.cafe_slug = cafe.slug;
    req.session.cafe_name = cafe.name;
    req.session.role = 'owner';
    req.session.user_name = user.name;

    res.status(201).json({
      success: true,
      cafeSlug: cafe.slug,
      subscription: sub,
      selectedPlan,
      paymentRequired: sub.status === 'pending_payment',
    });
  } catch (error) {
    if (error instanceof TrialPolicyError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Signup error:', error);
    res.status(500).json({ error: 'Failed to create account.' });
  }
});

apiRouter.post('/api/auth/logout', (req: AuthedRequest, res: Response) => {
  req.session.destroy(() => {
    res.json({ success: true });
  });
});

apiRouter.post(
  '/api/workspace/populate-sample',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.body?.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }
      await populateSampleDataForCafe(target.cafe.id, target.org.id);
      res.json({ success: true });
    } catch (error) {
      console.error('Sample data populate error:', error);
      res.status(500).json({ error: 'Failed to populate sample data.' });
    }
  }
);

// ============================================================================
// Dashboard, Analytics & Dineli Intelligence
// ============================================================================
apiRouter.get(
  '/api/dashboard',
  requireApiAuth,
  requireRoles('owner', 'manager', 'waiter'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.query.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }

      const range = resolveDateRange(req.query.period, req.query.startDate, req.query.endDate);
      const metrics = await getCafeDashboardMetrics(target.cafe.id, range);
      res.json({
        cafe: target.cafe,
        ...metrics,
      });
    } catch (error) {
      console.error('Dashboard fetch error:', error);
      res.status(500).json({ error: 'Failed to load dashboard metrics.' });
    }
  }
);

apiRouter.get(
  '/api/analytics',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.query.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }
      const entitlements = await ensureOperationalAccess(target.org.id, target.cafe.id, res);
      if (!entitlements) return;
      if (!entitlements.plan.hasAnalytics) {
        res.status(403).json({
          error: `Advanced Analytics requires the Professional or Business plan (current plan: ${entitlements.plan.name}).`,
          upgradeRequired: true,
          requiredFeature: 'hasAnalytics',
        });
        return;
      }
      const range = resolveDateRange(req.query.period, req.query.startDate, req.query.endDate);
      const data = await getAdvancedAnalytics(target.cafe.id, target.org.id, range);
      res.json({ cafe: target.cafe, range: { preset: range.preset, label: range.label }, ...data });
    } catch (error) {
      console.error('Analytics fetch error:', error);
      res.status(500).json({ error: 'Failed to compute analytics.' });
    }
  }
);

apiRouter.get(
  '/api/intelligence',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.query.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }
      const entitlements = await ensureOperationalAccess(target.org.id, target.cafe.id, res);
      if (!entitlements) return;
      if (!entitlements.plan.hasAiFeatures) {
        res.status(403).json({
          error: `Dineli Intelligence AI Advisor requires the Business plan (current plan: ${entitlements.plan.name}).`,
          upgradeRequired: true,
          requiredFeature: 'hasAiFeatures',
        });
        return;
      }
      const report = await generateDineliIntelligence({
        cafeId: target.cafe.id,
        organizationId: target.org.id,
        cafeName: target.cafe.name,
        currency: target.cafe.currency,
        period: String(req.query.period ?? '30days'),
      });
      res.json(report);
    } catch (error) {
      console.error('Dineli Intelligence error:', error);
      res.status(500).json({ error: 'Failed to generate intelligence report.' });
    }
  }
);

// ============================================================================
// Smart Menu Management
// ============================================================================
apiRouter.get(
  '/api/menu',
  requireApiAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.query.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }

      const [cats, items, lines, validOrders] = await Promise.all([
        db.select().from(menuCategories).where(eq(menuCategories.cafeId, target.cafe.id)),
        db.select().from(menuItems).where(eq(menuItems.cafeId, target.cafe.id)),
        db.select().from(orderItems).where(eq(orderItems.cafeId, target.cafe.id)),
        db.select().from(orders).where(eq(orders.cafeId, target.cafe.id)),
      ]);

      const validOrderIds = new Set(
        validOrders.filter((o) => o.status !== 'cancelled').map((o) => o.id)
      );
      const perf = new Map<number, { unitsSold: number; revenue: number }>();
      for (const l of lines) {
        if (!l.menuItemId || !validOrderIds.has(l.orderId)) continue;
        const curr = perf.get(l.menuItemId) ?? { unitsSold: 0, revenue: 0 };
        curr.unitsSold += l.quantity;
        curr.revenue += l.subtotal;
        perf.set(l.menuItemId, curr);
      }

      const catMap = new Map(cats.map((c) => [c.id, c.name]));

      res.json({
        categories: cats.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
        items: items
          .map((item) => ({
            ...item,
            categoryName: item.categoryId ? catMap.get(item.categoryId) ?? 'General' : 'General',
            unitsSold: perf.get(item.id)?.unitsSold ?? 0,
            revenue: Number((perf.get(item.id)?.revenue ?? 0).toFixed(2)),
          }))
          .sort((a, b) => a.categoryName.localeCompare(b.categoryName) || a.name.localeCompare(b.name)),
      });
    } catch (error) {
      console.error('Menu fetch error:', error);
      res.status(500).json({ error: 'Failed to load menu.' });
    }
  }
);

apiRouter.post(
  '/api/menu/upload-image',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  upload.single('image'),
  (req: AuthedRequest, res: Response) => {
    if (!req.file) {
      res.status(400).json({ error: 'Please select an image file (PNG, JPEG, or WEBP up to 2MB).' });
      return;
    }
    const mime = detectImageMime(req.file.buffer);
    if (!mime) {
      res.status(400).json({ error: 'Unsupported image format. Only PNG, JPG, and WEBP are permitted.' });
      return;
    }
    const dataUrl = `data:${mime};base64,${req.file.buffer.toString('base64')}`;
    res.json({ imageUrl: dataUrl });
  }
);

apiRouter.post(
  '/api/menu',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.body?.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }

      const entitlements = await ensureOperationalAccess(target.org.id, target.cafe.id, res);
      if (!entitlements) return;
      if (entitlements.usage.menuItemsUsed >= entitlements.plan.maxMenuItems) {
        res.status(403).json({
          error: `Your ${entitlements.plan.name} plan allows up to ${entitlements.plan.maxMenuItems} menu items per café. Upgrade to add more.`,
          upgradeRequired: true,
        });
        return;
      }

      const name = String(req.body?.name ?? '').trim();
      const categoryName = String(req.body?.category ?? '').trim();
      const subcategory = String(req.body?.subcategory ?? '').trim();
      const portionSize = String(req.body?.portionSize ?? '').trim();
      const allergens = String(req.body?.allergens ?? '').trim();
      const description = String(req.body?.description ?? '').trim();
      const price = Number(req.body?.price);
      const dietaryType = ['veg', 'non_veg', 'vegan'].includes(String(req.body?.dietaryType))
        ? String(req.body?.dietaryType)
        : 'veg';
      const prepTimeMinutes = Math.max(1, Math.min(120, Number(req.body?.prepTimeMinutes) || 10));
      const isBestseller = Boolean(req.body?.isBestseller);
      const isFeatured = Boolean(req.body?.isFeatured);
      const isAvailable = req.body?.isAvailable !== undefined ? Boolean(req.body?.isAvailable) : true;
      const imageUrl = req.body?.imageUrl ? String(req.body.imageUrl).trim() : null;
      const variantsJson = normalizeJsonArrayField(req.body?.variantsJson ?? req.body?.variants);
      const addonsJson = normalizeJsonArrayField(req.body?.addonsJson ?? req.body?.addons);
      const customizationsJson = normalizeJsonArrayField(
        req.body?.customizationsJson ?? req.body?.customizations
      );

      if (!name || !categoryName || !Number.isFinite(price) || price <= 0) {
        res.status(400).json({ error: 'Item name, category, and positive price are required.' });
        return;
      }

      const existingCats = await db
        .select()
        .from(menuCategories)
        .where(eq(menuCategories.cafeId, target.cafe.id));
      let category = existingCats.find(
        (c) => c.name.toLowerCase() === categoryName.toLowerCase()
      );
      if (!category) {
        const [createdCat] = await db
          .insert(menuCategories)
          .values({
            cafeId: target.cafe.id,
            name: categoryName,
            sortOrder: existingCats.length + 1,
            isActive: true,
          })
          .returning();
        category = createdCat;
      }

      const [created] = await db
        .insert(menuItems)
        .values({
          cafeId: target.cafe.id,
          categoryId: category.id,
          subcategory,
          name,
          description,
          price,
          portionSize,
          variantsJson,
          addonsJson,
          customizationsJson,
          allergens,
          imageUrl,
          dietaryType,
          prepTimeMinutes,
          isBestseller,
          isFeatured,
          isAvailable,
          updatedAt: new Date(),
        })
        .returning();

      await bumpCafeMenuVersion(target.cafe.id);

      await logActivity({
        cafeId: target.cafe.id,
        userId: req.authUser!.id,
        actorName: req.authUser!.name,
        actorRole: req.authUser!.role,
        action: 'MENU_ITEM_CREATED',
        details: `Added ${name} (${target.cafe.currency}${price})`,
      });

      res.status(201).json({ item: created });
    } catch (error) {
      console.error('Menu create error:', error);
      res.status(500).json({ error: 'Failed to create menu item.' });
    }
  }
);

apiRouter.put(
  '/api/menu/:id',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const itemId = Number(req.params.id);
      const [existing] = await db.select().from(menuItems).where(eq(menuItems.id, itemId)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Menu item not found.' });
        return;
      }

      const target = await resolveTargetCafeId(req.authUser!, existing.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }
      if (!(await ensureOperationalAccess(target.org.id, target.cafe.id, res))) return;

      const name = String(req.body?.name ?? existing.name).trim();
      const categoryName = String(req.body?.category ?? '').trim();
      const subcategory =
        req.body?.subcategory !== undefined
          ? String(req.body.subcategory).trim()
          : existing.subcategory;
      const portionSize =
        req.body?.portionSize !== undefined
          ? String(req.body.portionSize).trim()
          : existing.portionSize;
      const allergens =
        req.body?.allergens !== undefined
          ? String(req.body.allergens).trim()
          : existing.allergens;
      const description = String(req.body?.description ?? existing.description).trim();
      const price = req.body?.price !== undefined ? Number(req.body.price) : existing.price;
      const dietaryType = ['veg', 'non_veg', 'vegan'].includes(String(req.body?.dietaryType))
        ? String(req.body?.dietaryType)
        : existing.dietaryType;
      const prepTimeMinutes =
        req.body?.prepTimeMinutes !== undefined
          ? Math.max(1, Math.min(120, Number(req.body.prepTimeMinutes) || 10))
          : existing.prepTimeMinutes;
      const isBestseller =
        req.body?.isBestseller !== undefined ? Boolean(req.body.isBestseller) : existing.isBestseller;
      const isFeatured =
        req.body?.isFeatured !== undefined ? Boolean(req.body.isFeatured) : existing.isFeatured;
      const isAvailable =
        req.body?.isAvailable !== undefined ? Boolean(req.body.isAvailable) : existing.isAvailable;
      const imageUrl =
        req.body?.imageUrl !== undefined
          ? req.body.imageUrl
            ? String(req.body.imageUrl).trim()
            : null
          : existing.imageUrl;
      const variantsJson =
        req.body?.variantsJson !== undefined || req.body?.variants !== undefined
          ? normalizeJsonArrayField(req.body?.variantsJson ?? req.body?.variants)
          : existing.variantsJson;
      const addonsJson =
        req.body?.addonsJson !== undefined || req.body?.addons !== undefined
          ? normalizeJsonArrayField(req.body?.addonsJson ?? req.body?.addons)
          : existing.addonsJson;
      const customizationsJson =
        req.body?.customizationsJson !== undefined || req.body?.customizations !== undefined
          ? normalizeJsonArrayField(req.body?.customizationsJson ?? req.body?.customizations)
          : existing.customizationsJson;

      if (!name || !Number.isFinite(price) || price <= 0) {
        res.status(400).json({ error: 'Valid item name and price are required.' });
        return;
      }

      let categoryId = existing.categoryId;
      if (categoryName) {
        const existingCats = await db
          .select()
          .from(menuCategories)
          .where(eq(menuCategories.cafeId, existing.cafeId));
        let cat = existingCats.find((c) => c.name.toLowerCase() === categoryName.toLowerCase());
        if (!cat) {
          const [createdCat] = await db
            .insert(menuCategories)
            .values({
              cafeId: existing.cafeId,
              name: categoryName,
              sortOrder: existingCats.length + 1,
              isActive: true,
            })
            .returning();
          cat = createdCat;
        }
        categoryId = cat.id;
      }

      const [updated] = await db
        .update(menuItems)
        .set({
          name,
          categoryId,
          subcategory,
          description,
          price,
          portionSize,
          variantsJson,
          addonsJson,
          customizationsJson,
          allergens,
          imageUrl,
          dietaryType,
          prepTimeMinutes,
          isBestseller,
          isFeatured,
          isAvailable,
          updatedAt: new Date(),
        })
        .where(eq(menuItems.id, itemId))
        .returning();

      await bumpCafeMenuVersion(existing.cafeId);
      res.json({ item: updated });
    } catch (error) {
      console.error('Menu update error:', error);
      res.status(500).json({ error: 'Failed to update menu item.' });
    }
  }
);

apiRouter.patch(
  '/api/menu/:id/toggle',
  requireApiAuth,
  requireRoles('owner', 'manager', 'kitchen'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const itemId = Number(req.params.id);
      const [existing] = await db.select().from(menuItems).where(eq(menuItems.id, itemId)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Menu item not found.' });
        return;
      }
      const target = await resolveTargetCafeId(req.authUser!, existing.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }
      if (!(await ensureOperationalAccess(target.org.id, target.cafe.id, res))) return;

      const [updated] = await db
        .update(menuItems)
        .set({ isAvailable: !existing.isAvailable, updatedAt: new Date() })
        .where(eq(menuItems.id, itemId))
        .returning();

      await bumpCafeMenuVersion(existing.cafeId);
      res.json({ item: updated });
    } catch (error) {
      console.error('Menu toggle error:', error);
      res.status(500).json({ error: 'Failed to update availability.' });
    }
  }
);

apiRouter.delete(
  '/api/menu/:id',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const itemId = Number(req.params.id);
      const [existing] = await db.select().from(menuItems).where(eq(menuItems.id, itemId)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Menu item not found.' });
        return;
      }
      const target = await resolveTargetCafeId(req.authUser!, existing.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }

      await db.delete(menuItems).where(eq(menuItems.id, itemId));
      await bumpCafeMenuVersion(existing.cafeId);
      res.json({ success: true });
    } catch (error) {
      console.error('Menu delete error:', error);
      res.status(500).json({ error: 'Failed to delete menu item.' });
    }
  }
);

// ============================================================================
// QR Table Management
// ============================================================================
apiRouter.get(
  '/api/tables',
  requireApiAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.query.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }

      const [tables, branchOrders, baseUrlInfo] = await Promise.all([
        db.select().from(cafeTables).where(eq(cafeTables.cafeId, target.cafe.id)),
        db
          .select()
          .from(orders)
          .where(eq(orders.cafeId, target.cafe.id))
          .orderBy(desc(orders.createdAt)),
        resolvePublicBaseUrl(req),
      ]);

      const stats = new Map<number, { orderCount: number; revenue: number; lastOrderAt: string | null }>();
      for (const o of branchOrders) {
        if (!o.tableId) continue;
        const curr = stats.get(o.tableId) ?? { orderCount: 0, revenue: 0, lastOrderAt: null };
        curr.orderCount += 1;
        if (o.status !== 'cancelled') curr.revenue += o.total;
        if (!curr.lastOrderAt) curr.lastOrderAt = o.createdAt.toISOString();
        stats.set(o.tableId, curr);
      }

      res.json({
        cafe: target.cafe,
        baseUrlInfo,
        tables: tables
          .map((t) => {
            const menuUrl = `/cafe/${encodeURIComponent(target.cafe.slug)}/menu?table=${encodeURIComponent(t.qrToken)}`;
            return {
              ...t,
              menuUrl,
              fullMenuUrl: `${baseUrlInfo.baseUrl}${menuUrl}`,
              qrImageUrl: `/cafe/${encodeURIComponent(target.cafe.slug)}/owner/tables/qr/${t.id}.png`,
              orderCount: stats.get(t.id)?.orderCount ?? 0,
              revenue: Number((stats.get(t.id)?.revenue ?? 0).toFixed(2)),
              lastOrderAt: stats.get(t.id)?.lastOrderAt ?? null,
            };
          })
          .sort((a, b) => a.tableNumber - b.tableNumber),
      });
    } catch (error) {
      console.error('Tables fetch error:', error);
      res.status(500).json({ error: 'Failed to load tables.' });
    }
  }
);

apiRouter.get(
  '/api/tables/qr-bundle.zip',
  requireApiAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.query.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }
      const [tables, baseUrlInfo] = await Promise.all([
        db.select().from(cafeTables).where(eq(cafeTables.cafeId, target.cafe.id)),
        resolvePublicBaseUrl(req),
      ]);
      const sorted = tables.sort((a, b) => a.tableNumber - b.tableNumber);
      const zip = new JSZip();
      const csvLines = ['Table Number,Label,Seats,Active,Target URL'];

      for (const t of sorted) {
        const fullUrl = `${baseUrlInfo.baseUrl}/cafe/${encodeURIComponent(target.cafe.slug)}/menu?table=${encodeURIComponent(t.qrToken)}`;
        const pngBuffer = await QRCode.toBuffer(fullUrl, {
          type: 'png',
          width: 1024,
          margin: 2,
          color: { dark: '#241610', light: '#FFFDF9' },
        });
        zip.file(`table-${t.tableNumber}-${target.cafe.slug}-qr.png`, pngBuffer);
        csvLines.push(
          `${t.tableNumber},"${(t.label || `Table ${t.tableNumber}`).replace(/"/g, '""')}",${t.seats},${t.isActive},"${fullUrl}"`
        );
      }
      zip.file('table-qr-urls.csv', csvLines.join('\n'));
      const zipBuffer = await zip.generateAsync({ type: 'nodebuffer' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${target.cafe.slug}-qr-codes.zip"`
      );
      res.send(zipBuffer);
    } catch (error) {
      console.error('QR ZIP bundle error:', error);
      res.status(500).json({ error: 'Failed to export QR bundle.' });
    }
  }
);

apiRouter.get(
  '/api/tables/stands-bundle.pdf',
  requireApiAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.query.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }
      const [tables, baseUrlInfo] = await Promise.all([
        db.select().from(cafeTables).where(eq(cafeTables.cafeId, target.cafe.id)),
        resolvePublicBaseUrl(req),
      ]);
      const sorted = tables
        .filter((t) => t.isActive)
        .sort((a, b) => a.tableNumber - b.tableNumber);
      if (sorted.length === 0) {
        res.status(400).json({ error: 'No active tables available for stand printing.' });
        return;
      }
      const pdfBuf = await renderTableStandPdfBuffer(target.cafe, sorted, baseUrlInfo.baseUrl);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${target.cafe.slug}-table-stands.pdf"`
      );
      res.send(pdfBuf);
    } catch (error) {
      console.error('Table stands PDF error:', error);
      res.status(500).json({ error: 'Failed to generate table stands PDF.' });
    }
  }
);

apiRouter.get(
  '/api/tables/:id/stand.pdf',
  requireApiAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const tableId = Number(req.params.id);
      const [table] = await db
        .select()
        .from(cafeTables)
        .where(eq(cafeTables.id, tableId))
        .limit(1);
      if (!table) {
        res.status(404).json({ error: 'Table not found.' });
        return;
      }
      const target = await resolveTargetCafeId(req.authUser!, table.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }
      const baseUrlInfo = await resolvePublicBaseUrl(req);
      const pdfBuf = await renderTableStandPdfBuffer(target.cafe, [table], baseUrlInfo.baseUrl);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${target.cafe.slug}-table-${table.tableNumber}-stand.pdf"`
      );
      res.send(pdfBuf);
    } catch (error) {
      console.error('Single stand PDF error:', error);
      res.status(500).json({ error: 'Failed to generate table stand PDF.' });
    }
  }
);

apiRouter.post(
  '/api/tables/regenerate-qrs',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.body?.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }
      const rotateTokens = Boolean(req.body?.rotateTokens);

      await db.transaction(async (tx) => {
        if (rotateTokens) {
          const tbls = await tx
            .select()
            .from(cafeTables)
            .where(eq(cafeTables.cafeId, target.cafe.id));
          for (const t of tbls) {
            await tx
              .update(cafeTables)
              .set({ qrToken: crypto.randomBytes(16).toString('hex') })
              .where(eq(cafeTables.id, t.id));
          }
        }
        await tx
          .update(cafes)
          .set({ qrLastRegeneratedAt: new Date() })
          .where(eq(cafes.id, target.cafe.id));
      });

      const baseUrlInfo = await resolvePublicBaseUrl(req);
      await logActivity({
        cafeId: target.cafe.id,
        userId: req.authUser!.id,
        actorName: req.authUser!.name,
        actorRole: req.authUser!.role,
        action: rotateTokens ? 'QR_TOKENS_ROTATED' : 'QR_DOMAIN_REGENERATED',
        details: `${rotateTokens ? 'Rotated tokens & regenerated' : 'Regenerated'} QR codes for domain ${baseUrlInfo.baseUrl}`,
      });

      res.json({
        success: true,
        baseUrlInfo,
        rotatedTokens: rotateTokens,
      });
    } catch (error) {
      console.error('QR regenerate error:', error);
      res.status(500).json({ error: 'Failed to regenerate table QRs.' });
    }
  }
);

apiRouter.post(
  '/api/tables',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.body?.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }
      if (!(await ensureOperationalAccess(target.org.id, target.cafe.id, res))) return;

      const tableNumber = Number.parseInt(String(req.body?.tableNumber ?? ''), 10);
      const label = String(req.body?.label ?? '').trim();
      const seats = Math.max(1, Math.min(24, Number.parseInt(String(req.body?.seats ?? '4'), 10) || 4));

      if (!Number.isFinite(tableNumber) || tableNumber < 1) {
        res.status(400).json({ error: 'Enter a valid table number (1 or higher).' });
        return;
      }

      const existing = await db
        .select()
        .from(cafeTables)
        .where(
          and(eq(cafeTables.cafeId, target.cafe.id), eq(cafeTables.tableNumber, tableNumber))
        )
        .limit(1);

      if (existing.length > 0) {
        res.status(409).json({ error: `Table ${tableNumber} already exists in this branch.` });
        return;
      }

      const [created] = await db
        .insert(cafeTables)
        .values({
          cafeId: target.cafe.id,
          tableNumber,
          label: label || `Table ${tableNumber}`,
          seats,
          qrToken: crypto.randomBytes(16).toString('hex'),
          isActive: true,
        })
        .returning();

      await logActivity({
        cafeId: target.cafe.id,
        userId: req.authUser!.id,
        actorName: req.authUser!.name,
        actorRole: req.authUser!.role,
        action: 'TABLE_CREATED',
        details: `Created Table ${tableNumber} (${created.label})`,
      });

      res.status(201).json({ table: created });
    } catch (error) {
      console.error('Table create error:', error);
      res.status(500).json({ error: 'Failed to create table.' });
    }
  }
);

apiRouter.put(
  '/api/tables/:id',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const tableId = Number(req.params.id);
      const [existing] = await db
        .select()
        .from(cafeTables)
        .where(eq(cafeTables.id, tableId))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Table not found.' });
        return;
      }
      const target = await resolveTargetCafeId(req.authUser!, existing.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }

      const tableNumber =
        req.body?.tableNumber !== undefined
          ? Number.parseInt(String(req.body.tableNumber), 10)
          : existing.tableNumber;
      const label =
        req.body?.label !== undefined ? String(req.body.label).trim() : existing.label;
      const seats =
        req.body?.seats !== undefined
          ? Math.max(1, Math.min(24, Number.parseInt(String(req.body.seats), 10) || existing.seats))
          : existing.seats;

      if (!Number.isFinite(tableNumber) || tableNumber < 1) {
        res.status(400).json({ error: 'Invalid table number.' });
        return;
      }

      const [updated] = await db
        .update(cafeTables)
        .set({ tableNumber, label: label || `Table ${tableNumber}`, seats })
        .where(eq(cafeTables.id, tableId))
        .returning();

      res.json({ table: updated });
    } catch (error) {
      console.error('Table update error:', error);
      res.status(500).json({ error: 'Failed to update table.' });
    }
  }
);

apiRouter.patch(
  '/api/tables/:id/toggle',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const tableId = Number(req.params.id);
      const [existing] = await db
        .select()
        .from(cafeTables)
        .where(eq(cafeTables.id, tableId))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Table not found.' });
        return;
      }
      const target = await resolveTargetCafeId(req.authUser!, existing.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }

      const [updated] = await db
        .update(cafeTables)
        .set({ isActive: !existing.isActive })
        .where(eq(cafeTables.id, tableId))
        .returning();

      res.json({ table: updated });
    } catch (error) {
      console.error('Table toggle error:', error);
      res.status(500).json({ error: 'Failed to toggle table.' });
    }
  }
);

apiRouter.delete(
  '/api/tables/:id',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const tableId = Number(req.params.id);
      const [existing] = await db
        .select()
        .from(cafeTables)
        .where(eq(cafeTables.id, tableId))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Table not found.' });
        return;
      }
      const target = await resolveTargetCafeId(req.authUser!, existing.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }

      await db.delete(cafeTables).where(eq(cafeTables.id, tableId));
      res.json({ success: true });
    } catch (error) {
      console.error('Table delete error:', error);
      res.status(500).json({ error: 'Failed to delete table.' });
    }
  }
);

apiRouter.get(
  '/api/tables/:id/orders',
  requireApiAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const tableId = Number(req.params.id);
      const [table] = await db
        .select()
        .from(cafeTables)
        .where(eq(cafeTables.id, tableId))
        .limit(1);
      if (!table) {
        res.status(404).json({ error: 'Table not found.' });
        return;
      }
      const target = await resolveTargetCafeId(req.authUser!, table.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }

      const tableOrders = await db
        .select()
        .from(orders)
        .where(and(eq(orders.cafeId, table.cafeId), eq(orders.tableId, tableId)))
        .orderBy(desc(orders.createdAt))
        .limit(25);

      const orderIds = tableOrders.map((o) => o.id);
      const lines =
        orderIds.length > 0
          ? await db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds))
          : [];

      res.json({
        table,
        orders: tableOrders.map((o) => ({
          ...o,
          items: lines.filter((l) => l.orderId === o.id),
        })),
      });
    } catch (error) {
      console.error('Table orders error:', error);
      res.status(500).json({ error: 'Failed to fetch table history.' });
    }
  }
);

// ============================================================================
// Live Kitchen Display APIs
// ============================================================================
apiRouter.get(
  '/api/kitchen/orders',
  requireApiAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.query.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }

      const includeServed = req.query.includeServed === 'true';
      const [branchOrders, tables] = await Promise.all([
        db
          .select()
          .from(orders)
          .where(eq(orders.cafeId, target.cafe.id))
          .orderBy(desc(orders.createdAt))
          .limit(60),
        db.select().from(cafeTables).where(eq(cafeTables.cafeId, target.cafe.id)),
      ]);

      const tableMap = new Map(tables.map((t) => [t.id, t]));
      const activeSet = includeServed
        ? new Set(['new', 'preparing', 'ready', 'served', 'cancelled'])
        : new Set(['new', 'preparing', 'ready']);
      const filtered = branchOrders
        .filter((o) => activeSet.has(o.status))
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

      const orderIds = filtered.map((o) => o.id);
      const lines =
        orderIds.length > 0
          ? await db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds))
          : [];

      res.json({
        cafe: target.cafe,
        orders: filtered.map((o) => {
          const tbl = o.tableId ? tableMap.get(o.tableId) : null;
          return {
            id: o.id,
            orderNumber: o.orderNumber,
            tableNumber: tbl ? tbl.tableNumber : null,
            tableLabel: tbl ? tbl.label || `Table ${tbl.tableNumber}` : 'Takeaway',
            customerName: o.customerName || 'Guest',
            customerPhone: o.customerPhone,
            notes: o.notes,
            total: o.total,
            status: o.status,
            createdAt: o.createdAt.toISOString(),
            items: lines.filter((l) => l.orderId === o.id),
          };
        }),
      });
    } catch (error) {
      console.error('Kitchen orders error:', error);
      res.status(500).json({ error: 'Failed to load kitchen queue.' });
    }
  }
);

apiRouter.post(
  '/api/kitchen/orders/:id/status',
  requireApiAuth,
  requireRoles('owner', 'manager', 'kitchen', 'waiter'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const orderId = Number(req.params.id);
      const newStatus = String(req.body?.status ?? '').trim().toLowerCase();
      const allowed = ['new', 'preparing', 'ready', 'served', 'cancelled'];
      if (!allowed.includes(newStatus)) {
        res.status(400).json({ error: 'Invalid order status.' });
        return;
      }

      if (req.authUser!.role === 'waiter' && newStatus !== 'served') {
        res.status(403).json({ error: 'Waiter role can only mark orders as served.' });
        return;
      }

      const [existing] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }

      const target = await resolveTargetCafeId(req.authUser!, existing.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }
      if (!(await ensureOperationalAccess(target.org.id, target.cafe.id, res))) return;

      const updates: Partial<typeof orders.$inferInsert> = { status: newStatus };
      const now = new Date();
      if (newStatus === 'preparing' && !existing.acceptedAt) updates.acceptedAt = now;
      if (newStatus === 'ready' && !existing.readyAt) updates.readyAt = now;
      if (newStatus === 'served' && !existing.servedAt) updates.servedAt = now;

      const [updated] = await db
        .update(orders)
        .set(updates)
        .where(eq(orders.id, orderId))
        .returning();

      await logActivity({
        cafeId: target.cafe.id,
        userId: req.authUser!.id,
        actorName: req.authUser!.name,
        actorRole: req.authUser!.role,
        action: `ORDER_${newStatus.toUpperCase()}`,
        details: `Updated ${existing.orderNumber} to ${newStatus}`,
      });

      if (newStatus === 'ready' || newStatus === 'cancelled') {
        await db.insert(notifications).values({
          organizationId: target.org.id,
          cafeId: target.cafe.id,
          type: 'order_status',
          severity: newStatus === 'cancelled' ? 'warning' : 'info',
          title:
            newStatus === 'ready'
              ? `Order ${existing.orderNumber} Ready`
              : `Order ${existing.orderNumber} Cancelled`,
          message:
            newStatus === 'ready'
              ? `Ticket for ${existing.customerName || 'Guest'} is ready for table service.`
              : `Ticket ${existing.orderNumber} was cancelled by ${req.authUser!.name}.`,
          isRead: false,
        });
      }

      res.json({ order: updated });
    } catch (error) {
      console.error('Kitchen status update error:', error);
      res.status(500).json({ error: 'Failed to update order status.' });
    }
  }
);

// ============================================================================
// Customer Feedback & Reviews
// ============================================================================
apiRouter.get(
  '/api/feedback',
  requireApiAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.query.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }

      const rows = await db
        .select()
        .from(customerFeedback)
        .where(eq(customerFeedback.cafeId, target.cafe.id))
        .orderBy(desc(customerFeedback.createdAt));

      const total = rows.length;
      const avgOverall = total
        ? Number((rows.reduce((s, r) => s + r.overallRating, 0) / total).toFixed(2))
        : 0;
      const avgFood = total
        ? Number((rows.reduce((s, r) => s + r.foodQuality, 0) / total).toFixed(2))
        : 0;
      const avgService = total
        ? Number((rows.reduce((s, r) => s + r.serviceQuality, 0) / total).toFixed(2))
        : 0;
      const negativeAlerts = rows.filter((r) => r.overallRating <= 3 && !r.isResolved);

      res.json({
        summary: { total, avgOverall, avgFood, avgService, unresolvedAlerts: negativeAlerts.length },
        feedback: rows,
      });
    } catch (error) {
      console.error('Feedback fetch error:', error);
      res.status(500).json({ error: 'Failed to load customer feedback.' });
    }
  }
);

apiRouter.patch(
  '/api/feedback/:id/resolve',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const [existing] = await db
        .select()
        .from(customerFeedback)
        .where(eq(customerFeedback.id, id))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Feedback not found.' });
        return;
      }
      const target = await resolveTargetCafeId(req.authUser!, existing.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }
      const [updated] = await db
        .update(customerFeedback)
        .set({ isResolved: !existing.isResolved })
        .where(eq(customerFeedback.id, id))
        .returning();
      res.json({ feedback: updated });
    } catch (error) {
      console.error('Feedback resolve error:', error);
      res.status(500).json({ error: 'Failed to update feedback.' });
    }
  }
);

// Public guest feedback endpoint from QR menu
apiRouter.post('/api/cafe/:cafe_slug/feedback', async (req: AuthedRequest, res: Response) => {
  try {
    await ensureSeedData();
    const cafeSlug = String(req.params.cafe_slug ?? '');
    const [cafe] = await db.select().from(cafes).where(eq(cafes.slug, cafeSlug)).limit(1);
    if (!cafe || !cafe.isActive) {
      res.status(404).json({ error: 'Café not found.' });
      return;
    }

    const overallRating = Math.min(5, Math.max(1, Number(req.body?.overallRating) || 5));
    const foodQuality = Math.min(5, Math.max(1, Number(req.body?.foodQuality) || overallRating));
    const serviceQuality = Math.min(5, Math.max(1, Number(req.body?.serviceQuality) || overallRating));
    const customerName = String(req.body?.customerName ?? 'Guest').trim() || 'Guest';
    const comment = String(req.body?.comment ?? '').trim().slice(0, 800);
    const orderId = req.body?.orderId ? Number(req.body.orderId) : null;
    const tableNumber = req.body?.tableNumber ? Number(req.body.tableNumber) : null;

    let validOrderId: number | null = null;
    if (orderId && Number.isFinite(orderId)) {
      const [ord] = await db
        .select({ id: orders.id })
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.cafeId, cafe.id)))
        .limit(1);
      if (ord) validOrderId = ord.id;
    }

    const [created] = await db
      .insert(customerFeedback)
      .values({
        cafeId: cafe.id,
        orderId: validOrderId,
        tableNumber: Number.isFinite(tableNumber) ? tableNumber : null,
        customerName,
        overallRating,
        foodQuality,
        serviceQuality,
        comment,
        isResolved: overallRating >= 4,
      })
      .returning();

    if (overallRating <= 3) {
      await db.insert(notifications).values({
        organizationId: cafe.organizationId,
        cafeId: cafe.id,
        type: 'feedback_alert',
        severity: 'urgent',
        title: `Low Rating Alert (${overallRating}/5) — ${cafe.name}`,
        message: `${customerName}${tableNumber ? ` (Table ${tableNumber})` : ''}: "${comment || 'No comment provided'}"`,
        isRead: false,
      });
    }

    res.status(201).json({ success: true, feedback: created });
  } catch (error) {
    console.error('Public feedback submit error:', error);
    res.status(500).json({ error: 'Failed to submit feedback.' });
  }
});

// ============================================================================
// Staff Management & Role-Based Permissions
// ============================================================================
apiRouter.get(
  '/api/staff',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.query.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }

      const [members, logs] = await Promise.all([
        db
          .select({
            id: users.id,
            cafeId: users.cafeId,
            name: users.name,
            email: users.email,
            role: users.role,
            isActive: users.isActive,
            lastLoginAt: users.lastLoginAt,
            createdAt: users.createdAt,
          })
          .from(users)
          .where(eq(users.cafeId, target.cafe.id))
          .orderBy(desc(users.createdAt)),
        db
          .select()
          .from(staffActivityLogs)
          .where(eq(staffActivityLogs.cafeId, target.cafe.id))
          .orderBy(desc(staffActivityLogs.createdAt))
          .limit(30),
      ]);

      res.json({ staff: members, activityLogs: logs });
    } catch (error) {
      console.error('Staff list error:', error);
      res.status(500).json({ error: 'Failed to load staff.' });
    }
  }
);

apiRouter.post(
  '/api/staff',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.body?.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }

      const entitlements = await ensureOperationalAccess(target.org.id, target.cafe.id, res);
      if (!entitlements) return;
      if (!entitlements.plan.hasStaffManagement) {
        res.status(403).json({
          error: `Staff management & RBAC requires the Professional or Business plan (current: ${entitlements.plan.name}).`,
          upgradeRequired: true,
        });
        return;
      }
      if (entitlements.usage.staffUsed >= entitlements.plan.maxStaff) {
        res.status(403).json({
          error: `Your ${entitlements.plan.name} plan includes up to ${entitlements.plan.maxStaff} staff seats. Upgrade to add more.`,
          upgradeRequired: true,
        });
        return;
      }

      const name = String(req.body?.name ?? '').trim();
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const password = String(req.body?.password ?? '');
      const role = String(req.body?.role ?? 'kitchen').trim().toLowerCase() as StaffRole;

      const allowedRoles: StaffRole[] =
        req.authUser!.role === 'owner'
          ? ['manager', 'kitchen', 'waiter']
          : ['kitchen', 'waiter'];

      if (!allowedRoles.includes(role)) {
        res.status(403).json({ error: `Your role cannot assign "${role}" permissions.` });
        return;
      }

      if (!name || !email || password.length < 8) {
        res.status(400).json({ error: 'Name, valid email, and password (8+ chars) are required.' });
        return;
      }

      const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      if (existing.length > 0) {
        res.status(409).json({ error: 'This email is already registered.' });
        return;
      }

      const [created] = await db
        .insert(users)
        .values({
          organizationId: target.org.id,
          cafeId: target.cafe.id,
          name,
          email,
          passwordHash: bcrypt.hashSync(password, 10),
          role,
          isActive: true,
        })
        .returning({
          id: users.id,
          cafeId: users.cafeId,
          name: users.name,
          email: users.email,
          role: users.role,
          isActive: users.isActive,
          createdAt: users.createdAt,
        });

      await logActivity({
        cafeId: target.cafe.id,
        userId: req.authUser!.id,
        actorName: req.authUser!.name,
        actorRole: req.authUser!.role,
        action: 'STAFF_ADDED',
        details: `Added ${name} (${role})`,
      });

      res.status(201).json({ member: created });
    } catch (error) {
      console.error('Staff create error:', error);
      res.status(500).json({ error: 'Failed to create staff account.' });
    }
  }
);

apiRouter.put(
  '/api/staff/:id',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!existing || existing.organizationId !== req.authUser!.organizationId) {
        res.status(404).json({ error: 'Staff member not found.' });
        return;
      }
      if (existing.role === 'owner' && req.authUser!.id !== existing.id) {
        res.status(403).json({ error: 'Owner account cannot be modified by staff.' });
        return;
      }
      if (req.authUser!.role !== 'owner' && existing.cafeId !== req.authUser!.cafeId) {
        res.status(403).json({ error: 'Cross-branch access denied.' });
        return;
      }

      const name = String(req.body?.name ?? existing.name).trim();
      const requestedRole = String(req.body?.role ?? existing.role).toLowerCase() as StaffRole;
      const allowedRoles: StaffRole[] =
        existing.role === 'owner'
          ? ['owner']
          : req.authUser!.role === 'owner'
            ? ['manager', 'kitchen', 'waiter']
            : ['kitchen', 'waiter'];

      if (!allowedRoles.includes(requestedRole)) {
        res.status(403).json({ error: 'Insufficient permission to assign that role.' });
        return;
      }

      const updates: Partial<typeof users.$inferInsert> = {
        name: name || existing.name,
        role: requestedRole,
      };
      if (req.body?.password && String(req.body.password).length >= 8) {
        updates.passwordHash = bcrypt.hashSync(String(req.body.password), 10);
      }

      const [updated] = await db
        .update(users)
        .set(updates)
        .where(eq(users.id, id))
        .returning({
          id: users.id,
          cafeId: users.cafeId,
          name: users.name,
          email: users.email,
          role: users.role,
          isActive: users.isActive,
          createdAt: users.createdAt,
        });

      await logActivity({
        cafeId: existing.cafeId,
        userId: req.authUser!.id,
        actorName: req.authUser!.name,
        actorRole: req.authUser!.role,
        action: 'STAFF_UPDATED',
        details: `Updated ${updated.name} role to ${updated.role}`,
      });

      res.json({ member: updated });
    } catch (error) {
      console.error('Staff update error:', error);
      res.status(500).json({ error: 'Failed to update staff member.' });
    }
  }
);

apiRouter.patch(
  '/api/staff/:id/toggle',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!existing || existing.organizationId !== req.authUser!.organizationId) {
        res.status(404).json({ error: 'Staff member not found.' });
        return;
      }
      if (existing.role === 'owner') {
        res.status(403).json({ error: 'Primary owner account cannot be deactivated.' });
        return;
      }
      if (req.authUser!.role !== 'owner' && existing.cafeId !== req.authUser!.cafeId) {
        res.status(403).json({ error: 'Cross-branch access denied.' });
        return;
      }

      const [updated] = await db
        .update(users)
        .set({ isActive: !existing.isActive })
        .where(eq(users.id, id))
        .returning({
          id: users.id,
          name: users.name,
          role: users.role,
          isActive: users.isActive,
        });

      await logActivity({
        cafeId: existing.cafeId,
        userId: req.authUser!.id,
        actorName: req.authUser!.name,
        actorRole: req.authUser!.role,
        action: updated.isActive ? 'STAFF_ACTIVATED' : 'STAFF_DEACTIVATED',
        details: `${updated.isActive ? 'Activated' : 'Deactivated'} ${updated.name}`,
      });

      res.json({ member: updated });
    } catch (error) {
      console.error('Staff toggle error:', error);
      res.status(500).json({ error: 'Failed to update staff status.' });
    }
  }
);

// ============================================================================
// Multi-Branch Management
// ============================================================================
apiRouter.get(
  '/api/branches',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const authUser = req.authUser!;
      const range = resolveDateRange(req.query.period ?? '30days');
      const [orgCafes, allOrgOrders] = await Promise.all([
        db.select().from(cafes).where(eq(cafes.organizationId, authUser.organizationId)),
        db.select().from(orders),
      ]);

      const visibleCafes =
        authUser.role === 'owner'
          ? orgCafes
          : orgCafes.filter((c) => c.id === authUser.cafeId);

      const branchMetrics = await Promise.all(
        visibleCafes.map(async (b) => {
          const [tbls, items, fb] = await Promise.all([
            db.select({ id: cafeTables.id }).from(cafeTables).where(eq(cafeTables.cafeId, b.id)),
            db.select({ id: menuItems.id }).from(menuItems).where(eq(menuItems.cafeId, b.id)),
            db.select().from(customerFeedback).where(eq(customerFeedback.cafeId, b.id)),
          ]);
          const bOrders = allOrgOrders.filter(
            (o) => o.cafeId === b.id && o.createdAt >= range.start && o.createdAt <= range.end
          );
          const valid = bOrders.filter((o) => o.status !== 'cancelled');
          const revenue = valid.reduce((s, o) => s + o.total, 0);
          const avgRating =
            fb.length > 0
              ? Number((fb.reduce((s, r) => s + r.overallRating, 0) / fb.length).toFixed(2))
              : 0;
          return {
            ...b,
            tableCount: tbls.length,
            menuCount: items.length,
            orderCount: bOrders.length,
            completedOrders: bOrders.filter((o) => o.status === 'served').length,
            revenue: Number(revenue.toFixed(2)),
            avgOrderValue: valid.length ? Number((revenue / valid.length).toFixed(2)) : 0,
            avgRating,
          };
        })
      );

      res.json({
        periodLabel: range.label,
        totals: {
          branches: branchMetrics.length,
          activeBranches: branchMetrics.filter((b) => b.isActive).length,
          revenue: Number(branchMetrics.reduce((s, b) => s + b.revenue, 0).toFixed(2)),
          orders: branchMetrics.reduce((s, b) => s + b.orderCount, 0),
        },
        branches: branchMetrics,
      });
    } catch (error) {
      console.error('Branches fetch error:', error);
      res.status(500).json({ error: 'Failed to load branches.' });
    }
  }
);

apiRouter.post(
  '/api/branches',
  requireApiAuth,
  requireRoles('owner'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const authUser = req.authUser!;
      const name = String(req.body?.name ?? '').trim();
      const city = String(req.body?.city ?? '').trim();
      const address = String(req.body?.address ?? '').trim();
      const phone = String(req.body?.phone ?? '').trim();
      const branchCode = String(req.body?.branchCode ?? 'BR').trim().toUpperCase().slice(0, 12);
      const currency = String(req.body?.currency ?? authUser.currency).trim() || '₹';

      if (!name) {
        res.status(400).json({ error: 'Branch name is required.' });
        return;
      }

      const existingBranches = await db
        .select()
        .from(cafes)
        .where(eq(cafes.organizationId, authUser.organizationId));

      const entitlements = await ensureOperationalAccess(authUser.organizationId, authUser.cafeId, res);
      if (!entitlements) return;

      if (existingBranches.length >= entitlements.plan.maxBranches) {
        res.status(403).json({
          error: `Your ${entitlements.plan.name} plan supports up to ${entitlements.plan.maxBranches} branch(es). Upgrade to add more.`,
          upgradeRequired: true,
        });
        return;
      }

      const slug = await generateUniqueCafeSlug(name);
      const [created] = await db
        .insert(cafes)
        .values({
          organizationId: authUser.organizationId,
          name,
          slug,
          branchCode: branchCode || `BR-${existingBranches.length + 1}`,
          city,
          address,
          phone,
          email: authUser.email,
          currency,
          timezone: 'Asia/Kolkata',
          isActive: true,
        })
        .returning();

      // Seed 2 starter tables & optionally copy primary menu categories
      await db.insert(cafeTables).values([
        { cafeId: created.id, tableNumber: 1, label: 'Table 1', seats: 2, qrToken: crypto.randomBytes(12).toString('hex'), isActive: true },
        { cafeId: created.id, tableNumber: 2, label: 'Table 2', seats: 4, qrToken: crypto.randomBytes(12).toString('hex'), isActive: true },
      ]);

      if (req.body?.copyPrimaryMenu) {
        const primaryCats = await db
          .select()
          .from(menuCategories)
          .where(eq(menuCategories.cafeId, authUser.cafeId));
        const primaryItems = await db
          .select()
          .from(menuItems)
          .where(eq(menuItems.cafeId, authUser.cafeId));
        const catIdMap = new Map<number, number>();

        for (const cat of primaryCats) {
          const [newCat] = await db
            .insert(menuCategories)
            .values({
              cafeId: created.id,
              name: cat.name,
              sortOrder: cat.sortOrder,
              isActive: cat.isActive,
            })
            .returning();
          catIdMap.set(cat.id, newCat.id);
        }

        if (primaryItems.length > 0) {
          await db.insert(menuItems).values(
            primaryItems.map((it) => ({
              cafeId: created.id,
              categoryId: it.categoryId ? catIdMap.get(it.categoryId) ?? null : null,
              name: it.name,
              description: it.description,
              price: it.price,
              imageUrl: it.imageUrl,
              dietaryType: it.dietaryType,
              prepTimeMinutes: it.prepTimeMinutes,
              isBestseller: it.isBestseller,
              isFeatured: it.isFeatured,
              isAvailable: it.isAvailable,
            }))
          );
        }
      }

      res.status(201).json({ branch: created });
    } catch (error) {
      console.error('Branch create error:', error);
      res.status(500).json({ error: 'Failed to create branch.' });
    }
  }
);

apiRouter.patch(
  '/api/branches/:id/toggle',
  requireApiAuth,
  requireRoles('owner'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const branchId = Number(req.params.id);
      const [branch] = await db.select().from(cafes).where(eq(cafes.id, branchId)).limit(1);
      if (!branch || branch.organizationId !== req.authUser!.organizationId) {
        res.status(404).json({ error: 'Branch not found.' });
        return;
      }
      if (branch.id === req.authUser!.cafeId) {
        res.status(400).json({ error: 'Cannot deactivate your active primary login branch.' });
        return;
      }

      const [updated] = await db
        .update(cafes)
        .set({ isActive: !branch.isActive })
        .where(eq(cafes.id, branchId))
        .returning();

      res.json({ branch: updated });
    } catch (error) {
      console.error('Branch toggle error:', error);
      res.status(500).json({ error: 'Failed to update branch status.' });
    }
  }
);

// Subscription routes are handled by /src/routes/payments.ts

// ============================================================================
// Notifications Center
// ============================================================================
apiRouter.get('/api/notifications', requireApiAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.organizationId, req.authUser!.organizationId))
      .orderBy(desc(notifications.createdAt))
      .limit(50);

    const visible =
      req.authUser!.role === 'owner'
        ? rows
        : rows.filter((n) => n.cafeId === null || n.cafeId === req.authUser!.cafeId);

    res.json({
      unreadCount: visible.filter((n) => !n.isRead).length,
      notifications: visible,
    });
  } catch (error) {
    console.error('Notifications fetch error:', error);
    res.status(500).json({ error: 'Failed to load notifications.' });
  }
});

apiRouter.patch(
  '/api/notifications/:id/read',
  requireApiAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const [existing] = await db
        .select()
        .from(notifications)
        .where(eq(notifications.id, id))
        .limit(1);
      if (!existing || existing.organizationId !== req.authUser!.organizationId) {
        res.status(404).json({ error: 'Notification not found.' });
        return;
      }

      const [updated] = await db
        .update(notifications)
        .set({ isRead: !existing.isRead })
        .where(eq(notifications.id, id))
        .returning();

      res.json({ notification: updated });
    } catch (error) {
      console.error('Notification read error:', error);
      res.status(500).json({ error: 'Failed to update notification.' });
    }
  }
);

apiRouter.post(
  '/api/notifications/read-all',
  requireApiAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      await db
        .update(notifications)
        .set({ isRead: true })
        .where(eq(notifications.organizationId, req.authUser!.organizationId));
      res.json({ success: true });
    } catch (error) {
      console.error('Read all notifications error:', error);
      res.status(500).json({ error: 'Failed to mark notifications read.' });
    }
  }
);

// ============================================================================
// CSV & PDF Reports Export
// ============================================================================
apiRouter.get(
  '/api/exports/:reportSpec',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.query.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }

      const entitlements = await ensureOperationalAccess(target.org.id, target.cafe.id, res);
      if (!entitlements) return;
      if (!entitlements.plan.hasReports) {
        res.status(403).json({
          error: `CSV & PDF reports require the Professional or Business plan (current: ${entitlements.plan.name}).`,
          upgradeRequired: true,
        });
        return;
      }

      const spec = String(req.params.reportSpec ?? '');
      const match = /^(revenue|orders|menu|feedback)\.(csv|pdf)$/.exec(spec);
      if (!match) {
        res.status(400).json({ error: 'Invalid report format. Use revenue|orders|menu|feedback with .csv or .pdf' });
        return;
      }

      const reportType = match[1] as ExportReportType;
      const format = match[2] as 'csv' | 'pdf';
      const period = String(req.query.period ?? '30days');

      if (format === 'csv') {
        const { filename, content } = await generateCsvExport({
          type: reportType,
          cafeId: target.cafe.id,
          organizationId: target.org.id,
          cafeName: target.cafe.name,
          currency: target.cafe.currency,
          period,
        });
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.send(content);
        return;
      }

      const { filename, buffer } = await generatePdfExport({
        type: reportType,
        cafeId: target.cafe.id,
        organizationId: target.org.id,
        cafeName: target.cafe.name,
        currency: target.cafe.currency,
        period,
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (error) {
      console.error('Export error:', error);
      res.status(500).json({ error: 'Failed to generate report export.' });
    }
  }
);
