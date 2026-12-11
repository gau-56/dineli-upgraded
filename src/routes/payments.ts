import express from 'express';
import type { Request, Response } from 'express';
import crypto from 'node:crypto';
import multer from 'multer';
import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  billingHistory,
  cafes,
  menuItems,
  notifications,
  orders,
  organizations,
  paymentRequests,
  paymentTransactions,
  subscriptionAuditLogs,
  subscriptionPlans,
  subscriptions,
  users,
} from '../db/schema.ts';
import { checkTrialEligibility, ensureSeedData } from '../db/seed.ts';
import {
  requireApiAuth,
  requireRoles,
  type AuthedRequest,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import {
  getAllPlans,
  getOrganizationEntitlements,
  getPlanByCode,
  getPlatformSettingsRow,
} from '../services/entitlements.ts';
import {
  createRazorpaySubscriptionOrder,
  generateDynamicUpiPayment,
  generateInvoicePdfBuffer,
  getRazorpayCredentials,
  timingSafeHexEquals,
  verifyAndCaptureRazorpayPayment,
  activateVerifiedSubscription,
} from '../services/payments.ts';

const proofUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});

const paymentLimiter = createRateLimiter({
  name: 'payments',
  windowMs: 60 * 1000,
  maxRequests: 30,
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

export const paymentsRouter = express.Router();

// Public configurable plans + payment gateway readiness (NO secrets exposed)
paymentsRouter.get('/api/plans/public', async (_req: Request, res: Response) => {
  try {
    await ensureSeedData();
    const [plans, settings] = await Promise.all([
      getAllPlans(false),
      getPlatformSettingsRow(),
    ]);
    const rzp = getRazorpayCredentials();
    const defaultTrialCode = (settings?.defaultTrialPlanCode || 'professional').toLowerCase();
    const defaultTrialPlan =
      plans.find((p) => p.code.toLowerCase() === defaultTrialCode) ??
      plans.find((p) => p.code === 'professional') ??
      plans[0] ??
      null;

    res.json({
      plans,
      trialPolicy: {
        enabled: Boolean(settings?.trialEnabled ?? true),
        durationDays: Math.max(1, settings?.trialDurationDays ?? 7),
        defaultPlanCode: defaultTrialPlan?.code || defaultTrialCode,
        defaultPlanName: defaultTrialPlan?.name || 'PROFESSIONAL',
        noPaymentDetailsRequired: true,
        noAutoCharge: true,
        limits: {
          maxBranches: settings?.trialMaxBranches ?? 3,
          maxStaff: settings?.trialMaxStaff ?? 15,
          maxMenuItems: settings?.trialMaxMenuItems ?? 600,
          maxMonthlyOrders: settings?.trialMaxMonthlyOrders ?? 8000,
        },
        features: {
          hasAnalytics: settings?.trialHasAnalytics ?? true,
          hasAiFeatures: settings?.trialHasAiFeatures ?? false,
          hasPdfImport: settings?.trialHasPdfImport ?? true,
          hasReports: settings?.trialHasReports ?? true,
          hasStaffManagement: settings?.trialHasStaffManagement ?? true,
        },
      },
      paymentOptions: {
        razorpayEnabled: rzp.enabled,
        razorpayMode: rzp.mode,
        upiConfigured: Boolean(settings?.upiId?.trim()),
        upiId: settings?.upiId?.trim() || '',
        beneficiaryName: settings?.businessName?.trim() || 'DINELI',
        businessName: settings?.businessName || 'DINELI',
        supportEmail: settings?.supportEmail || 'support@dineli.in',
      },
    });
  } catch (error) {
    console.error('Public plans error:', error);
    res.status(500).json({ error: 'Failed to load subscription plans.' });
  }
});

// Razorpay Webhook (verified strictly via HMAC-SHA256 using RAZORPAY_WEBHOOK_SECRET)
paymentsRouter.post(
  '/api/payments/razorpay/webhook',
  express.raw({ type: 'application/json' }),
  async (req: Request, res: Response) => {
    try {
      const creds = getRazorpayCredentials();
      if (!creds.webhookSecret) {
        res.status(503).json({ error: 'Razorpay webhook secret not configured.' });
        return;
      }

      const signature = String(req.headers['x-razorpay-signature'] ?? '');
      const capturedRaw = (req as Request & { rawBody?: Buffer }).rawBody;
      const rawBody = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.isBuffer(capturedRaw)
          ? capturedRaw
          : Buffer.from(JSON.stringify(req.body ?? {}));
      const expected = crypto
        .createHmac('sha256', creds.webhookSecret)
        .update(rawBody)
        .digest('hex');

      if (!signature || !timingSafeHexEquals(expected, signature)) {
        res.status(401).json({ error: 'Invalid webhook signature.' });
        return;
      }

      const event = JSON.parse(rawBody.toString('utf8')) as {
        event?: string;
        payload?: {
          payment?: {
            entity?: {
              id?: string;
              order_id?: string;
              error_description?: string;
            };
          };
          refund?: {
            entity?: {
              id?: string;
              payment_id?: string;
              status?: string;
            };
          };
        };
      };

      const paymentEntity = event.payload?.payment?.entity;
      const refundEntity = event.payload?.refund?.entity;

      if (event.event === 'payment.captured' && paymentEntity?.order_id && paymentEntity?.id) {
        const [reqRow] = await db
          .select()
          .from(paymentRequests)
          .where(eq(paymentRequests.razorpayOrderId, paymentEntity.order_id))
          .limit(1);

        if (reqRow && reqRow.status !== 'paid') {
          await db
            .update(paymentRequests)
            .set({ status: 'paid', updatedAt: new Date() })
            .where(eq(paymentRequests.id, reqRow.id));

          await db
            .update(paymentTransactions)
            .set({
              gatewayPaymentId: paymentEntity.id,
              status: 'captured',
              verifiedAt: new Date(),
            })
            .where(eq(paymentTransactions.gatewayOrderId, paymentEntity.order_id));

          await activateVerifiedSubscription({
            organizationId: reqRow.organizationId,
            cafeId: reqRow.cafeId,
            planCode: reqRow.planCode,
            billingCycle: reqRow.billingCycle === 'yearly' ? 'yearly' : 'monthly',
            amount: reqRow.amount,
            currency: reqRow.currency,
            paymentMethod: 'razorpay',
            actorType: 'webhook',
            actorEmail: 'razorpay-webhook',
            referenceLabel: paymentEntity.id,
          });
        }
      } else if (event.event === 'payment.failed' && paymentEntity?.order_id) {
        await db
          .update(paymentRequests)
          .set({ status: 'failed', updatedAt: new Date() })
          .where(eq(paymentRequests.razorpayOrderId, paymentEntity.order_id));

        await db
          .update(paymentTransactions)
          .set({
            gatewayPaymentId: paymentEntity.id ?? null,
            status: 'failed',
            failureReason: paymentEntity.error_description ?? 'Payment failed at gateway',
          })
          .where(eq(paymentTransactions.gatewayOrderId, paymentEntity.order_id));
      } else if (event.event === 'refund.processed' && refundEntity?.payment_id) {
        await db
          .update(paymentTransactions)
          .set({
            status: 'refunded',
            refundId: refundEntity.id ?? null,
            refundStatus: refundEntity.status ?? 'processed',
          })
          .where(eq(paymentTransactions.gatewayPaymentId, refundEntity.payment_id));
      }

      res.json({ received: true });
    } catch (error) {
      console.error('Razorpay webhook error:', error);
      res.status(500).json({ error: 'Webhook processing failed.' });
    }
  }
);

// Owner Subscription Overview & Plan Limits
paymentsRouter.get(
  '/api/subscription',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const authUser = req.authUser!;
      const [orgRows, orgCafes, orgUsers, orgOrders, cafeItems, invoices, plans, subRows, payReqs, payTxns, settings] =
        await Promise.all([
          db.select().from(organizations).where(eq(organizations.id, authUser.organizationId)).limit(1),
          db.select().from(cafes).where(eq(cafes.organizationId, authUser.organizationId)),
          db.select({ id: users.id }).from(users).where(eq(users.organizationId, authUser.organizationId)),
          db.select({ id: orders.id }).from(orders).where(eq(orders.cafeId, authUser.cafeId)),
          db.select({ id: menuItems.id }).from(menuItems).where(eq(menuItems.cafeId, authUser.cafeId)),
          db
            .select()
            .from(billingHistory)
            .where(eq(billingHistory.organizationId, authUser.organizationId))
            .orderBy(desc(billingHistory.createdAt)),
          getAllPlans(false),
          db
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.organizationId, authUser.organizationId))
            .orderBy(desc(subscriptions.id))
            .limit(1),
          db
            .select()
            .from(paymentRequests)
            .where(eq(paymentRequests.organizationId, authUser.organizationId))
            .orderBy(desc(paymentRequests.createdAt))
            .limit(20),
          db
            .select()
            .from(paymentTransactions)
            .where(eq(paymentTransactions.organizationId, authUser.organizationId))
            .orderBy(desc(paymentTransactions.createdAt))
            .limit(20),
          getPlatformSettingsRow(),
        ]);

      const organization = orgRows[0];
      const latestSub = subRows[0];
      const entitlements = await getOrganizationEntitlements(authUser.organizationId, authUser.cafeId);
      const rzp = getRazorpayCredentials();

      res.json({
        subscription: {
          plan: entitlements.plan.code,
          planName: entitlements.plan.name,
          status: entitlements.subscriptionStatus,
          isAllowedOperational: entitlements.isAllowedOperational,
          billingCycle: (latestSub?.billingCycle ?? organization?.billingCycle ?? 'monthly') as 'monthly' | 'yearly',
          renewalDate: (latestSub?.renewalDate ?? organization?.renewalDate ?? new Date()).toISOString(),
          expiryDate: (latestSub?.expiryDate ?? organization?.expiryDate ?? organization?.renewalDate ?? new Date()).toISOString(),
          trialEndsAt: (latestSub?.trialEndsAt ?? organization?.trialEndsAt)?.toISOString() ?? null,
          isSuspended: organization?.isSuspended ?? false,
          suspensionReason: organization?.suspensionReason ?? null,
          paymentGatewayStatus: rzp.enabled
            ? `Razorpay ${rzp.mode.toUpperCase()} + Direct UPI`
            : settings?.upiId
              ? 'Direct UPI Active (Razorpay test keys pending)'
              : 'Configure Razorpay keys or Founder UPI ID',
        },
        trialInfo: entitlements.trialInfo,
        entitlements: {
          hasAnalytics: entitlements.plan.hasAnalytics,
          hasAiFeatures: entitlements.plan.hasAiFeatures,
          hasPdfImport: entitlements.plan.hasPdfImport,
          hasReports: entitlements.plan.hasReports,
          hasStaffManagement: entitlements.plan.hasStaffManagement,
        },
        usage: {
          branchesUsed: orgCafes.length,
          branchesLimit: entitlements.plan.maxBranches,
          staffUsed: orgUsers.length,
          staffLimit: entitlements.plan.maxStaff,
          menuItemsUsed: cafeItems.length,
          menuItemsLimit: entitlements.plan.maxMenuItems,
          ordersThisPeriod: orgOrders.length,
          monthlyOrderLimit: entitlements.plan.maxMonthlyOrders,
        },
        plans,
        paymentOptions: {
          razorpayEnabled: rzp.enabled,
          razorpayMode: rzp.mode,
          upiConfigured: Boolean(settings?.upiId?.trim()),
          upiId: settings?.upiId?.trim() || '',
          beneficiaryName: settings?.businessName?.trim() || 'DINELI',
        },
        paymentRequests: payReqs.map((p) => ({
          ...p,
          paymentProofDataUrl: p.paymentProofDataUrl ? '[uploaded]' : null,
        })),
        paymentTransactions: payTxns,
        billingHistory: invoices,
      });
    } catch (error) {
      console.error('Subscription fetch error:', error);
      res.status(500).json({ error: 'Failed to load subscription details.' });
    }
  }
);

