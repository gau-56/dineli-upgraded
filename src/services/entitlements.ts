import type { Request } from 'express';
import { asc, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  cafes,
  menuItems,
  notifications,
  organizations,
  platformSettings,
  subscriptionAuditLogs,
  subscriptionPlans,
  subscriptions,
  users,
} from '../db/schema.ts';

export type PlanCode = 'starter' | 'professional' | 'business';

export function normalizePlanCode(raw: string | null | undefined): PlanCode {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'growth' || val === 'professional') return 'professional';
  if (val === 'pro' || val === 'business' || val === 'enterprise') return 'business';
  return 'starter';
}

export interface PlanRecord {
  id: number;
  code: string;
  name: string;
  tagline: string;
  monthlyPrice: number;
  yearlyPrice: number;
  currency: string;
  maxBranches: number;
  maxStaff: number;
  maxMenuItems: number;
  maxMonthlyOrders: number;
  features: string[];
  hasAnalytics: boolean;
  hasAiFeatures: boolean;
  hasPdfImport: boolean;
  hasReports: boolean;
  hasStaffManagement: boolean;
  supportLevel: string;
  trialDays: number;
  isTrialAvailable: boolean;
  isActive: boolean;
  sortOrder: number;
}

export function serializePlan(row: typeof subscriptionPlans.$inferSelect): PlanRecord {
  let features: string[] = [];
  try {
    const parsed = JSON.parse(row.featuresJson);
    if (Array.isArray(parsed)) features = parsed.map((x) => String(x));
  } catch {
    features = [];
  }
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    tagline: row.tagline,
    monthlyPrice: row.monthlyPrice,
    yearlyPrice: row.yearlyPrice,
    currency: row.currency,
    maxBranches: row.maxBranches,
    maxStaff: row.maxStaff,
    maxMenuItems: row.maxMenuItems,
    maxMonthlyOrders: row.maxMonthlyOrders,
    features,
    hasAnalytics: row.hasAnalytics,
    hasAiFeatures: row.hasAiFeatures,
    hasPdfImport: row.hasPdfImport,
    hasReports: row.hasReports,
    hasStaffManagement: row.hasStaffManagement,
    supportLevel: row.supportLevel,
    trialDays: row.trialDays,
    isTrialAvailable: row.isTrialAvailable,
    isActive: row.isActive,
    sortOrder: row.sortOrder,
  };
}

export async function getAllPlans(includeInactive = false): Promise<PlanRecord[]> {
  const rows = await db
    .select()
    .from(subscriptionPlans)
    .orderBy(asc(subscriptionPlans.sortOrder), asc(subscriptionPlans.id));
  return rows
    .filter((r) => includeInactive || r.isActive)
    .map(serializePlan);
}

export async function getPlanByCode(rawCode: string): Promise<PlanRecord | null> {
  const code = normalizePlanCode(rawCode);
  const all = await db
    .select()
    .from(subscriptionPlans)
    .orderBy(asc(subscriptionPlans.sortOrder), asc(subscriptionPlans.id));
  const exact = all.find((p) => p.code.toLowerCase() === rawCode.trim().toLowerCase());
  if (exact) return serializePlan(exact);
  const normalized = all.find((p) => p.code.toLowerCase() === code);
  return normalized ? serializePlan(normalized) : all[0] ? serializePlan(all[0]) : null;
}

export async function getPlatformSettingsRow() {
  const [existing] = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.key, 'default'))
    .limit(1);
  return existing ?? null;
}

export function isLocalhostOrPreviewUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('0.0.0.0')
  );
}

