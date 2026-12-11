import crypto from 'node:crypto';
import QRCode from 'qrcode';
import PDFDocument from 'pdfkit';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  billingHistory,
  notifications,
  organizations,
  paymentRequests,
  paymentTransactions,
  platformSettings,
  subscriptionAuditLogs,
  subscriptions,
} from '../db/schema.ts';
import { getPlanByCode, getPlatformSettingsRow } from './entitlements.ts';

export function getRazorpayCredentials() {
  const keyId = process.env['RAZORPAY_KEY_ID']?.trim() || '';
  const keySecret = process.env['RAZORPAY_KEY_SECRET']?.trim() || '';
  const webhookSecret = process.env['RAZORPAY_WEBHOOK_SECRET']?.trim() || '';
  return {
    keyId,
    keySecret,
    webhookSecret,
    enabled: Boolean(keyId && keySecret),
    mode: keyId.startsWith('rzp_live_') ? ('live' as const) : ('test' as const),
  };
}

export function timingSafeHexEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function createRazorpaySubscriptionOrder(params: {
  organizationId: number;
  cafeId: number;
  userId: number;
  actorEmail: string;
  planCode: string;
  billingCycle: 'monthly' | 'yearly';
}) {
  const creds = getRazorpayCredentials();
  if (!creds.enabled) {
    return {
      configured: false as const,
      error:
        'Razorpay API credentials (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET) are not configured on the server yet. Use Direct UPI or configure Razorpay test keys in environment variables.',
    };
  }

  const plan = await getPlanByCode(params.planCode);
  if (!plan || !plan.isActive) {
    throw new Error('Selected subscription plan is unavailable.');
  }

  const amount =
    params.billingCycle === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice;
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Plan amount must be positive for Razorpay checkout.');
  }

  const amountPaise = Math.round(amount * 100);
  const receipt = `DIN-${params.organizationId}-${Date.now().toString().slice(-6)}`;

  const authToken = Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64');
  const rzpResp = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${authToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency: 'INR',
      receipt,
      notes: {
        organizationId: String(params.organizationId),
        cafeId: String(params.cafeId),
        planCode: plan.code,
        billingCycle: params.billingCycle,
      },
    }),
  });

  const rzpData = (await rzpResp.json()) as {
    id?: string;
    amount?: number;
    currency?: string;
    error?: { description?: string };
  };

  if (!rzpResp.ok || !rzpData.id) {
    throw new Error(
      rzpData.error?.description || 'Unable to create Razorpay order.'
    );
  }

  const [latestSub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, params.organizationId))
    .orderBy(desc(subscriptions.id))
    .limit(1);

  const [requestRow] = await db
    .insert(paymentRequests)
    .values({
      organizationId: params.organizationId,
      cafeId: params.cafeId,
      userId: params.userId,
      subscriptionId: latestSub?.id ?? null,
      planCode: plan.code,
      billingCycle: params.billingCycle,
      amount,
      currency: 'INR',
      paymentMethod: 'razorpay',
      status: 'pending',
      razorpayOrderId: rzpData.id,
      notes: `Razorpay ${creds.mode} order created`,
    })
    .returning();

  await db.insert(paymentTransactions).values({
    organizationId: params.organizationId,
    cafeId: params.cafeId,
    paymentRequestId: requestRow.id,
    subscriptionId: latestSub?.id ?? null,
    gateway: 'razorpay',
    gatewayOrderId: rzpData.id,
    amount,
    currency: 'INR',
    status: 'created',
    rawMetadataJson: JSON.stringify({ mode: creds.mode, receipt }),
  });

  await db.insert(subscriptionAuditLogs).values({
    organizationId: params.organizationId,
    cafeId: params.cafeId,
    actorType: 'owner',
    actorEmail: params.actorEmail,
    action: 'RAZORPAY_ORDER_CREATED',
    details: `Created Razorpay order ${rzpData.id} for ${plan.name} (${params.billingCycle}) — INR ${amount}`,
    newState: JSON.stringify({ orderId: rzpData.id, planCode: plan.code, amount }),
  });

  return {
    configured: true as const,
    keyId: creds.keyId,
    mode: creds.mode,
    orderId: rzpData.id,
    amountPaise,
    amount,
    currency: 'INR',
    planName: plan.name,
    paymentRequestId: requestRow.id,
  };
}