// Owner initiates Razorpay Order
paymentsRouter.post(
  '/api/payments/razorpay/create-order',
  paymentLimiter,
  requireApiAuth,
  requireRoles('owner'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const planCode = String(req.body?.planCode ?? 'starter');
      const billingCycle = req.body?.billingCycle === 'yearly' ? 'yearly' : 'monthly';
      const result = await createRazorpaySubscriptionOrder({
        organizationId: req.authUser!.organizationId,
        cafeId: req.authUser!.cafeId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        planCode,
        billingCycle,
      });

      if (!result.configured) {
        res.status(400).json({ error: result.error, setupRequired: true });
        return;
      }

      res.json(result);
    } catch (error) {
      console.error('Create Razorpay order error:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to start Razorpay checkout.',
      });
    }
  }
);

// Owner verifies Razorpay signature on backend
paymentsRouter.post(
  '/api/payments/razorpay/verify',
  paymentLimiter,
  requireApiAuth,
  requireRoles('owner'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const razorpayOrderId = String(req.body?.razorpay_order_id ?? '').trim();
      const razorpayPaymentId = String(req.body?.razorpay_payment_id ?? '').trim();
      const razorpaySignature = String(req.body?.razorpay_signature ?? '').trim();

      if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
        res.status(400).json({ error: 'Incomplete Razorpay payment verification payload.' });
        return;
      }

      const verified = await verifyAndCaptureRazorpayPayment({
        organizationId: req.authUser!.organizationId,
        cafeId: req.authUser!.cafeId,
        actorEmail: req.authUser!.email,
        razorpayOrderId,
        razorpayPaymentId,
        razorpaySignature,
      });

      res.json({ success: true, ...verified });
    } catch (error) {
      console.error('Razorpay verification error:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Payment verification failed.',
      });
    }
  }
);

