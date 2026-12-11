import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  DollarSign,
  Edit3,
  Eye,
  FileCheck,
  Globe,
  Layers,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Upload,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { authFetch, logOutFirebase, signInWithGoogle } from '../../lib/firebase.ts';
import type { PublicPlanSpec } from '../types.ts';

type FounderTab =
  | 'overview'
  | 'cafes'
  | 'owners'
  | 'plans'
  | 'trials'
  | 'subscriptions'
  | 'payments'
  | 'upi'
  | 'revenue'
  | 'settings';

interface FounderAdmin {
  id: number;
  email: string;
  name: string;
  role: string;
}

interface OverviewData {
  kpis: {
    totalCafes: number;
    activeCafes: number;
    totalOwners: number;
    totalOrganizations: number;
    activeSubscriptions: number;
    trialingSubscriptions: number;
    activeTrials?: number;
    expiredTrials?: number;
    convertedTrials?: number;
    totalTrials?: number;
    trialConversionRate?: number;
    pendingSubscriptions: number;
    expiredSubscriptions: number;
    cancelledSubscriptions: number;
    pendingUpiPayments: number;
    verifiedPayments: number;
    totalCollectedRevenue: number;
    pendingPaymentValue: number;
    failedPaymentValue: number;
    refundedValue: number;
    mrr: number;
  };
  planDistribution: Array<{ planCode: string; planName: string; count: number }>;
  revenueTrend: Array<{ label: string; revenue: number; count: number }>;
  recentAuditLogs: Array<{
    id: number;
    actorType: string;
    actorEmail: string;
    action: string;
    details: string;
    createdAt: string;
  }>;
}

interface FounderCafe {
  id: number;
  organizationId: number;
  organizationName: string;
  name: string;
  slug: string;
  branchCode: string;
  city: string | null;
  isActive: boolean;
  isSuspended: boolean;
  suspensionReason: string | null;
  subscriptionPlan: string;
  subscriptionStatus: string;
  billingCycle: string;
  renewalDate: string | null;
  ownerName: string;
  ownerEmail: string;
  menuVersion: number;
}

interface FounderOwner {
  id: number;
  name: string;
  email: string;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  organizationId: number;
  organizationName: string;
  isSuspended: boolean;
  subscriptionPlan: string;
  subscriptionStatus: string;
  branchCount: number;
  branches: Array<{ id: number; name: string; slug: string }>;
}

interface FounderSubscriptionRow {
  id: number;
  organizationId: number;
  organizationName: string;
  isSuspended: boolean;
  planCode: string;
  billingCycle: string;
  status: string;
  amount: number;
  currency: string;
  renewalDate: string;
  expiryDate: string;
  trialEndsAt: string | null;
}

interface FounderPaymentRequest {
  id: number;
  organizationId: number;
  organizationName: string;
  cafeName: string;
  planCode: string;
  billingCycle: string;
  amount: number;
  currency: string;
  paymentMethod: string;
  status: string;
  utrReference: string | null;
  payerUpiId: string | null;
  paymentProofDataUrl: string | null;
  rejectionReason: string | null;
  createdAt: string;
}

interface FounderTransaction {
  id: number;
  organizationName: string;
  gateway: string;
  gatewayPaymentId: string | null;
  utrReference: string | null;
  amount: number;
  currency: string;
  status: string;
  failureReason: string | null;
  createdAt: string;
  verifiedAt: string | null;
}

interface PlatformSettingsData {
  businessName: string;
  upiId: string;
  upiQrDataUrl: string | null;
  paymentInstructions: string;
  supportEmail: string;
  supportPhone: string;
  productionBaseUrl: string;
  razorpayMode: 'test' | 'live';
}

interface EnvStatusData {
  baseUrlEnv: string;
  razorpayKeyConfigured: boolean;
  razorpaySecretConfigured: boolean;
  razorpayWebhookConfigured: boolean;
  razorpayMode: string;
  geminiConfigured: boolean;
}

interface TrialPolicyConfig {
  trialEnabled: boolean;
  trialDurationDays: number;
  defaultTrialPlanCode: string;
  trialMaxBranches: number;
  trialMaxStaff: number;
  trialMaxMenuItems: number;
  trialMaxMonthlyOrders: number;
  trialHasAnalytics: boolean;
  trialHasAiFeatures: boolean;
  trialHasPdfImport: boolean;
  trialHasReports: boolean;
  trialHasStaffManagement: boolean;
}

interface TrialTrackerRow {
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
}

interface FounderTrialsPayload {
  policy: TrialPolicyConfig;
  availablePlans: Array<{ code: string; name: string }>;
  metrics: {
    totalTrials: number;
    activeTrials: number;
    expiredTrials: number;
    convertedTrials: number;
    trialConversionRate: number;
  };
  trials: TrialTrackerRow[];
}