export async function resolvePublicBaseUrl(req?: Request): Promise<{
  baseUrl: string;
  source: 'env' | 'platform_settings' | 'request_host';
  isProductionReady: boolean;
}> {
  const envUrl = process.env['BASE_URL']?.trim().replace(/\/+$/, '');
  if (envUrl && !isLocalhostOrPreviewUrl(envUrl)) {
    return {
      baseUrl: envUrl,
      source: 'env',
      isProductionReady: true,
    };
  }

  const settings = await getPlatformSettingsRow();
  const dbUrl = settings?.productionBaseUrl?.trim().replace(/\/+$/, '');
  if (dbUrl && !isLocalhostOrPreviewUrl(dbUrl)) {
    return {
      baseUrl: dbUrl,
      source: 'platform_settings',
      isProductionReady: true,
    };
  }

  if (envUrl) {
    return { baseUrl: envUrl, source: 'env', isProductionReady: false };
  }

  if (req) {
    const proto =
      (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim() ||
      req.protocol ||
      'http';
    const host = req.get('host') || 'localhost:3000';
    const derived = `${proto}://${host}`.replace(/\/+$/, '');
    return {
      baseUrl: derived,
      source: 'request_host',
      isProductionReady: !isLocalhostOrPreviewUrl(derived),
    };
  }

  return {
    baseUrl: 'https://dineli.in',
    source: 'platform_settings',
    isProductionReady: true,
  };
}

export interface TrialInfoPayload {
  trialEnabled: boolean;
  isTrialing: boolean;
  isTrialExpired: boolean;
  hasUsedTrial: boolean;
  trialEligible: boolean;
  trialDurationDays: number;
  trialDayNumber: number;
  trialDaysRemaining: number;
  isFinalTrialDay: boolean;
  trialPlanCode: string;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  trialConvertedAt: string | null;
}

export interface OrganizationEntitlements {
  organizationId: number;
  plan: PlanRecord;
  subscriptionStatus: string;
  isAllowedOperational: boolean;
  trialInfo: TrialInfoPayload;
  usage: {
    branchesUsed: number;
    staffUsed: number;
    menuItemsUsed: number;
  };
}

export async function getOrganizationEntitlements(
  organizationId: number,
  cafeId?: number
): Promise<OrganizationEntitlements> {
  const [[org], [latestSub], settings, orgCafes, orgUsers, cafeMenuItems] = await Promise.all([
    db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
    db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.organizationId, organizationId))
      .orderBy(desc(subscriptions.id))
      .limit(1),
    getPlatformSettingsRow(),
    db.select({ id: cafes.id }).from(cafes).where(eq(cafes.organizationId, organizationId)),
    db.select({ id: users.id }).from(users).where(eq(users.organizationId, organizationId)),
    cafeId
      ? db.select({ id: menuItems.id }).from(menuItems).where(eq(menuItems.cafeId, cafeId))
      : Promise.resolve([]),
  ]);

  let status = latestSub?.status || org?.subscriptionStatus || 'active';
  const now = new Date();
  const trialStartedAt = latestSub?.trialStartedAt ?? org?.trialStartedAt ?? null;
  const trialEndsAt = latestSub?.trialEndsAt ?? org?.trialEndsAt ?? null;
  const trialConvertedAt = latestSub?.trialConvertedAt ?? org?.trialConvertedAt ?? null;
  const hasUsedTrial = Boolean(org?.hasUsedTrial || latestSub?.isTrial || trialEndsAt);

  // Enforce automatic backend expiry when trial period ends (NO automatic charge)
  if (status === 'trialing' && trialEndsAt && trialEndsAt.getTime() <= now.getTime()) {
    status = 'expired';
    await db
      .update(organizations)
      .set({ subscriptionStatus: 'expired' })
      .where(eq(organizations.id, organizationId));

    if (latestSub) {
      await db
        .update(subscriptions)
        .set({ status: 'expired', updatedAt: now })
        .where(eq(subscriptions.id, latestSub.id));
    }

    await db.insert(subscriptionAuditLogs).values({
      organizationId,
      cafeId: cafeId ?? null,
      actorType: 'system',
      actorEmail: 'system',
      action: 'TRIAL_EXPIRED',
      details:
        'Free trial duration completed. Account transitioned to expired without automatic billing.',
    });

    await db.insert(notifications).values({
      organizationId,
      cafeId: cafeId ?? null,
      type: 'subscription',
      severity: 'urgent',
      title: '7-Day Free Trial Ended',
      message:
        'Your Dineli free trial has ended with no automatic charges. Choose a plan and pay via Razorpay or Direct UPI to restore full access.',
      isRead: false,
    });
  } else if (
    status === 'active' &&
    latestSub?.expiryDate &&
    latestSub.expiryDate.getTime() < now.getTime()
  ) {
    status = 'expired';
  }

  const effectiveTrialPlanCode =
    status === 'trialing'
      ? settings?.defaultTrialPlanCode || org?.trialPlanCode || latestSub?.planCode || 'professional'
      : latestSub?.planCode || org?.subscriptionPlan || 'starter';

  let plan = (await getPlanByCode(effectiveTrialPlanCode)) ?? {
    id: 0,
    code: 'professional',
    name: 'PROFESSIONAL',
    tagline: 'Essential QR Ordering & Analytics',
    monthlyPrice: 2499,
    yearlyPrice: 24990,
    currency: 'INR',
    maxBranches: 3,
    maxStaff: 15,
    maxMenuItems: 600,
    maxMonthlyOrders: 8000,
    features: [],
    hasAnalytics: true,
    hasAiFeatures: false,
    hasPdfImport: true,
    hasReports: true,
    hasStaffManagement: true,
    supportLevel: 'Priority onboarding & chat support',
    trialDays: 7,
    isTrialAvailable: true,
    isActive: true,
    sortOrder: 2,
  };

  // During an active trial, apply Founder-configurable trial limits & trial features
  if (status === 'trialing' && settings) {
    plan = {
      ...plan,
      maxBranches: settings.trialMaxBranches,
      maxStaff: settings.trialMaxStaff,
      maxMenuItems: settings.trialMaxMenuItems,
      maxMonthlyOrders: settings.trialMaxMonthlyOrders,
      hasAnalytics: settings.trialHasAnalytics,
      hasAiFeatures: settings.trialHasAiFeatures,
      hasPdfImport: settings.trialHasPdfImport,
      hasReports: settings.trialHasReports,
      hasStaffManagement: settings.trialHasStaffManagement,
    };
  }

  const configuredDurationDays = Math.max(1, settings?.trialDurationDays ?? 7);
  let effectiveDurationDays = configuredDurationDays;
  if (trialStartedAt && trialEndsAt) {
    effectiveDurationDays = Math.max(
      1,
      Math.round((trialEndsAt.getTime() - trialStartedAt.getTime()) / 86400000)
    );
  }

  const msRemaining =
    trialEndsAt && status === 'trialing' ? Math.max(0, trialEndsAt.getTime() - now.getTime()) : 0;
  const trialDaysRemaining =
    status === 'trialing' && trialEndsAt ? Math.max(0, Math.ceil(msRemaining / 86400000)) : 0;
  const trialDayNumber =
    status === 'trialing' && trialStartedAt
      ? Math.max(1, Math.min(effectiveDurationDays, Math.floor((now.getTime() - trialStartedAt.getTime()) / 86400000) + 1))
      : status === 'trialing'
        ? 1
        : 0;
  const isFinalTrialDay =
    status === 'trialing' &&
    trialEndsAt !== null &&
    (msRemaining <= 86400000 || trialDayNumber >= effectiveDurationDays);

  const isAllowedOperational =
    !org?.isSuspended && ['active', 'trialing', 'cancellation_requested'].includes(status);

  return {
    organizationId,
    plan,
    subscriptionStatus: status,
    isAllowedOperational,
    trialInfo: {
      trialEnabled: Boolean(settings?.trialEnabled ?? true),
      isTrialing: status === 'trialing',
      isTrialExpired: status === 'expired' && hasUsedTrial,
      hasUsedTrial,
      trialEligible: Boolean(settings?.trialEnabled ?? true) && !hasUsedTrial,
      trialDurationDays: effectiveDurationDays,
      trialDayNumber,
      trialDaysRemaining,
      isFinalTrialDay,
      trialPlanCode: settings?.defaultTrialPlanCode || org?.trialPlanCode || 'professional',
      trialStartedAt: trialStartedAt ? trialStartedAt.toISOString() : null,
      trialEndsAt: trialEndsAt ? trialEndsAt.toISOString() : null,
      trialConvertedAt: trialConvertedAt ? trialConvertedAt.toISOString() : null,
    },
    usage: {
      branchesUsed: orgCafes.length,
      staffUsed: orgUsers.length,
      menuItemsUsed: cafeMenuItems.length,
    },
  };
}