// Owner generates dynamic UPI payment intent & QR
paymentsRouter.post(
  '/api/payments/upi/intent',
  paymentLimiter,
  requireApiAuth,
  requireRoles('owner'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const planCode = String(req.body?.planCode ?? 'starter');
      const billingCycle = req.body?.billingCycle === 'yearly' ? 'yearly' : 'monthly';
      const intent = await generateDynamicUpiPayment({ planCode, billingCycle });
      if (!intent.configured) {
        res.status(400).json({ error: intent.message, setupRequired: true });
        return;
      }
      res.json(intent);
    } catch (error) {
      console.error('UPI intent error:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to generate UPI payment QR.',
      });
    }
  }
);

// Owner submits UTR + optional proof (ALWAYS stored as PENDING — never activates immediately)
paymentsRouter.post(
  '/api/payments/upi/submit',
  paymentLimiter,
  requireApiAuth,
  requireRoles('owner'),
  proofUpload.single('proof'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const planCode = String(req.body?.planCode ?? 'starter');
      const billingCycle = req.body?.billingCycle === 'yearly' ? 'yearly' : 'monthly';
      const utrReference = String(req.body?.utrReference ?? '').trim().toUpperCase();
      const payerUpiId = String(req.body?.payerUpiId ?? '').trim();
      const notes = String(req.body?.notes ?? '').trim();

      if (!utrReference || utrReference.length < 6 || utrReference.length > 40) {
        res.status(400).json({
          error: 'Please enter a valid UTR / transaction reference number (6–40 characters).',
        });
        return;
      }

      const [plan, settings] = await Promise.all([
        getPlanByCode(planCode),
        getPlatformSettingsRow(),
      ]);

      if (!plan || !plan.isActive) {
        res.status(400).json({ error: 'Selected plan not found or disabled.' });
        return;
      }

      if (!settings?.upiId?.trim()) {
        res.status(400).json({
          error: 'Business UPI ID is not configured yet by Dineli platform admin.',
        });
        return;
      }

      // Duplicate UTR check
      const dupUtr = await db
        .select({ id: paymentRequests.id })
        .from(paymentRequests)
        .where(eq(paymentRequests.utrReference, utrReference))
        .limit(1);

      if (dupUtr.length > 0) {
        res.status(409).json({
          error: 'This UTR / transaction reference has already been submitted. Duplicate references are blocked.',
        });
        return;
      }

      let proofDataUrl: string | null = null;
      if (req.file) {
        const mime = detectImageMime(req.file.buffer);
        if (!mime) {
          res.status(400).json({
            error: 'Payment proof screenshot must be PNG, JPG, or WEBP.',
          });
          return;
        }
        proofDataUrl = `data:${mime};base64,${req.file.buffer.toString('base64')}`;
      }

      const amount = billingCycle === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice;
      const [latestSub] = await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.organizationId, req.authUser!.organizationId))
        .orderBy(desc(subscriptions.id))
        .limit(1);

      const [created] = await db
        .insert(paymentRequests)
        .values({
          organizationId: req.authUser!.organizationId,
          cafeId: req.authUser!.cafeId,
          userId: req.authUser!.id,
          subscriptionId: latestSub?.id ?? null,
          planCode: plan.code,
          billingCycle,
          amount,
          currency: 'INR',
          paymentMethod: 'upi_direct',
          status: 'pending',
          utrReference,
          upiIdSnapshot: settings.upiId,
          payerUpiId,
          paymentProofDataUrl: proofDataUrl,
          notes,
        })
        .returning();

      await db.insert(paymentTransactions).values({
        organizationId: req.authUser!.organizationId,
        cafeId: req.authUser!.cafeId,
        paymentRequestId: created.id,
        subscriptionId: latestSub?.id ?? null,
        gateway: 'upi_direct',
        utrReference,
        amount,
        currency: 'INR',
        status: 'pending',
        rawMetadataJson: JSON.stringify({ payerUpiId, hasProof: Boolean(proofDataUrl) }),
      });

      await db.insert(subscriptionAuditLogs).values({
        organizationId: req.authUser!.organizationId,
        cafeId: req.authUser!.cafeId,
        actorType: 'owner',
        actorEmail: req.authUser!.email,
        action: 'UPI_PAYMENT_SUBMITTED',
        details: `Submitted Direct UPI payment request #${created.id} (UTR: ${utrReference}) for ${plan.name} (${billingCycle}) — INR ${amount}. Pending founder approval.`,
      });

      await db.insert(notifications).values({
        organizationId: req.authUser!.organizationId,
        cafeId: null,
        type: 'subscription',
        severity: 'info',
        title: 'UPI Payment Submitted for Verification',
        message: `UTR ${utrReference} (${plan.name}, INR ${amount}) is pending founder verification. Your plan activates immediately once approved.`,
        isRead: false,
      });

      res.status(201).json({
        success: true,
        status: 'pending',
        paymentRequest: {
          id: created.id,
          utrReference: created.utrReference,
          amount: created.amount,
          status: created.status,
          planCode: created.planCode,
          billingCycle: created.billingCycle,
        },
        message:
          'Your UPI reference has been submitted and marked PENDING. Dineli Founder verification will activate your subscription once funds are confirmed.',
      });
    } catch (error) {
      console.error('UPI submit error:', error);
      res.status(500).json({ error: 'Failed to submit UPI payment request.' });
    }
  }
);