export async function activateVerifiedSubscription(params: {
  organizationId: number;
  cafeId: number | null;
  planCode: string;
  billingCycle: 'monthly' | 'yearly';
  amount: number;
  currency: string;
  paymentMethod: 'razorpay' | 'upi_direct';
  actorType: 'owner' | 'founder_admin' | 'webhook' | 'system';
  actorEmail: string;
  referenceLabel: string;
}) {
  const plan = await getPlanByCode(params.planCode);
  const effectiveCode = plan?.code ?? params.planCode;
  const now = new Date();
  const days = params.billingCycle === 'yearly' ? 365 : 30;
  const renewalDate = new Date(now.getTime() + days * 86400000);

  return db.transaction(async (tx) => {
    const [org] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, params.organizationId))
      .limit(1);

    const prevState = org
      ? JSON.stringify({
          plan: org.subscriptionPlan,
          status: org.subscriptionStatus,
          billingCycle: org.billingCycle,
        })
      : null;

    const convertedTrialTimestamp =
      org?.hasUsedTrial && !org.trialConvertedAt ? now : org?.trialConvertedAt ?? null;

    await tx
      .update(organizations)
      .set({
        subscriptionPlan: effectiveCode,
        subscriptionStatus: 'active',
        billingCycle: params.billingCycle,
        renewalDate,
        expiryDate: renewalDate,
        trialConvertedAt: convertedTrialTimestamp,
      })
      .where(eq(organizations.id, params.organizationId));

    const [existingSub] = await tx
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.organizationId, params.organizationId))
      .orderBy(desc(subscriptions.id))
      .limit(1);

    let subscriptionId = existingSub?.id ?? null;
    if (existingSub) {
      await tx
        .update(subscriptions)
        .set({
          planId: plan?.id ?? existingSub.planId,
          planCode: effectiveCode,
          status: 'active',
          billingCycle: params.billingCycle,
          amount: params.amount,
          currency: params.currency,
          startsAt: now,
          renewalDate,
          expiryDate: renewalDate,
          trialConvertedAt:
            (existingSub.isTrial || org?.hasUsedTrial) && !existingSub.trialConvertedAt
              ? now
              : existingSub.trialConvertedAt,
          cancelledAt: null,
          cancellationReason: null,
          updatedAt: now,
        })
        .where(eq(subscriptions.id, existingSub.id));
    } else {
      const [createdSub] = await tx
        .insert(subscriptions)
        .values({
          organizationId: params.organizationId,
          planId: plan?.id ?? null,
          planCode: effectiveCode,
          status: 'active',
          billingCycle: params.billingCycle,
          amount: params.amount,
          currency: params.currency,
          startsAt: now,
          renewalDate,
          expiryDate: renewalDate,
          trialConvertedAt: convertedTrialTimestamp,
        })
        .returning();
      subscriptionId = createdSub.id;
    }

    const invoiceNumber = `INV-DIN-${Date.now().toString().slice(-6)}`;
    const [invoice] = await tx
      .insert(billingHistory)
      .values({
        organizationId: params.organizationId,
        invoiceNumber,
        plan: effectiveCode,
        amount: params.amount,
        currency: params.currency === 'INR' ? '₹' : params.currency,
        status: 'paid',
        description: `${plan?.name ?? effectiveCode.toUpperCase()} (${params.billingCycle}) via ${params.paymentMethod === 'razorpay' ? 'Razorpay' : 'Direct UPI'} · Ref: ${params.referenceLabel}`,
      })
      .returning();

    await tx.insert(notifications).values({
      organizationId: params.organizationId,
      cafeId: params.cafeId,
      type: 'subscription',
      severity: 'info',
      title: `${plan?.name ?? effectiveCode.toUpperCase()} Subscription Active`,
      message: `Verified payment (${params.referenceLabel}) activated your ${params.billingCycle} plan until ${renewalDate.toLocaleDateString('en-GB')}.`,
      isRead: false,
    });

    await tx.insert(subscriptionAuditLogs).values({
      organizationId: params.organizationId,
      cafeId: params.cafeId,
      actorType: params.actorType,
      actorEmail: params.actorEmail,
      action: 'SUBSCRIPTION_ACTIVATED',
      details: `Activated ${effectiveCode} (${params.billingCycle}) after verified ${params.paymentMethod} payment (${params.referenceLabel})`,
      previousState: prevState,
      newState: JSON.stringify({
        plan: effectiveCode,
        status: 'active',
        billingCycle: params.billingCycle,
        renewalDate: renewalDate.toISOString(),
      }),
    });

    return { subscriptionId, invoice, renewalDate };
  });
}

