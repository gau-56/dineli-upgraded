export type StaffRole = 'owner' | 'manager' | 'kitchen' | 'waiter';

export interface AuthUser {
  id: number;
  uid: string | null;
  organizationId: number;
  cafeId: number;
  cafeSlug: string;
  cafeName: string;
  currency: string;
  name: string;
  email: string;
  role: StaffRole;
  isSuspended?: boolean;
  suspensionReason?: string | null;
}

export interface OrganizationInfo {
  id: number;
  name: string;
  slug: string;
  subscriptionPlan: string;
  subscriptionPlanName?: string;
  subscriptionStatus: string;
  billingCycle: 'monthly' | 'yearly';
  renewalDate: string;
  expiryDate?: string;
  trialEndsAt?: string | null;
  isSuspended?: boolean;
  suspensionReason?: string | null;
}

export interface WorkspaceEntitlements {
  planCode: string;
  planName: string;
  isAllowedOperational: boolean;
  hasAnalytics: boolean;
  hasAiFeatures: boolean;
  hasPdfImport: boolean;
  hasReports: boolean;
  hasStaffManagement: boolean;
  maxBranches: number;
  maxStaff: number;
  maxMenuItems: number;
  maxMonthlyOrders: number;
}

export interface BranchInfo {
  id: number;
  name: string;
  slug: string;
  branchCode: string;
  city: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  currency: string;
  isActive: boolean;
  menuVersion?: number;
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

export interface PublicTrialPolicy {
  enabled: boolean;
  durationDays: number;
  defaultPlanCode: string;
  defaultPlanName: string;
  noPaymentDetailsRequired: boolean;
  noAutoCharge: boolean;
  limits: {
    maxBranches: number;
    maxStaff: number;
    maxMenuItems: number;
    maxMonthlyOrders: number;
  };
  features: {
    hasAnalytics: boolean;
    hasAiFeatures: boolean;
    hasPdfImport: boolean;
    hasReports: boolean;
    hasStaffManagement: boolean;
  };
}

export interface SessionPayload {
  user: AuthUser;
  organization: OrganizationInfo | null;
  entitlements?: WorkspaceEntitlements;
  trialInfo?: TrialInfoPayload;
  branches: BranchInfo[];
}

export type DatePreset = 'today' | 'yesterday' | '7days' | '30days' | 'month' | 'custom';

export interface PublicPlanSpec {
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