// Owner downgrade / cancellation request (never bypasses payment for paid upgrades!)
paymentsRouter.post(
  '/api/subscription/plan',
  requireApiAuth,
  requireRoles('owner'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const planCode = String(req.body?.plan ?? req.body?.planCode ?? '').trim().toLowerCase();
      const billingCycle = req.body?.billingCycle === 'yearly' ? 'yearly' : 'monthly';
      const targetPlan = await getPlanByCode(planCode);
      if (!targetPlan || !targetPlan.isActive) {
        res.status(400).json({ error: 'Invalid or disabled subscription plan.' });
        return;
      }

      const currentEntitlements = await getOrganizationEntitlements(
        req.authUser!.organizationId,
        req.authUser!.cafeId
      );
      const currentPrice =
        billingCycle === 'yearly'
          ? currentEntitlements.plan.yearlyPrice
          : currentEntitlements.plan.monthlyPrice;
      const newPrice =
        billingCycle === 'yearly' ? targetPlan.yearlyPrice : targetPlan.monthlyPrice;

      // Upgrades or renewals to a paid tier require payment verification unless plan price is 0 or trial requested on trial-eligible org
      if (newPrice > 0 && (newPrice > currentPrice || currentEntitlements.subscriptionStatus !== 'active')) {
        res.status(402).json({
          error: `Upgrading or activating ${targetPlan.name} requires verified payment via Razorpay or Direct UPI.`,
          paymentRequired: true,
          amount: newPrice,
          planCode: targetPlan.code,
          billingCycle,
        });
        return;
      }

      // Downgrade scheduled cleanly with audit log
      await db.insert(subscriptionAuditLogs).values({
        organizationId: req.authUser!.organizationId,
        cafeId: req.authUser!.cafeId,
        actorType: 'owner',
        actorEmail: req.authUser!.email,
        action: 'DOWNGRADE_REQUESTED',
        details: `Requested downgrade from ${currentEntitlements.plan.name} to ${targetPlan.name} (${billingCycle})`,
      });

      await db
        .update(organizations)
        .set({ subscriptionPlan: targetPlan.code, billingCycle })
        .where(eq(organizations.id, req.authUser!.organizationId));

      await db
        .update(subscriptions)
        .set({ planId: targetPlan.id, planCode: targetPlan.code, billingCycle, updatedAt: new Date() })
        .where(eq(subscriptions.organizationId, req.authUser!.organizationId));

      res.json({
        success: true,
        message: `Workspace scheduled on ${targetPlan.name} (${billingCycle}).`,
      });
    } catch (error) {
      console.error('Plan change error:', error);
      res.status(500).json({ error: 'Failed to update subscription plan.' });
    }
  }
);