export async function verifyAndCaptureRazorpayPayment(params: {
  organizationId: number;
  cafeId: number;
  actorEmail: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}) {
  const creds = getRazorpayCredentials();
  if (!creds.enabled) {
    throw new Error('Razorpay server credentials are not configured.');
  }

  const expectedSignature = crypto
    .createHmac('sha256', creds.keySecret)
    .update(`${params.razorpayOrderId}|${params.razorpayPaymentId}`)
    .digest('hex');

  if (!timingSafeHexEquals(expectedSignature, params.razorpaySignature)) {
    await db.insert(subscriptionAuditLogs).values({
      organizationId: params.organizationId,
      cafeId: params.cafeId,
      actorType: 'owner',
      actorEmail: params.actorEmail,
      action: 'RAZORPAY_SIGNATURE_FAILED',
      details: `Signature verification failed for order ${params.razorpayOrderId}`,
    });
    throw new Error('Razorpay payment signature verification failed.');
  }

  const [reqRow] = await db
    .select()
    .from(paymentRequests)
    .where(
      and(
        eq(paymentRequests.organizationId, params.organizationId),
        eq(paymentRequests.razorpayOrderId, params.razorpayOrderId)
      )
    )
    .limit(1);

  if (!reqRow) {
    throw new Error('Matching Razorpay payment request not found for your workspace.');
  }

  if (reqRow.status === 'paid') {
    return { alreadyVerified: true, paymentRequest: reqRow };
  }

  await db
    .update(paymentRequests)
    .set({ status: 'paid', updatedAt: new Date() })
    .where(eq(paymentRequests.id, reqRow.id));

  await db
    .update(paymentTransactions)
    .set({
      gatewayPaymentId: params.razorpayPaymentId,
      gatewaySignature: params.razorpaySignature,
      status: 'verified',
      verifiedAt: new Date(),
    })
    .where(eq(paymentTransactions.gatewayOrderId, params.razorpayOrderId));

  const activated = await activateVerifiedSubscription({
    organizationId: reqRow.organizationId,
    cafeId: reqRow.cafeId,
    planCode: reqRow.planCode,
    billingCycle: reqRow.billingCycle === 'yearly' ? 'yearly' : 'monthly',
    amount: reqRow.amount,
    currency: reqRow.currency,
    paymentMethod: 'razorpay',
    actorType: 'owner',
    actorEmail: params.actorEmail,
    referenceLabel: params.razorpayPaymentId,
  });

  return { alreadyVerified: false, paymentRequest: reqRow, ...activated };
}