export function FounderConsole() {
  const [admin, setAdmin] = useState<FounderAdmin | null>(null);
  const [checking, setChecking] = useState(true);
  const [hasPasswordClaimed, setHasPasswordClaimed] = useState(true);
  const [founderEmailHint, setFounderEmailHint] = useState('');

  // Auth form
  const [authEmail, setAuthEmail] = useState('');
  const [authName, setAuthName] = useState('Dineli Founder');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Dashboard state
  const [activeTab, setActiveTab] = useState<FounderTab>('overview');
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [cafesList, setCafesList] = useState<FounderCafe[]>([]);
  const [ownersList, setOwnersList] = useState<FounderOwner[]>([]);
  const [plansList, setPlansList] = useState<PublicPlanSpec[]>([]);
  const [subsList, setSubsList] = useState<FounderSubscriptionRow[]>([]);
  const [payRequests, setPayRequests] = useState<FounderPaymentRequest[]>([]);
  const [payTxns, setPayTxns] = useState<FounderTransaction[]>([]);
  const [settings, setSettings] = useState<PlatformSettingsData>({
    businessName: 'DINELI',
    upiId: '',
    upiQrDataUrl: null,
    paymentInstructions: '',
    supportEmail: '',
    supportPhone: '',
    productionBaseUrl: '',
    razorpayMode: 'test',
  });
  const [envStatus, setEnvStatus] = useState<EnvStatusData | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Modals
  const [suspendTarget, setSuspendTarget] = useState<FounderCafe | null>(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [rejectTarget, setRejectTarget] = useState<FounderPaymentRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [proofPreview, setProofPreview] = useState<string | null>(null);
  const [extendTarget, setExtendTarget] = useState<FounderSubscriptionRow | null>(null);
  const [extendDays, setExtendDays] = useState(30);
  const [extendStatus, setExtendStatus] = useState('active');
  const [extendReason, setExtendReason] = useState('');
  const [editingPlan, setEditingPlan] = useState<Partial<PublicPlanSpec> | null>(null);
  const [creatingPlan, setCreatingPlan] = useState(false);
  const [uploadingQr, setUploadingQr] = useState(false);

  // Trials & Policy Management State
  const [trialsData, setTrialsData] = useState<FounderTrialsPayload | null>(null);
  const [trialPolicyForm, setTrialPolicyForm] = useState<TrialPolicyConfig>({
    trialEnabled: true,
    trialDurationDays: 7,
    defaultTrialPlanCode: 'professional',
    trialMaxBranches: 3,
    trialMaxStaff: 15,
    trialMaxMenuItems: 600,
    trialMaxMonthlyOrders: 8000,
    trialHasAnalytics: true,
    trialHasAiFeatures: false,
    trialHasPdfImport: true,
    trialHasReports: true,
    trialHasStaffManagement: true,
  });
  const [trialFilter, setTrialFilter] = useState<'all' | 'active' | 'expired' | 'converted'>('all');
  const [extendTrialTarget, setExtendTrialTarget] = useState<TrialTrackerRow | null>(null);
  const [extendTrialDays, setExtendTrialDays] = useState(7);
  const [extendTrialReason, setExtendTrialReason] = useState('');
  const [savingTrialPolicy, setSavingTrialPolicy] = useState(false);

  async function checkFounderSession() {
    setChecking(true);
    try {
      const meRes = await authFetch('/api/founder/auth/me');
      if (meRes.ok) {
        const json = await meRes.json();
        setAdmin(json.admin);
        return;
      }
      setAdmin(null);
      const stRes = await fetch('/api/founder/auth/status');
      const stJson = await stRes.json().catch(() => ({}));
      setHasPasswordClaimed(Boolean(stJson.hasPasswordClaimed));
      if (stJson.founderEmailHint) {
        setFounderEmailHint(stJson.founderEmailHint);
        setAuthEmail((prev) => prev || stJson.founderEmailHint);
      }
    } finally {
      setChecking(false);
    }
  }

  async function loadAllFounderData() {
    setLoadingData(true);
    try {
      const [ovRes, cafesRes, plansRes, subsRes, payRes, setRes, trialsRes] = await Promise.all([
        authFetch('/api/founder/overview'),
        authFetch('/api/founder/cafes'),
        authFetch('/api/founder/plans'),
        authFetch('/api/founder/subscriptions'),
        authFetch('/api/founder/payments'),
        authFetch('/api/founder/settings'),
        authFetch('/api/founder/trials'),
      ]);
      if (ovRes.ok) setOverview(await ovRes.json());
      if (cafesRes.ok) {
        const c = await cafesRes.json();
        setCafesList(c.cafes ?? []);
        setOwnersList(c.owners ?? []);
      }
      if (plansRes.ok) {
        const p = await plansRes.json();
        setPlansList(p.plans ?? []);
      }
      if (subsRes.ok) {
        const s = await subsRes.json();
        setSubsList(s.subscriptions ?? []);
      }
      if (payRes.ok) {
        const py = await payRes.json();
        setPayRequests(py.requests ?? []);
        setPayTxns(py.transactions ?? []);
      }
      if (setRes.ok) {
        const st = await setRes.json();
        if (st.settings) {
          setSettings({
            businessName: st.settings.businessName ?? 'DINELI',
            upiId: st.settings.upiId ?? '',
            upiQrDataUrl: st.settings.upiQrDataUrl ?? null,
            paymentInstructions: st.settings.paymentInstructions ?? '',
            supportEmail: st.settings.supportEmail ?? '',
            supportPhone: st.settings.supportPhone ?? '',
            productionBaseUrl: st.settings.productionBaseUrl ?? '',
            razorpayMode: st.settings.razorpayMode === 'live' ? 'live' : 'test',
          });
        }
        if (st.envStatus) setEnvStatus(st.envStatus);
      }
      if (trialsRes.ok) {
        const tr = (await trialsRes.json()) as FounderTrialsPayload;
        setTrialsData(tr);
        if (tr.policy) setTrialPolicyForm(tr.policy);
      }
    } finally {
      setLoadingData(false);
    }
  }

  useEffect(() => {
    checkFounderSession();
  }, []);

  useEffect(() => {
    if (admin) {
      loadAllFounderData();
    }
  }, [admin]);

  async function handleFounderLoginOrBootstrap(e: React.FormEvent) {
    e.preventDefault();
    setAuthError('');
    setAuthBusy(true);
    try {
      const endpoint = hasPasswordClaimed
        ? '/api/founder/auth/login'
        : '/api/founder/auth/bootstrap';
      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: authEmail, name: authName, password: authPassword }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Authentication failed.');
      setAdmin(json.admin);
      setHasPasswordClaimed(true);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to authenticate.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleFounderGoogleSignIn() {
    setAuthError('');
    setAuthBusy(true);
    try {
      await signInWithGoogle();
      const res = await authFetch('/api/founder/auth/firebase-sync', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Google Founder sign-in failed.');
      setAdmin(json.admin);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to verify Google Founder sign-in.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleFounderLogout() {
    await fetch('/api/founder/auth/logout', { method: 'POST', credentials: 'include' }).catch(
      () => {}
    );
    await logOutFirebase().catch(() => {});
    setAdmin(null);
  }

  async function handleToggleSuspend(suspend: boolean, orgId: number, reason: string) {
    setErrorMsg('');
    setNotice('');
    const res = await authFetch(`/api/founder/organizations/${orgId}/suspend`, {
      method: 'PATCH',
      body: JSON.stringify({ suspend, reason }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || 'Failed to update organization status.');
      return;
    }
    setNotice(suspend ? 'Café workspace suspended.' : 'Café workspace reactivated.');
    setSuspendTarget(null);
    setSuspendReason('');
    loadAllFounderData();
  }

  async function handleApprovePayment(id: number) {
    setErrorMsg('');
    setNotice('');
    const res = await authFetch(`/api/founder/payments/${id}/approve`, { method: 'POST' });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || 'Failed to approve UPI payment.');
      return;
    }
    setNotice('Payment verified! Subscription activated and invoice issued.');
    loadAllFounderData();
  }

  async function handleRejectPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!rejectTarget) return;
    setErrorMsg('');
    setNotice('');
    const res = await authFetch(`/api/founder/payments/${rejectTarget.id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason: rejectReason }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || 'Failed to reject payment.');
      return;
    }
    setNotice('Payment rejected and logged.');
    setRejectTarget(null);
    setRejectReason('');
    loadAllFounderData();
  }

  async function handleExtendSubscription(e: React.FormEvent) {
    e.preventDefault();
    if (!extendTarget) return;
    setErrorMsg('');
    setNotice('');
    const res = await authFetch(`/api/founder/subscriptions/${extendTarget.id}/extend`, {
      method: 'POST',
      body: JSON.stringify({ days: extendDays, status: extendStatus, reason: extendReason }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || 'Failed to update subscription.');
      return;
    }
    setNotice(`Subscription updated (${json.status}).`);
    setExtendTarget(null);
    setExtendReason('');
    loadAllFounderData();
  }

  async function handleSavePlan(e: React.FormEvent) {
    e.preventDefault();
    if (!editingPlan) return;
    setErrorMsg('');
    setNotice('');
    const url = creatingPlan ? '/api/founder/plans' : `/api/founder/plans/${editingPlan.id}`;
    const method = creatingPlan ? 'POST' : 'PUT';
    const res = await authFetch(url, {
      method,
      body: JSON.stringify(editingPlan),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || 'Failed to save subscription plan.');
      return;
    }
    setNotice(`Plan "${json.plan?.name}" saved.`);
    setEditingPlan(null);
    setCreatingPlan(false);
    loadAllFounderData();
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');
    setNotice('');
    const res = await authFetch('/api/founder/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || 'Failed to save platform settings.');
      return;
    }
    setNotice('Platform settings saved and applied.');
    loadAllFounderData();
  }

  async function handleUploadStaticQr(file: File) {
    setUploadingQr(true);
    setErrorMsg('');
    try {
      const fd = new FormData();
      fd.append('qr', file);
      const res = await authFetch('/api/founder/settings/upload-upi-qr', {
        method: 'POST',
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to upload QR image.');
      setSettings((s) => ({ ...s, upiQrDataUrl: json.upiQrDataUrl }));
      setNotice('Static UPI QR image uploaded.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadingQr(false);
    }
  }

  async function handleSaveTrialPolicy(e: React.FormEvent) {
    e.preventDefault();
    setSavingTrialPolicy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const res = await authFetch('/api/founder/trials/policy', {
        method: 'PUT',
        body: JSON.stringify(trialPolicyForm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update trial policy.');
      setNotice(
        `Trial policy saved (${trialPolicyForm.trialEnabled ? `${trialPolicyForm.trialDurationDays}-day trials enabled` : 'Free trials disabled'}).`
      );
      loadAllFounderData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save trial policy.');
    } finally {
      setSavingTrialPolicy(false);
    }
  }

  async function handleExtendTrial(e: React.FormEvent) {
    e.preventDefault();
    if (!extendTrialTarget) return;
    setErrorMsg('');
    setNotice('');
    const res = await authFetch(`/api/founder/trials/${extendTrialTarget.subscriptionId}/extend`, {
      method: 'POST',
      body: JSON.stringify({ days: extendTrialDays, reason: extendTrialReason }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || 'Failed to extend trial.');
      return;
    }
    setNotice(
      `Extended ${extendTrialTarget.organizationName} trial by +${extendTrialDays} days.`
    );
    setExtendTrialTarget(null);
    setExtendTrialReason('');
    loadAllFounderData();
  }

  if (checking) {
    return (
      <div className="min-h-screen bg-espresso text-ivory flex items-center justify-center">
        <div className="text-center space-y-2">
          <div className="font-serif text-3xl font-semibold">DINELI FOUNDER</div>
          <div className="text-xs uppercase tracking-[0.25em] text-gold-soft">
            Verifying Platform Authority
          </div>
        </div>
      </div>
    );
  }

  if (!admin) {
    return (
      <div className="min-h-screen bg-espresso text-ivory flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-[#FFFDF9] text-espresso border border-gold/40 rounded-2xl p-8 shadow-xl space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-[0.25em] text-gold font-semibold">
                Dineli Control Plane
              </div>
              <h1 className="font-serif text-2xl font-semibold mt-1">
                {hasPasswordClaimed ? 'Founder Super Admin' : 'Claim Founder Access'}
              </h1>
            </div>
            <Shield className="w-7 h-7 text-gold" />
          </div>

          <p className="text-xs text-roast leading-relaxed">
            {hasPasswordClaimed
              ? 'Sign in with your Dineli Founder credentials or authorized Google account to manage cafés, plans, and UPI approvals.'
              : `First-run security setup: claim your Founder password for ${founderEmailHint || 'your founder email'} or sign in with Google.`}
          </p>

          {authError && (
            <div className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900">
              {authError}
            </div>
          )}

          <button
            type="button"
            disabled={authBusy}
            onClick={handleFounderGoogleSignIn}
            className="w-full flex items-center justify-center gap-2 rounded-xl border border-beige bg-ivory py-2.5 text-xs font-semibold text-espresso hover:bg-cream transition"
          >
            Continue with Authorized Google Account
          </button>

          <div className="relative flex items-center">
            <div className="flex-grow border-t border-beige" />
            <span className="mx-3 text-[11px] uppercase tracking-widest text-roast">or</span>
            <div className="flex-grow border-t border-beige" />
          </div>

          <form onSubmit={handleFounderLoginOrBootstrap} className="space-y-3">
            {!hasPasswordClaimed && (
              <div>
                <label className="block text-xs font-semibold text-chocolate mb-1">
                  Founder Name
                </label>
                <input
                  type="text"
                  required
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                  className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2.5 text-sm outline-none focus:border-gold"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-chocolate mb-1">
                Founder Email
              </label>
              <input
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="founder@dineli.in"
                className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2.5 text-sm outline-none focus:border-gold"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-chocolate mb-1">
                {hasPasswordClaimed ? 'Founder Password' : 'Create Founder Password (min 8 chars)'}
              </label>
              <input
                type="password"
                required
                minLength={hasPasswordClaimed ? 1 : 8}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2.5 text-sm outline-none focus:border-gold"
              />
            </div>
            <button
              type="submit"
              disabled={authBusy}
              className="w-full rounded-xl bg-espresso text-ivory py-3 text-xs font-semibold hover:bg-chocolate transition disabled:opacity-60"
            >
              {authBusy
                ? 'Authenticating...'
                : hasPasswordClaimed
                  ? 'Sign In to Founder Console'
                  : 'Set Founder Password & Enter'}
            </button>
          </form>

          <a
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-roast hover:text-espresso"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Return to Café Owner Portal
          </a>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: FounderTab; label: string; icon: typeof Activity; badge?: number }> = [
    { id: 'overview', label: 'Platform Overview', icon: Activity },
    { id: 'cafes', label: 'Cafés & Branches', icon: Building2 },
    { id: 'owners', label: 'Registered Owners', icon: Users },
    { id: 'plans', label: 'Subscription Plans', icon: Layers },
    {
      id: 'trials',
      label: 'Trials & Policy',
      icon: Clock,
      badge: trialsData?.metrics.activeTrials || undefined,
    },
    { id: 'subscriptions', label: 'Subscriptions', icon: CreditCard },
    {
      id: 'payments',
      label: 'UPI & Payments',
      icon: FileCheck,
      badge: overview?.kpis.pendingUpiPayments || undefined,
    },
    { id: 'upi', label: 'UPI Settings', icon: Smartphone },
    { id: 'revenue', label: 'Revenue Analytics', icon: DollarSign },
    { id: 'settings', label: 'Platform & Gateway', icon: Settings },
  ];

  const pendingPayments = payRequests.filter(
    (r) => r.status === 'pending' || r.status === 'submitted'
  );
  const filteredCafes = cafesList.filter(
    (c) =>
      !searchQuery ||
      c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.ownerEmail.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.slug.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-ivory text-espresso flex">
      {/* Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 bg-espresso text-ivory flex-col justify-between sticky top-0 h-screen overflow-y-auto border-r border-chocolate">
        <div className="p-5 space-y-6">
          <div className="px-2 pb-4 border-b border-ivory/10">
            <div className="font-serif text-2xl font-semibold">DINELI</div>
            <div className="text-[10px] uppercase tracking-[0.26em] text-gold-soft mt-0.5">
              Founder Super Admin
            </div>
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-xs font-medium transition ${
                    active
                      ? 'bg-gold text-espresso font-semibold'
                      : 'text-cream/80 hover:bg-chocolate hover:text-ivory'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    {item.label}
                  </span>
                  {item.badge ? (
                    <span className="rounded-md bg-amber-300 text-espresso px-1.5 py-0.5 text-[10px] font-bold tabular-nums">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-ivory/10 space-y-3">
          <div className="rounded-xl bg-chocolate/70 p-3 text-xs">
            <div className="font-semibold truncate">{admin.name}</div>
            <div className="text-[11px] text-cream/70 truncate">{admin.email}</div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <a
              href="/"
              className="flex items-center justify-center rounded-xl border border-ivory/15 py-2 text-[11px] font-semibold text-cream/85 hover:bg-chocolate"
            >
              Café App
            </a>
            <button
              type="button"
              onClick={handleFounderLogout}
              className="flex items-center justify-center gap-1 rounded-xl border border-ivory/15 py-2 text-[11px] font-semibold text-cream/85 hover:bg-chocolate"
            >
              <LogOut className="w-3 h-3" /> Sign Out
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-ivory/95 backdrop-blur-md border-b border-beige px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 overflow-x-auto">
            <span className="font-serif text-lg font-semibold text-espresso whitespace-nowrap">
              {navItems.find((n) => n.id === activeTab)?.label}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={activeTab}
              onChange={(e) => setActiveTab(e.target.value as FounderTab)}
              className="lg:hidden rounded-xl border border-beige bg-[#FFFDF9] px-2.5 py-1.5 text-xs font-semibold"
            >
              {navItems.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={loadAllFounderData}
              disabled={loadingData}
              className="inline-flex items-center gap-1.5 rounded-xl border border-beige bg-[#FFFDF9] px-3 py-1.5 text-xs font-semibold text-espresso hover:bg-cream transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto space-y-6">
          {notice && (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex items-center justify-between">
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice('')}>
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {errorMsg && (
            <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-center justify-between">
              <span>{errorMsg}</span>
              <button type="button" onClick={() => setErrorMsg('')}>
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* 1. OVERVIEW */}
          {activeTab === 'overview' && overview && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-5">
                  <div className="text-xs text-roast">Verified Collected Revenue</div>
                  <div className="font-serif text-3xl font-semibold text-espresso mt-1 tabular-nums">
                    ₹{overview.kpis.totalCollectedRevenue.toLocaleString('en-IN')}
                  </div>
                  <div className="text-[11px] text-emerald-800 mt-1">
                    {overview.kpis.verifiedPayments} verified transactions · MRR ₹
                    {overview.kpis.mrr.toLocaleString('en-IN')}
                  </div>
                </div>

                <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-5">
                  <div className="text-xs text-roast">Pending UPI Approvals</div>
                  <div className="font-serif text-3xl font-semibold text-amber-800 mt-1 tabular-nums">
                    {overview.kpis.pendingUpiPayments}
                  </div>
                  <div className="text-[11px] text-roast mt-1">
                    ₹{overview.kpis.pendingPaymentValue.toLocaleString('en-IN')} excluded from
                    collected revenue
                  </div>
                </div>

                <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-5">
                  <div className="text-xs text-roast">Cafés &amp; Owners</div>
                  <div className="font-serif text-3xl font-semibold text-espresso mt-1 tabular-nums">
                    {overview.kpis.totalCafes}
                  </div>
                  <div className="text-[11px] text-roast mt-1">
                    {overview.kpis.activeCafes} active branches · {overview.kpis.totalOwners} owners
                  </div>
                </div>

                <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-5">
                  <div className="text-xs text-roast">Trial Conversion Rate</div>
                  <div className="font-serif text-3xl font-semibold text-espresso mt-1 tabular-nums">
                    {overview.kpis.trialConversionRate ?? 0}%
                  </div>
                  <div className="text-[11px] text-roast mt-1">
                    {overview.kpis.activeTrials ?? overview.kpis.trialingSubscriptions} active ·{' '}
                    {overview.kpis.convertedTrials ?? 0} converted ·{' '}
                    {overview.kpis.expiredTrials ?? 0} expired
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-8 bg-[#FFFDF9] border border-beige rounded-2xl p-6">
                  <h2 className="font-serif text-lg font-semibold text-espresso mb-1">
                    Verified Monthly Subscription Revenue
                  </h2>
                  <p className="text-xs text-roast mb-4">
                    Includes only verified Razorpay captures and Founder-approved UPI payments
                  </p>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overview.revenueTrend}>
                        <CartesianGrid stroke="#E5D9C8" strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="label" tick={{ fill: '#5A3D2E', fontSize: 11 }} />
                        <YAxis
                          tick={{ fill: '#5A3D2E', fontSize: 11 }}
                          tickFormatter={(v) => `₹${v}`}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#241610',
                            borderColor: '#B89152',
                            borderRadius: '12px',
                            color: '#FAF6F0',
                            fontSize: '12px',
                          }}
                        />
                        <Bar dataKey="revenue" fill="#241610" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="lg:col-span-4 bg-[#FFFDF9] border border-beige rounded-2xl p-6 space-y-4">
                  <h2 className="font-serif text-lg font-semibold text-espresso">
                    Plan Distribution
                  </h2>
                  <div className="space-y-2.5">
                    {overview.planDistribution.map((pd) => (
                      <div
                        key={pd.planCode}
                        className="flex items-center justify-between rounded-xl border border-beige bg-cream/50 px-3.5 py-2.5 text-xs"
                      >
                        <span className="font-semibold text-espresso">{pd.planName}</span>
                        <span className="font-semibold tabular-nums">{pd.count} orgs</span>
                      </div>
                    ))}
                  </div>
                  <div className="pt-3 border-t border-beige text-xs text-roast space-y-1">
                    <div>Active paid subscriptions: {overview.kpis.activeSubscriptions}</div>
                    <div>Expired subscriptions: {overview.kpis.expiredSubscriptions}</div>
                    <div>Cancelled / requested: {overview.kpis.cancelledSubscriptions}</div>
                  </div>
                </div>
              </div>

              <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6">
                <h2 className="font-serif text-lg font-semibold text-espresso mb-3">
                  Recent Platform Audit Logs
                </h2>
                <div className="divide-y divide-beige text-xs">
                  {overview.recentAuditLogs.map((log) => (
                    <div key={log.id} className="py-2.5 flex flex-wrap justify-between gap-2">
                      <div>
                        <span className="font-semibold text-espresso">{log.action}</span>{' '}
                        <span className="text-roast">by {log.actorEmail}</span>
                        <div className="text-chocolate mt-0.5">{log.details}</div>
                      </div>
                      <span className="text-[11px] text-roast tabular-nums">
                        {new Date(log.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 2. CAFES */}
          {activeTab === 'cafes' && (
            <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-serif text-xl font-semibold text-espresso">
                    Registered Cafés &amp; Branches ({cafesList.length})
                  </h2>
                  <p className="text-xs text-roast">
                    Inspect branch slugs, subscription states, or suspend/activate accounts with
                    audit trails.
                  </p>
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-roast absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search café, slug, or owner..."
                    className="rounded-xl border border-beige bg-ivory pl-8 pr-3 py-2 text-xs outline-none focus:border-gold"
                  />
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-beige text-[11px] uppercase tracking-wider text-roast">
                      <th className="py-2.5 pr-4">Café / Slug</th>
                      <th className="py-2.5 pr-4">Owner</th>
                      <th className="py-2.5 pr-4">Plan &amp; Status</th>
                      <th className="py-2.5 pr-4">Menu Sync</th>
                      <th className="py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-beige">
                    {filteredCafes.map((cafe) => (
                      <tr key={cafe.id}>
                        <td className="py-3 pr-4">
                          <div className="font-semibold text-espresso">{cafe.name}</div>
                          <div className="text-[11px] text-roast">
                            /{cafe.slug} · {cafe.city || 'No city'}
                          </div>
                        </td>
                        <td className="py-3 pr-4">
                          <div className="font-medium text-espresso">{cafe.ownerName}</div>
                          <div className="text-[11px] text-roast">{cafe.ownerEmail}</div>
                        </td>
                        <td className="py-3 pr-4">
                          <span className="inline-flex rounded-md bg-cream px-2 py-0.5 text-[11px] font-semibold capitalize">
                            {cafe.subscriptionPlan} · {cafe.subscriptionStatus}
                          </span>
                          {cafe.isSuspended && (
                            <div className="text-[11px] text-red-700 font-semibold mt-1">
                              Suspended: {cafe.suspensionReason}
                            </div>
                          )}
                        </td>
                        <td className="py-3 pr-4 tabular-nums text-roast">
                          v{cafe.menuVersion} · {cafe.isActive ? 'Live' : 'Inactive'}
                        </td>
                        <td className="py-3 text-right">
                          {cafe.isSuspended ? (
                            <button
                              type="button"
                              onClick={() => handleToggleSuspend(false, cafe.organizationId, '')}
                              className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-[11px] font-semibold text-emerald-900"
                            >
                              Reactivate
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setSuspendTarget(cafe);
                                setSuspendReason('');
                              }}
                              className="rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-[11px] font-semibold text-red-900"
                            >
                              Suspend
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 3. OWNERS */}
          {activeTab === 'owners' && (
            <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6">
              <h2 className="font-serif text-xl font-semibold text-espresso mb-4">
                Registered Café Owners ({ownersList.length})
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-beige text-[11px] uppercase tracking-wider text-roast">
                      <th className="py-2.5 pr-4">Owner</th>
                      <th className="py-2.5 pr-4">Organization &amp; Branches</th>
                      <th className="py-2.5 pr-4">Plan</th>
                      <th className="py-2.5 pr-4">Last Login</th>
                      <th className="py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-beige">
                    {ownersList.map((o) => (
                      <tr key={o.id}>
                        <td className="py-3 pr-4">
                          <div className="font-semibold text-espresso">{o.name}</div>
                          <div className="text-[11px] text-roast">{o.email}</div>
                        </td>
                        <td className="py-3 pr-4">
                          <div className="font-medium text-espresso">{o.organizationName}</div>
                          <div className="text-[11px] text-roast">
                            {o.branchCount} branch(es): {o.branches.map((b) => b.name).join(', ')}
                          </div>
                        </td>
                        <td className="py-3 pr-4 capitalize">
                          {o.subscriptionPlan} ({o.subscriptionStatus})
                        </td>
                        <td className="py-3 pr-4 text-roast">
                          {o.lastLoginAt ? new Date(o.lastLoginAt).toLocaleString() : 'Never'}
                        </td>
                        <td className="py-3">
                          <span
                            className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                              o.isSuspended
                                ? 'bg-red-100 text-red-900'
                                : 'bg-emerald-100 text-emerald-900'
                            }`}
                          >
                            {o.isSuspended ? 'Suspended' : 'Active'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 4. SUBSCRIPTION PLANS CRUD */}
          {activeTab === 'plans' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-serif text-xl font-semibold text-espresso">
                    Configurable SaaS Plans
                  </h2>
                  <p className="text-xs text-roast">
                    Adjust pricing, branch/menu limits, trial durations, and module gates
                    dynamically.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCreatingPlan(true);
                    setEditingPlan({
                      code: '',
                      name: '',
                      tagline: '',
                      monthlyPrice: 999,
                      yearlyPrice: 9990,
                      maxBranches: 1,
                      maxStaff: 10,
                      maxMenuItems: 250,
                      maxMonthlyOrders: 2000,
                      hasAnalytics: true,
                      hasAiFeatures: false,
                      hasPdfImport: true,
                      hasReports: true,
                      hasStaffManagement: true,
                      trialDays: 7,
                      isTrialAvailable: true,
                      isActive: true,
                      features: [],
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-espresso text-ivory px-4 py-2 text-xs font-semibold hover:bg-chocolate"
                >
                  <Plus className="w-4 h-4" /> New Plan
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {plansList.map((plan) => (
                  <div
                    key={plan.id}
                    className="bg-[#FFFDF9] border border-beige rounded-2xl p-5 flex flex-col justify-between gap-4"
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-xs uppercase tracking-wider font-bold text-gold">
                          {plan.code}
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                            plan.isActive
                              ? 'bg-emerald-100 text-emerald-900'
                              : 'bg-cream text-roast'
                          }`}
                        >
                          {plan.isActive ? 'Active' : 'Hidden'}
                        </span>
                      </div>
                      <h3 className="font-serif text-xl font-semibold text-espresso mt-1">
                        {plan.name}
                      </h3>
                      <div className="text-xs text-roast mt-1">
                        ₹{plan.monthlyPrice}/mo · ₹{plan.yearlyPrice}/yr
                      </div>
                      <div className="mt-3 text-xs text-chocolate space-y-1 border-t border-beige pt-3">
                        <div>
                          Limits: {plan.maxBranches} branches · {plan.maxStaff} staff ·{' '}
                          {plan.maxMenuItems} menu items
                        </div>
                        <div>
                          Modules:{' '}
                          {[
                            plan.hasAnalytics && 'Analytics',
                            plan.hasAiFeatures && 'AI',
                            plan.hasPdfImport && 'PDF/OCR',
                            plan.hasReports && 'Reports',
                            plan.hasStaffManagement && 'Staff',
                          ]
                            .filter(Boolean)
                            .join(', ') || 'Core POS'}
                        </div>
                        <div>
                          Trial: {plan.isTrialAvailable ? `${plan.trialDays} days` : 'Disabled'}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setCreatingPlan(false);
                        setEditingPlan(plan);
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-beige bg-ivory py-2 text-xs font-semibold text-espresso hover:bg-cream"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Edit Limits &amp; Pricing
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 4B. TRIALS POLICY, TRACKER & CONVERSION ANALYTICS */}
          {activeTab === 'trials' && (
            <div className="space-y-6">
              {/* Trial KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-5">
                  <div className="text-xs text-roast">Total Trials Issued</div>
                  <div className="font-serif text-3xl font-semibold text-espresso mt-1 tabular-nums">
                    {trialsData?.metrics.totalTrials ?? 0}
                  </div>
                </div>
                <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-5">
                  <div className="text-xs text-roast">Active Trials</div>
                  <div className="font-serif text-3xl font-semibold text-espresso mt-1 tabular-nums">
                    {trialsData?.metrics.activeTrials ?? 0}
                  </div>
                </div>
                <div className="bg-[#FFFDF9] border border-amber-300 rounded-2xl p-5">
                  <div className="text-xs text-roast">Expired Trials</div>
                  <div className="font-serif text-3xl font-semibold text-amber-900 mt-1 tabular-nums">
                    {trialsData?.metrics.expiredTrials ?? 0}
                  </div>
                </div>
                <div className="bg-[#FFFDF9] border border-emerald-300 rounded-2xl p-5">
                  <div className="text-xs text-roast">Converted to Paid</div>
                  <div className="font-serif text-3xl font-semibold text-emerald-900 mt-1 tabular-nums">
                    {trialsData?.metrics.convertedTrials ?? 0}
                  </div>
                </div>
                <div className="bg-espresso text-ivory rounded-2xl p-5">
                  <div className="text-xs text-gold-soft">Conversion Rate</div>
                  <div className="font-serif text-3xl font-semibold mt-1 tabular-nums">
                    {trialsData?.metrics.trialConversionRate ?? 0}%
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Global Free Trial Policy Config */}
                <form
                  onSubmit={handleSaveTrialPolicy}
                  className="lg:col-span-5 bg-[#FFFDF9] border border-beige rounded-2xl p-6 space-y-4"
                >
                  <div className="flex items-center justify-between border-b border-beige pb-3">
                    <div>
                      <h2 className="font-serif text-lg font-semibold text-espresso flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-gold" /> Global Free Trial Policy
                      </h2>
                      <p className="text-[11px] text-roast mt-0.5">
                        One-time trial per owner/café · No card required · Never auto-charges
                      </p>
                    </div>
                  </div>

                  <label className="flex items-center justify-between rounded-xl border border-beige bg-cream/50 px-3.5 py-2.5 text-xs font-semibold text-espresso cursor-pointer">
                    <span>Enable Free Trials for New Registrations</span>
                    <input
                      type="checkbox"
                      checked={trialPolicyForm.trialEnabled}
                      onChange={(e) =>
                        setTrialPolicyForm({ ...trialPolicyForm, trialEnabled: e.target.checked })
                      }
                      className="accent-espresso w-4 h-4"
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block font-semibold text-chocolate mb-1">
                        Trial Duration (Days)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={90}
                        value={trialPolicyForm.trialDurationDays}
                        onChange={(e) =>
                          setTrialPolicyForm({
                            ...trialPolicyForm,
                            trialDurationDays: Number(e.target.value) || 7,
                          })
                        }
                        className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 outline-none focus:border-gold"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-chocolate mb-1">
                        Default Trial Plan
                      </label>
                      <select
                        value={trialPolicyForm.defaultTrialPlanCode}
                        onChange={(e) =>
                          setTrialPolicyForm({
                            ...trialPolicyForm,
                            defaultTrialPlanCode: e.target.value,
                          })
                        }
                        className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 outline-none focus:border-gold"
                      >
                        {(trialsData?.availablePlans ?? plansList).map((p) => (
                          <option key={p.code} value={p.code}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block font-semibold text-chocolate mb-1">Max Branches</label>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={trialPolicyForm.trialMaxBranches}
                        onChange={(e) =>
                          setTrialPolicyForm({
                            ...trialPolicyForm,
                            trialMaxBranches: Number(e.target.value) || 1,
                          })
                        }
                        className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 outline-none focus:border-gold"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-chocolate mb-1">Max Staff</label>
                      <input
                        type="number"
                        min={1}
                        max={500}
                        value={trialPolicyForm.trialMaxStaff}
                        onChange={(e) =>
                          setTrialPolicyForm({
                            ...trialPolicyForm,
                            trialMaxStaff: Number(e.target.value) || 5,
                          })
                        }
                        className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 outline-none focus:border-gold"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-chocolate mb-1">
                        Max Menu Items
                      </label>
                      <input
                        type="number"
                        min={10}
                        max={20000}
                        value={trialPolicyForm.trialMaxMenuItems}
                        onChange={(e) =>
                          setTrialPolicyForm({
                            ...trialPolicyForm,
                            trialMaxMenuItems: Number(e.target.value) || 100,
                          })
                        }
                        className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 outline-none focus:border-gold"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-chocolate mb-1">
                        Max Monthly Orders
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={trialPolicyForm.trialMaxMonthlyOrders}
                        onChange={(e) =>
                          setTrialPolicyForm({
                            ...trialPolicyForm,
                            trialMaxMonthlyOrders: Number(e.target.value) || 0,
                          })
                        }
                        className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 outline-none focus:border-gold"
                      />
                    </div>
                  </div>

                  <div className="space-y-2 text-xs pt-1 border-t border-beige">
                    <div className="font-semibold text-chocolate">Trial Feature Access</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {[
                        { key: 'trialHasAnalytics', label: 'Advanced Analytics' },
                        { key: 'trialHasPdfImport', label: 'PDF & Image OCR Import' },
                        { key: 'trialHasReports', label: 'CSV & PDF Reports' },
                        { key: 'trialHasStaffManagement', label: 'Staff & RBAC' },
                        { key: 'trialHasAiFeatures', label: 'Dineli Intelligence AI' },
                      ].map((t) => (
                        <label key={t.key} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(
                              trialPolicyForm[t.key as keyof TrialPolicyConfig]
                            )}
                            onChange={(e) =>
                              setTrialPolicyForm({
                                ...trialPolicyForm,
                                [t.key]: e.target.checked,
                              })
                            }
                            className="accent-espresso"
                          />
                          <span>{t.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={savingTrialPolicy}
                    className="w-full rounded-xl bg-espresso text-ivory py-2.5 text-xs font-semibold hover:bg-chocolate transition disabled:opacity-60"
                  >
                    {savingTrialPolicy ? 'Saving Trial Policy...' : 'Save Trial Policy'}
                  </button>
                </form>

                {/* Active, Expired & Converted Trials Table */}
                <div className="lg:col-span-7 bg-[#FFFDF9] border border-beige rounded-2xl p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-serif text-lg font-semibold text-espresso">
                        Trial Lifecycle Tracker
                      </h2>
                      <p className="text-xs text-roast">
                        Monitor active, expired, and converted trials or grant individual extensions
                      </p>
                    </div>
                    <div className="flex bg-cream rounded-xl p-1 border border-beige text-xs">
                      {(['all', 'active', 'expired', 'converted'] as const).map((statusKey) => (
                        <button
                          key={statusKey}
                          type="button"
                          onClick={() => setTrialFilter(statusKey)}
                          className={`px-3 py-1 rounded-lg capitalize font-semibold transition ${
                            trialFilter === statusKey
                              ? 'bg-espresso text-ivory'
                              : 'text-roast hover:text-espresso'
                          }`}
                        >
                          {statusKey}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-beige text-[11px] uppercase tracking-wider text-roast">
                          <th className="py-2.5 pr-3">Café / Owner</th>
                          <th className="py-2.5 pr-3">Trial Plan</th>
                          <th className="py-2.5 pr-3">State</th>
                          <th className="py-2.5 pr-3">Timeline</th>
                          <th className="py-2.5 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-beige">
                        {(trialsData?.trials ?? [])
                          .filter((t) => trialFilter === 'all' || t.trialStatus === trialFilter)
                          .map((t) => (
                            <tr key={t.subscriptionId}>
                              <td className="py-3 pr-3">
                                <div className="font-semibold text-espresso">
                                  {t.organizationName}
                                </div>
                                <div className="text-[11px] text-roast">{t.ownerEmail}</div>
                              </td>
                              <td className="py-3 pr-3 uppercase font-semibold text-chocolate">
                                {t.planCode}
                              </td>
                              <td className="py-3 pr-3">
                                <span
                                  className={`rounded-md px-2 py-0.5 text-[11px] font-semibold capitalize ${
                                    t.trialStatus === 'converted'
                                      ? 'bg-emerald-100 text-emerald-900'
                                      : t.trialStatus === 'active'
                                        ? 'bg-cream text-espresso border border-gold/40'
                                        : 'bg-amber-100 text-amber-900'
                                  }`}
                                >
                                  {t.trialStatus}
                                </span>
                                {t.trialStatus === 'active' && (
                                  <div className="text-[11px] text-roast mt-0.5 tabular-nums">
                                    {t.daysRemaining}d left of {t.durationDays}d
                                  </div>
                                )}
                              </td>
                              <td className="py-3 pr-3 text-[11px] text-roast">
                                {t.trialStartedAt && (
                                  <div>
                                    Started {new Date(t.trialStartedAt).toLocaleDateString('en-GB')}
                                  </div>
                                )}
                                {t.trialConvertedAt ? (
                                  <div className="text-emerald-800 font-medium">
                                    Paid {new Date(t.trialConvertedAt).toLocaleDateString('en-GB')}
                                  </div>
                                ) : t.trialEndsAt ? (
                                  <div>
                                    Ends {new Date(t.trialEndsAt).toLocaleDateString('en-GB')}
                                  </div>
                                ) : null}
                              </td>
                              <td className="py-3 text-right">
                                {t.trialStatus !== 'converted' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setExtendTrialTarget(t);
                                      setExtendTrialDays(7);
                                      setExtendTrialReason('');
                                    }}
                                    className="rounded-lg border border-beige bg-ivory px-3 py-1.5 text-[11px] font-semibold text-espresso hover:bg-cream"
                                  >
                                    Extend Trial
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        {(trialsData?.trials ?? []).filter(
                          (t) => trialFilter === 'all' || t.trialStatus === trialFilter
                        ).length === 0 && (
                          <tr>
                            <td colSpan={5} className="py-8 text-center text-xs text-roast">
                              No {trialFilter === 'all' ? '' : trialFilter} trials recorded yet.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 5. ACTIVE SUBSCRIPTIONS */}
          {activeTab === 'subscriptions' && (
            <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6">
              <h2 className="font-serif text-xl font-semibold text-espresso mb-4">
                Organization Subscriptions ({subsList.length})
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-beige text-[11px] uppercase tracking-wider text-roast">
                      <th className="py-2.5 pr-4">Organization</th>
                      <th className="py-2.5 pr-4">Plan &amp; Cycle</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 pr-4">Expiry</th>
                      <th className="py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-beige">
                    {subsList.map((sub) => (
                      <tr key={sub.id}>
                        <td className="py-3 pr-4 font-semibold text-espresso">
                          {sub.organizationName}
                        </td>
                        <td className="py-3 pr-4 capitalize">
                          {sub.planCode} ({sub.billingCycle})
                        </td>
                        <td className="py-3 pr-4">
                          <span className="rounded-md bg-cream px-2 py-0.5 text-[11px] font-semibold capitalize">
                            {sub.status}
                          </span>
                        </td>
                        <td className="py-3 pr-4 text-roast">
                          {new Date(sub.expiryDate).toLocaleDateString()}
                        </td>
                        <td className="py-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setExtendTarget(sub);
                              setExtendDays(30);
                              setExtendStatus('active');
                              setExtendReason('');
                            }}
                            className="rounded-lg border border-beige bg-ivory px-3 py-1.5 text-[11px] font-semibold text-espresso hover:bg-cream"
                          >
                            Extend / Modify
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 6. PAYMENTS & UPI APPROVAL QUEUE */}
          {activeTab === 'payments' && (
            <div className="space-y-6">
              <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 space-y-4">
                <div>
                  <h2 className="font-serif text-xl font-semibold text-espresso">
                    Direct UPI Verification Queue ({pendingPayments.length} pending)
                  </h2>
                  <p className="text-xs text-roast">
                    Verify incoming UTR numbers against your bank statement before approving.
                    Approval immediately activates the café&apos;s plan and records verified
                    revenue.
                  </p>
                </div>

                {pendingPayments.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-beige p-8 text-center text-xs text-roast">
                    No pending UPI verification requests right now.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {pendingPayments.map((req) => (
                      <div
                        key={req.id}
                        className="rounded-xl border border-beige bg-ivory p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
                      >
                        <div className="space-y-1 text-xs">
                          <div className="font-semibold text-espresso text-sm">
                            {req.organizationName} — ₹{req.amount.toLocaleString('en-IN')} (
                            {req.planCode} / {req.billingCycle})
                          </div>
                          <div className="text-chocolate">
                            UTR: <code className="font-mono font-semibold">{req.utrReference}</code>
                            {req.payerUpiId ? ` · Payer UPI: ${req.payerUpiId}` : ''}
                          </div>
                          <div className="text-[11px] text-roast">
                            Submitted {new Date(req.createdAt).toLocaleString()}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {req.paymentProofDataUrl && (
                            <button
                              type="button"
                              onClick={() => setProofPreview(req.paymentProofDataUrl)}
                              className="inline-flex items-center gap-1 rounded-lg border border-beige bg-[#FFFDF9] px-3 py-1.5 text-xs font-semibold text-espresso hover:bg-cream"
                            >
                              <Eye className="w-3.5 h-3.5" /> Proof
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleApprovePayment(req.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 text-white px-3.5 py-1.5 text-xs font-semibold hover:bg-emerald-800"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Approve &amp; Activate
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRejectTarget(req);
                              setRejectReason('');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-900 hover:bg-red-100"
                          >
                            <XCircle className="w-3.5 h-3.5" /> Reject
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6">
                <h2 className="font-serif text-lg font-semibold text-espresso mb-3">
                  Complete Payment Transactions Ledger
                </h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-beige text-[11px] uppercase tracking-wider text-roast">
                        <th className="py-2 pr-4">Organization</th>
                        <th className="py-2 pr-4">Gateway</th>
                        <th className="py-2 pr-4">Reference</th>
                        <th className="py-2 pr-4">Amount</th>
                        <th className="py-2 pr-4">Status</th>
                        <th className="py-2">Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-beige">
                      {payTxns.map((t) => (
                        <tr key={t.id}>
                          <td className="py-2.5 pr-4 font-semibold text-espresso">
                            {t.organizationName}
                          </td>
                          <td className="py-2.5 pr-4 uppercase">{t.gateway}</td>
                          <td className="py-2.5 pr-4 font-mono text-[11px]">
                            {t.utrReference || t.gatewayPaymentId || '—'}
                          </td>
                          <td className="py-2.5 pr-4 tabular-nums">
                            ₹{t.amount.toLocaleString('en-IN')}
                          </td>
                          <td className="py-2.5 pr-4">
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                t.status === 'verified' || t.status === 'captured'
                                  ? 'bg-emerald-100 text-emerald-900'
                                  : t.status === 'pending'
                                    ? 'bg-amber-100 text-amber-900'
                                    : 'bg-red-100 text-red-900'
                              }`}
                            >
                              {t.status}
                            </span>
                          </td>
                          <td className="py-2.5 text-roast">
                            {new Date(t.createdAt).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 7. UPI SETTINGS */}
          {activeTab === 'upi' && (
            <form
              onSubmit={handleSaveSettings}
              className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 max-w-3xl space-y-4"
            >
              <div>
                <h2 className="font-serif text-xl font-semibold text-espresso">
                  Direct UPI Collection Settings
                </h2>
                <p className="text-xs text-roast">
                  Dynamically configures the payee UPI ID, business name, and exact-amount QR code
                  shown to café owners during checkout.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">
                    Business Payee Name
                  </label>
                  <input
                    type="text"
                    required
                    value={settings.businessName}
                    onChange={(e) => setSettings({ ...settings, businessName: e.target.value })}
                    className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2.5 text-sm outline-none focus:border-gold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">
                    Merchant UPI ID
                  </label>
                  <input
                    type="text"
                    value={settings.upiId}
                    onChange={(e) => setSettings({ ...settings, upiId: e.target.value })}
                    placeholder="dineli@okicici"
                    className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2.5 text-sm outline-none focus:border-gold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">
                    Support Email
                  </label>
                  <input
                    type="email"
                    value={settings.supportEmail}
                    onChange={(e) => setSettings({ ...settings, supportEmail: e.target.value })}
                    className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2.5 text-sm outline-none focus:border-gold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">
                    Support Phone
                  </label>
                  <input
                    type="text"
                    value={settings.supportPhone}
                    onChange={(e) => setSettings({ ...settings, supportPhone: e.target.value })}
                    className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2.5 text-sm outline-none focus:border-gold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-chocolate mb-1">
                  Owner Payment Instructions
                </label>
                <textarea
                  rows={3}
                  value={settings.paymentInstructions}
                  onChange={(e) =>
                    setSettings({ ...settings, paymentInstructions: e.target.value })
                  }
                  className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2.5 text-sm outline-none focus:border-gold"
                />
              </div>

              <div className="rounded-xl border border-beige bg-cream/40 p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-espresso">
                    Optional Static Merchant QR Code Backup
                  </div>
                  <p className="text-[11px] text-roast">
                    Dineli automatically generates an exact-amount UPI intent QR from your UPI ID.
                    Optionally upload a static bank QR as backup.
                  </p>
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-beige bg-[#FFFDF9] px-3 py-1.5 text-xs font-semibold text-espresso cursor-pointer mt-1">
                    <Upload className="w-3.5 h-3.5 text-gold" />
                    {uploadingQr ? 'Uploading...' : 'Upload Static QR'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleUploadStaticQr(f);
                      }}
                    />
                  </label>
                </div>
                {settings.upiQrDataUrl && (
                  <img
                    src={settings.upiQrDataUrl}
                    alt="Uploaded Static Merchant QR"
                    className="w-24 h-24 rounded-xl border border-beige bg-white p-1"
                  />
                )}
              </div>

              <button
                type="submit"
                className="rounded-xl bg-espresso text-ivory px-6 py-2.5 text-xs font-semibold hover:bg-chocolate"
              >
                Save UPI Configuration
              </button>
            </form>
          )}

          {/* 8. REVENUE ANALYTICS */}
          {activeTab === 'revenue' && overview && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-[#FFFDF9] border border-emerald-300 rounded-2xl p-5">
                  <div className="text-xs text-roast">Verified Collected Revenue</div>
                  <div className="font-serif text-3xl font-semibold text-emerald-900 mt-1 tabular-nums">
                    ₹{overview.kpis.totalCollectedRevenue.toLocaleString('en-IN')}
                  </div>
                  <div className="text-[11px] text-emerald-700 mt-1">
                    Confirmed Razorpay + Approved UPI
                  </div>
                </div>
                <div className="bg-[#FFFDF9] border border-amber-300 rounded-2xl p-5">
                  <div className="text-xs text-roast">Pending Verification Value</div>
                  <div className="font-serif text-3xl font-semibold text-amber-900 mt-1 tabular-nums">
                    ₹{overview.kpis.pendingPaymentValue.toLocaleString('en-IN')}
                  </div>
                  <div className="text-[11px] text-amber-700 mt-1">
                    Excluded until Founder approves
                  </div>
                </div>
                <div className="bg-[#FFFDF9] border border-red-200 rounded-2xl p-5">
                  <div className="text-xs text-roast">Failed Payments</div>
                  <div className="font-serif text-3xl font-semibold text-red-900 mt-1 tabular-nums">
                    ₹{overview.kpis.failedPaymentValue.toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-5">
                  <div className="text-xs text-roast">Refunded Value</div>
                  <div className="font-serif text-3xl font-semibold text-espresso mt-1 tabular-nums">
                    ₹{overview.kpis.refundedValue.toLocaleString('en-IN')}
                  </div>
                </div>
              </div>

              <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6">
                <h2 className="font-serif text-lg font-semibold text-espresso mb-4">
                  6-Month Verified Collected Revenue Trend
                </h2>
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={overview.revenueTrend}>
                      <CartesianGrid stroke="#E5D9C8" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: '#5A3D2E', fontSize: 11 }} />
                      <YAxis
                        tick={{ fill: '#5A3D2E', fontSize: 11 }}
                        tickFormatter={(v) => `₹${v}`}
                      />
                      <Tooltip />
                      <Bar dataKey="revenue" fill="#B89152" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          {/* 9. DEPLOYMENT & GATEWAY SETTINGS */}
          {activeTab === 'settings' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form
                onSubmit={handleSaveSettings}
                className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 space-y-4"
              >
                <h2 className="font-serif text-xl font-semibold text-espresso flex items-center gap-2">
                  <Globe className="w-5 h-5 text-gold" /> Production Domain &amp; Gateway Mode
                </h2>
                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">
                    Public QR Base URL (overrides localhost when set)
                  </label>
                  <input
                    type="url"
                    value={settings.productionBaseUrl}
                    onChange={(e) =>
                      setSettings({ ...settings, productionBaseUrl: e.target.value })
                    }
                    placeholder="https://dineli.in"
                    className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2.5 text-sm outline-none focus:border-gold"
                  />
                  <p className="text-[11px] text-roast mt-1">
                    Used by all café QR table PNG downloads, PDF stands, and bulk ZIP exports.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">
                    Razorpay Environment Mode
                  </label>
                  <select
                    value={settings.razorpayMode}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        razorpayMode: e.target.value === 'live' ? 'live' : 'test',
                      })
                    }
                    className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2.5 text-sm outline-none focus:border-gold"
                  >
                    <option value="test">Test Mode</option>
                    <option value="live">Live Production Mode</option>
                  </select>
                </div>

                <button
                  type="submit"
                  className="rounded-xl bg-espresso text-ivory px-5 py-2.5 text-xs font-semibold hover:bg-chocolate"
                >
                  Save Deployment Settings
                </button>
              </form>

              <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 space-y-3">
                <h2 className="font-serif text-xl font-semibold text-espresso flex items-center gap-2">
                  <ShieldAlert className="w-5 h-5 text-gold" /> Server Environment Health
                </h2>
                <p className="text-xs text-roast">
                  Secret keys live strictly in server environment variables and are never exposed to
                  browsers.
                </p>
                {envStatus && (
                  <div className="space-y-2 text-xs pt-2">
                    {[
                      {
                        label: 'BASE_URL Env Var',
                        ok: Boolean(envStatus.baseUrlEnv),
                        detail: envStatus.baseUrlEnv || 'Not set (using Founder Base URL or request host)',
                      },
                      {
                        label: 'RAZORPAY_KEY_ID',
                        ok: envStatus.razorpayKeyConfigured,
                        detail: envStatus.razorpayKeyConfigured ? 'Configured' : 'Pending',
                      },
                      {
                        label: 'RAZORPAY_KEY_SECRET',
                        ok: envStatus.razorpaySecretConfigured,
                        detail: envStatus.razorpaySecretConfigured ? 'Configured' : 'Pending',
                      },
                      {
                        label: 'RAZORPAY_WEBHOOK_SECRET',
                        ok: envStatus.razorpayWebhookConfigured,
                        detail: envStatus.razorpayWebhookConfigured ? 'Configured' : 'Pending',
                      },
                      {
                        label: 'GEMINI_API_KEY (AI OCR & Intelligence)',
                        ok: envStatus.geminiConfigured,
                        detail: envStatus.geminiConfigured ? 'Configured' : 'Rule/OCR fallback active',
                      },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="flex items-center justify-between rounded-xl border border-beige bg-ivory px-3.5 py-2.5"
                      >
                        <span className="font-semibold text-espresso">{row.label}</span>
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            row.ok ? 'text-emerald-800' : 'text-amber-800'
                          }`}
                        >
                          {row.ok ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5" />
                          )}
                          {row.detail}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Suspend Modal */}
      {suspendTarget && (
        <div className="fixed inset-0 z-50 bg-espresso/60 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleToggleSuspend(true, suspendTarget.organizationId, suspendReason);
            }}
            className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 w-full max-w-md space-y-4"
          >
            <h3 className="font-serif text-xl font-semibold text-espresso">
              Suspend {suspendTarget.organizationName}
            </h3>
            <p className="text-xs text-roast">
              Public QR ordering and owner operations will pause immediately until reactivated.
            </p>
            <textarea
              required
              rows={3}
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              placeholder="Mandatory audit reason..."
              className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2 text-xs outline-none focus:border-gold"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSuspendTarget(null)}
                className="rounded-xl border border-beige px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-red-700 text-white px-4 py-2 text-xs font-semibold"
              >
                Confirm Suspension
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reject UPI Modal */}
      {rejectTarget && (
        <div className="fixed inset-0 z-50 bg-espresso/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleRejectPayment}
            className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 w-full max-w-md space-y-4"
          >
            <h3 className="font-serif text-xl font-semibold text-espresso">
              Reject UPI UTR {rejectTarget.utrReference}
            </h3>
            <textarea
              required
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Reason shown to owner (e.g. UTR not found in bank settlement)..."
              className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2 text-xs outline-none focus:border-gold"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="rounded-xl border border-beige px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-red-700 text-white px-4 py-2 text-xs font-semibold"
              >
                Reject Payment
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Extend Subscription Modal */}
      {extendTarget && (
        <div className="fixed inset-0 z-50 bg-espresso/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleExtendSubscription}
            className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 w-full max-w-md space-y-4"
          >
            <h3 className="font-serif text-xl font-semibold text-espresso">
              Modify Subscription — {extendTarget.organizationName}
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Extend Days</label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={extendDays}
                  onChange={(e) => setExtendDays(Number(e.target.value))}
                  className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Status</label>
                <select
                  value={extendStatus}
                  onChange={(e) => setExtendStatus(e.target.value)}
                  className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs"
                >
                  <option value="active">Active</option>
                  <option value="trialing">Trialing</option>
                  <option value="expired">Expired</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>
            </div>
            <textarea
              required
              rows={2}
              value={extendReason}
              onChange={(e) => setExtendReason(e.target.value)}
              placeholder="Audit reason for manual override..."
              className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setExtendTarget(null)}
                className="rounded-xl border border-beige px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-espresso text-ivory px-4 py-2 text-xs font-semibold"
              >
                Save Override
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Plan Editor Modal */}
      {editingPlan && (
        <div className="fixed inset-0 z-50 bg-espresso/60 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSavePlan}
            className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 w-full max-w-lg space-y-3 my-8"
          >
            <h3 className="font-serif text-xl font-semibold text-espresso">
              {creatingPlan ? 'Create Subscription Plan' : `Edit ${editingPlan.name}`}
            </h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              {creatingPlan && (
                <div>
                  <label className="block font-semibold mb-1">Plan Code</label>
                  <input
                    type="text"
                    required
                    value={editingPlan.code || ''}
                    onChange={(e) => setEditingPlan({ ...editingPlan, code: e.target.value })}
                    placeholder="enterprise"
                    className="w-full rounded-xl border border-beige bg-ivory px-3 py-2"
                  />
                </div>
              )}
              <div className={creatingPlan ? '' : 'col-span-2'}>
                <label className="block font-semibold mb-1">Plan Name</label>
                <input
                  type="text"
                  required
                  value={editingPlan.name || ''}
                  onChange={(e) => setEditingPlan({ ...editingPlan, name: e.target.value })}
                  className="w-full rounded-xl border border-beige bg-ivory px-3 py-2"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-semibold mb-1">Tagline</label>
                <input
                  type="text"
                  value={editingPlan.tagline || ''}
                  onChange={(e) => setEditingPlan({ ...editingPlan, tagline: e.target.value })}
                  className="w-full rounded-xl border border-beige bg-ivory px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Monthly Price (INR)</label>
                <input
                  type="number"
                  value={editingPlan.monthlyPrice ?? 0}
                  onChange={(e) =>
                    setEditingPlan({ ...editingPlan, monthlyPrice: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-beige bg-ivory px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Yearly Price (INR)</label>
                <input
                  type="number"
                  value={editingPlan.yearlyPrice ?? 0}
                  onChange={(e) =>
                    setEditingPlan({ ...editingPlan, yearlyPrice: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-beige bg-ivory px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Max Branches</label>
                <input
                  type="number"
                  value={editingPlan.maxBranches ?? 1}
                  onChange={(e) =>
                    setEditingPlan({ ...editingPlan, maxBranches: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-beige bg-ivory px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Max Staff</label>
                <input
                  type="number"
                  value={editingPlan.maxStaff ?? 5}
                  onChange={(e) =>
                    setEditingPlan({ ...editingPlan, maxStaff: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-beige bg-ivory px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Max Menu Items</label>
                <input
                  type="number"
                  value={editingPlan.maxMenuItems ?? 150}
                  onChange={(e) =>
                    setEditingPlan({ ...editingPlan, maxMenuItems: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-beige bg-ivory px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Trial Days</label>
                <input
                  type="number"
                  value={editingPlan.trialDays ?? 14}
                  onChange={(e) =>
                    setEditingPlan({ ...editingPlan, trialDays: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-beige bg-ivory px-3 py-2"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs pt-2">
              {[
                { key: 'hasAnalytics', label: 'Analytics Center' },
                { key: 'hasAiFeatures', label: 'Dineli Intelligence AI' },
                { key: 'hasPdfImport', label: 'PDF / Image OCR Import' },
                { key: 'hasReports', label: 'CSV & PDF Reports' },
                { key: 'hasStaffManagement', label: 'Staff & Role Access' },
                { key: 'isTrialAvailable', label: 'Trial Eligible' },
                { key: 'isActive', label: 'Publicly Visible' },
              ].map((toggle) => (
                <label key={toggle.key} className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean((editingPlan as Record<string, unknown>)[toggle.key])}
                    onChange={(e) =>
                      setEditingPlan({ ...editingPlan, [toggle.key]: e.target.checked })
                    }
                    className="accent-espresso"
                  />
                  <span>{toggle.label}</span>
                </label>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setEditingPlan(null);
                  setCreatingPlan(false);
                }}
                className="rounded-xl border border-beige px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-espresso text-ivory px-4 py-2 text-xs font-semibold"
              >
                Save Plan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Proof Preview Modal */}
      {proofPreview && (
        <div
          className="fixed inset-0 z-50 bg-espresso/75 flex items-center justify-center p-4"
          onClick={() => setProofPreview(null)}
        >
          <div
            className="bg-[#FFFDF9] rounded-2xl p-4 max-w-lg w-full space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-espresso">Uploaded Payment Proof</span>
              <button type="button" onClick={() => setProofPreview(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={proofPreview}
              alt="UPI Payment Proof Screenshot"
              className="w-full max-h-[70vh] object-contain rounded-xl border border-beige"
            />
          </div>
        </div>
      )}

      {/* Extend Individual Trial Modal */}
      {extendTrialTarget && (
        <div className="fixed inset-0 z-50 bg-espresso/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleExtendTrial}
            className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 w-full max-w-md space-y-4"
          >
            <h3 className="font-serif text-xl font-semibold text-espresso">
              Extend Free Trial — {extendTrialTarget.organizationName}
            </h3>
            <p className="text-xs text-roast">
              Owner: {extendTrialTarget.ownerEmail}. Extends trial expiry and notifies the owner.
            </p>
            <div>
              <label className="block text-xs font-semibold mb-1">Additional Trial Days</label>
              <input
                type="number"
                min={1}
                max={90}
                value={extendTrialDays}
                onChange={(e) => setExtendTrialDays(Number(e.target.value) || 7)}
                className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs"
              />
            </div>
            <textarea
              required
              rows={2}
              value={extendTrialReason}
              onChange={(e) => setExtendTrialReason(e.target.value)}
              placeholder="Audit reason (e.g. Onboarding assistance / menu migration)..."
              className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setExtendTrialTarget(null)}
                className="rounded-xl border border-beige px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-espresso text-ivory px-4 py-2 text-xs font-semibold"
              >
                Confirm Trial Extension
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