// Owner activates eligible one-time free trial (NO payment details required, strictly prevents duplicates)
paymentsRouter.post(
  '/api/subscription/start-trial',
  requireApiAuth,
  requireRoles('owner'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const authUser = req.authUser!;
      const eligibility = await checkTrialEligibility({
        email: authUser.email,
        uid: authUser.uid,
        organizationId: authUser.organizationId,
      });

      if (!eligibility.eligible) {
        const statusCode = eligibility.settings?.trialEnabled ? 409 : 403;
        res.status(statusCode).json({
          error:
            eligibility.reason ||
            'Your café workspace is not eligible for another free trial.',
        });
        return;
      }

      const durationDays = Math.max(1, eligibility.settings?.trialDurationDays ?? 7);
      const trialPlanCode = eligibility.settings?.defaultTrialPlanCode || 'professional';
      const trialPlan = await getPlanByCode(trialPlanCode);
      const now = new Date();
      const trialEndsAt = new Date(now.getTime() + durationDays * 86400000);

      await db
        .update(organizations)
        .set({
          subscriptionPlan: trialPlan?.code ?? trialPlanCode,
          subscriptionStatus: 'trialing',
          renewalDate: trialEndsAt,
          expiryDate: trialEndsAt,
          trialEndsAt,
          hasUsedTrial: true,
          trialStartedAt: now,
          trialPlanCode: trialPlan?.code ?? trialPlanCode,
        })
        .where(eq(organizations.id, authUser.organizationId));

      const [latestSub] = await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.organizationId, authUser.organizationId))
        .orderBy(desc(subscriptions.id))
        .limit(1);

      if (latestSub) {
        await db
          .update(subscriptions)
          .set({
            planId: trialPlan?.id ?? latestSub.planId,
            planCode: trialPlan?.code ?? trialPlanCode,
            status: 'trialing',
            amount: 0,
            startsAt: now,
            renewalDate: trialEndsAt,
            expiryDate: trialEndsAt,
            isTrial: true,
            trialStartedAt: now,
            trialEndsAt,
            updatedAt: now,
          })
          .where(eq(subscriptions.id, latestSub.id));
      } else {
        await db.insert(subscriptions).values({
          organizationId: authUser.organizationId,
          planId: trialPlan?.id ?? null,
          planCode: trialPlan?.code ?? trialPlanCode,
          status: 'trialing',
          billingCycle: 'monthly',
          amount: 0,
          currency: 'INR',
          startsAt: now,
          renewalDate: trialEndsAt,
          expiryDate: trialEndsAt,
          isTrial: true,
          trialStartedAt: now,
          trialEndsAt,
        });
      }

      await db.insert(subscriptionAuditLogs).values({
        organizationId: authUser.organizationId,
        cafeId: authUser.cafeId,
        actorType: 'owner',
        actorEmail: authUser.email,
        action: 'TRIAL_STARTED',
        details: `Activated ${durationDays}-day free trial on ${trialPlan?.name ?? trialPlanCode} plan (no payment details required)`,
      });

      await db.insert(notifications).values({
        organizationId: authUser.organizationId,
        cafeId: authUser.cafeId,
        type: 'subscription',
        severity: 'info',
        title: `${durationDays}-Day Free Trial Activated`,
        message: `Your workspace now has ${trialPlan?.name ?? 'Professional'} trial access until ${trialEndsAt.toLocaleDateString('en-GB')}. You will never be auto-charged.`,
        isRead: false,
      });

      res.json({
        success: true,
        trialDurationDays: durationDays,
        trialPlanCode: trialPlan?.code ?? trialPlanCode,
        trialEndsAt: trialEndsAt.toISOString(),
      });
    } catch (error) {
      console.error('Start trial error:', error);
      res.status(500).json({ error: 'Unable to activate free trial.' });
    }
  }
);