export async function generateDynamicUpiPayment(params: {
  planCode: string;
  billingCycle: 'monthly' | 'yearly';
}) {
  const [settings, plan] = await Promise.all([
    getPlatformSettingsRow(),
    getPlanByCode(params.planCode),
  ]);

  if (!plan || !plan.isActive) {
    throw new Error('Selected plan is unavailable.');
  }

  const upiId = settings?.upiId?.trim() || '';
  if (!upiId) {
    return {
      configured: false as const,
      businessName: settings?.businessName || 'DINELI',
      beneficiaryName: settings?.businessName || 'DINELI',
      supportEmail: settings?.supportEmail || 'support@dineli.in',
      message:
        'Platform Business UPI ID has not been configured by the Dineli Founder yet. Ask the founder to set it in Founder Super Admin → Settings → Payment Settings → UPI Configuration.',
    };
  }

  const amount =
    params.billingCycle === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice;
  const businessName = settings?.businessName?.trim() || 'DINELI';
  const note = `Dineli ${plan.name} ${params.billingCycle} Subscription`;
  const upiQuery =
    `pa=${encodeURIComponent(upiId)}` +
    `&pn=${encodeURIComponent(businessName)}` +
    `&am=${encodeURIComponent(amount.toFixed(2))}` +
    `&cu=INR` +
    `&tn=${encodeURIComponent(note)}`;
  const upiUri = `upi://pay?${upiQuery}`;

  const qrDataUrl = await QRCode.toDataURL(upiUri, {
    width: 320,
    margin: 2,
    color: { dark: '#241610', light: '#FAF6F0' },
  });

  const paymentInstructions =
    settings?.paymentInstructions?.trim() ||
    'Scan the dynamic UPI QR or open in Google Pay / PhonePe to pay the exact INR amount, then submit your UTR reference for founder verification.';

  return {
    configured: true as const,
    businessName,
    beneficiaryName: businessName,
    upiId,
    amount,
    currency: 'INR',
    planCode: plan.code,
    planName: plan.name,
    billingCycle: params.billingCycle,
    transactionNote: note,
    upiUri,
    appDeepLinks: {
      googlePay: `tez://upi/pay?${upiQuery}`,
      phonePe: `phonepe://pay?${upiQuery}`,
      paytm: `paytmmp://pay?${upiQuery}`,
      universal: upiUri,
    },
    supportedApps: ['Google Pay', 'PhonePe', 'Paytm', 'BHIM', 'Amazon Pay UPI'],
    dynamicQrDataUrl: qrDataUrl,
    qrDataUrl,
    staticQrDataUrl: settings?.upiQrDataUrl ?? null,
    instructions: paymentInstructions,
    paymentInstructions,
    supportEmail: settings?.supportEmail ?? '',
    supportPhone: settings?.supportPhone ?? '',
  };
}

export async function generateInvoicePdfBuffer(invoice: typeof billingHistory.$inferSelect, orgName: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.rect(0, 0, doc.page.width, 96).fill('#241610');
    doc.fillColor('#FAF6F0').fontSize(24).font('Helvetica-Bold').text('DINELI', 50, 30);
    doc.fillColor('#DFC89F').fontSize(9).font('Helvetica').text('TAX INVOICE & SUBSCRIPTION RECEIPT', 50, 60);

    doc.fillColor('#241610').fontSize(12).font('Helvetica-Bold').text(`Invoice #: ${invoice.invoiceNumber}`, 50, 125);
    doc.fontSize(10).font('Helvetica').fillColor('#5A3D2E')
      .text(`Billed To: ${orgName}`, 50, 145)
      .text(`Date: ${new Date(invoice.createdAt).toLocaleDateString('en-GB')}`, 50, 162)
      .text(`Status: ${invoice.status.toUpperCase()}`, 50, 179);

    doc.moveTo(50, 210).lineTo(545, 210).strokeColor('#E5D9C8').stroke();

    doc.fontSize(10).font('Helvetica-Bold').fillColor('#241610')
      .text('Plan / Description', 50, 226)
      .text('Amount', 440, 226, { align: 'right', width: 105 });

    doc.moveTo(50, 246).lineTo(545, 246).strokeColor('#E5D9C8').stroke();

    doc.fontSize(10).font('Helvetica').fillColor('#3A2419')
      .text(`${invoice.plan.toUpperCase()} — ${invoice.description}`, 50, 262, { width: 370 })
      .font('Helvetica-Bold')
      .text(`${invoice.currency} ${invoice.amount.toLocaleString('en-IN')}`, 440, 262, { align: 'right', width: 105 });

    doc.moveTo(50, 320).lineTo(545, 320).strokeColor('#E5D9C8').stroke();
    doc.fontSize(12).font('Helvetica-Bold').fillColor('#241610')
      .text(`Total ${invoice.status === 'paid' ? 'Paid' : 'Amount'}: ${invoice.currency} ${invoice.amount.toLocaleString('en-IN')}`, 50, 338, { align: 'right', width: 495 });

    doc.fontSize(8.5).font('Helvetica').fillColor('#7A5C48')
      .text('Generated by Dineli Smart Restaurant & Café SaaS Platform · Scan. Order. Repeat.', 50, 740, { align: 'center', width: 495 });

    doc.end();
  });
}

export { platformSettings };