paymentsRouter.post(
  '/api/subscription/cancel',
  requireApiAuth,
  requireRoles('owner'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const reason = String(req.body?.reason ?? '').trim();
      const now = new Date();
      const entitlements = await getOrganizationEntitlements(
        req.authUser!.organizationId,
        req.authUser!.cafeId
      );
      if (entitlements.trialInfo.isTrialing || entitlements.trialInfo.isTrialExpired) {
        res.status(400).json({
          error:
            'Free trials do not store payment methods or auto-charge after ending—no cancellation is required.',
        });
        return;
      }

      await db
        .update(organizations)
        .set({ subscriptionStatus: 'cancellation_requested' })
        .where(eq(organizations.id, req.authUser!.organizationId));

      await db
        .update(subscriptions)
        .set({
          status: 'cancellation_requested',
          cancelledAt: now,
          cancellationReason: reason || 'Requested by café owner',
          updatedAt: now,
        })
        .where(eq(subscriptions.organizationId, req.authUser!.organizationId));

      await db.insert(subscriptionAuditLogs).values({
        organizationId: req.authUser!.organizationId,
        cafeId: req.authUser!.cafeId,
        actorType: 'owner',
        actorEmail: req.authUser!.email,
        action: 'CANCELLATION_REQUESTED',
        details: reason || 'Owner requested subscription cancellation at end of current billing period',
      });

      res.json({
        success: true,
        message: 'Cancellation requested. Your workspace remains active until the end of the current period.',
      });
    } catch (error) {
      console.error('Subscription cancel error:', error);
      res.status(500).json({ error: 'Failed to submit cancellation request.' });
    }
  }
);

// Download Invoice PDF
paymentsRouter.get(
  '/api/subscription/invoices/:id.pdf',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const invoiceId = Number(req.params.id);
      const [invoice] = await db
        .select()
        .from(billingHistory)
        .where(
          and(
            eq(billingHistory.id, invoiceId),
            eq(billingHistory.organizationId, req.authUser!.organizationId)
          )
        )
        .limit(1);

      if (!invoice) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }

      const [org] = await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, req.authUser!.organizationId))
        .limit(1);

      const pdfBuffer = await generateInvoicePdfBuffer(invoice, org?.name || req.authUser!.cafeName);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${invoice.invoiceNumber}.pdf"`
      );
      res.send(pdfBuffer);
    } catch (error) {
      console.error('Invoice PDF error:', error);
      res.status(500).json({ error: 'Failed to generate invoice PDF.' });
    }
  }
);
