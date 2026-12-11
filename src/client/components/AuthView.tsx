import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Coffee,
  Copy,
  CreditCard,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Upload,
} from 'lucide-react';
import { authFetch, signInWithGoogle } from '../../lib/firebase.ts';
import type { PublicPlanSpec, PublicTrialPolicy } from '../types.ts';

interface AuthViewProps {
  onAuthenticated: () => Promise<void>;
  onboardingState: {
    active: boolean;
    email: string;
    name: string;
  } | null;
  onClearOnboarding: () => void;
}

interface PaymentOptionsInfo {
  razorpayEnabled: boolean;
  razorpayMode: string;
  upiConfigured: boolean;
  businessName: string;
  supportEmail: string;
}

interface UpiIntentData {
  configured: boolean;
  businessName: string;
  upiId: string;
  amount: number;
  currency: string;
  planCode: string;
  planName: string;
  billingCycle: 'monthly' | 'yearly';
  upiUri: string;
  dynamicQrDataUrl: string;
  staticQrDataUrl: string | null;
  instructions: string;
  supportEmail: string;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

async function ensureRazorpayScript(): Promise<boolean> {
  if (window.Razorpay) return true;
  return new Promise((resolve) => {
    const existing = document.querySelector('script[data-razorpay-sdk="1"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.Razorpay)));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.dataset.razorpaySdk = '1';
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function AuthView({
  onAuthenticated,
  onboardingState,
  onClearOnboarding,
}: AuthViewProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [cafeName, setCafeName] = useState('');
  const [ownerName, setOwnerName] = useState(onboardingState?.name || '');
  const [city, setCity] = useState('');
  const [currency, setCurrency] = useState('₹');
  const [includeSampleData, setIncludeSampleData] = useState(true);

  // Plan & billing state during onboarding/signup
  const [plans, setPlans] = useState<PublicPlanSpec[]>([]);
  const [trialPolicy, setTrialPolicy] = useState<PublicTrialPolicy>({
    enabled: true,
    durationDays: 7,
    defaultPlanCode: 'professional',
    defaultPlanName: 'PROFESSIONAL',
    noPaymentDetailsRequired: true,
    noAutoCharge: true,
    limits: { maxBranches: 3, maxStaff: 15, maxMenuItems: 600, maxMonthlyOrders: 8000 },
    features: {
      hasAnalytics: true,
      hasAiFeatures: false,
      hasPdfImport: true,
      hasReports: true,
      hasStaffManagement: true,
    },
  });
  const [paymentOptions, setPaymentOptions] = useState<PaymentOptionsInfo>({
    razorpayEnabled: false,
    razorpayMode: 'test',
    upiConfigured: false,
    businessName: 'DINELI',
    supportEmail: 'support@dineli.in',
  });
  const [selectedPlanCode, setSelectedPlanCode] = useState('professional');
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [startWithTrial, setStartWithTrial] = useState(true);

  // Step 3 immediate payment state
  const [payMethod, setPayMethod] = useState<'razorpay' | 'upi'>('upi');
  const [upiIntent, setUpiIntent] = useState<UpiIntentData | null>(null);
  const [loadingIntent, setLoadingIntent] = useState(false);
  const [utrReference, setUtrReference] = useState('');
  const [payerUpiId, setPayerUpiId] = useState('');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [paymentMessage, setPaymentMessage] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/plans/public')
      .then((r) => r.json())
      .then((json) => {
        if (json.trialPolicy) {
          setTrialPolicy(json.trialPolicy);
          if (!json.trialPolicy.enabled) {
            setStartWithTrial(false);
          } else if (json.trialPolicy.defaultPlanCode) {
            setSelectedPlanCode(json.trialPolicy.defaultPlanCode);
          }
        }
        if (Array.isArray(json.plans)) {
          setPlans(json.plans);
          if (
            json.plans.length > 0 &&
            !json.plans.some(
              (p: PublicPlanSpec) =>
                p.code === (json.trialPolicy?.defaultPlanCode || selectedPlanCode)
            )
          ) {
            setSelectedPlanCode(json.plans[0].code);
          }
        }
        if (json.paymentOptions) {
          setPaymentOptions(json.paymentOptions);
          setPayMethod(json.paymentOptions.razorpayEnabled ? 'razorpay' : 'upi');
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (onboardingState?.active) {
      setOwnerName((prev) => prev || onboardingState.name || '');
      setWizardStep(1);
    }
  }, [onboardingState]);

  const activePlan = plans.find((p) => p.code === selectedPlanCode) ?? plans[0];

  async function handleGoogleLogin() {
    setError('');
    setLoading(true);
    try {
      await signInWithGoogle();
      const syncRes = await authFetch('/api/auth/firebase-sync', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const data = await syncRes.json();
      if (!syncRes.ok) {
        throw new Error(data.error || 'Google sign-in failed.');
      }
      await onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in with Google.');
    } finally {
      setLoading(false);
    }
  }

  async function loadUpiIntentForSelectedPlan() {
    setLoadingIntent(true);
    setError('');
    try {
      const res = await authFetch('/api/payments/upi/intent', {
        method: 'POST',
        body: JSON.stringify({ planCode: selectedPlanCode, billingCycle }),
      });
      const json = await res.json();
      if (!res.ok) {
        setUpiIntent(null);
        setError(json.error || 'Direct UPI is not configured yet.');
        return;
      }
      setUpiIntent(json);
    } finally {
      setLoadingIntent(false);
    }
  }

  async function finalizeOnboardingWorkspace(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (onboardingState?.active) {
        const res = await authFetch('/api/auth/onboarding', {
          method: 'POST',
          body: JSON.stringify({
            cafeName,
            ownerName: ownerName || onboardingState.name || 'Owner',
            city,
            currency,
            includeSampleData,
            planCode: selectedPlanCode,
            billingCycle,
            startWithTrial,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Unable to launch workspace.');

        if (data.paymentRequired) {
          setWizardStep(3);
          if (!paymentOptions.razorpayEnabled && paymentOptions.upiConfigured) {
            setPayMethod('upi');
            await loadUpiIntentForSelectedPlan();
          }
          return;
        }
        onClearOnboarding();
        await onAuthenticated();
      } else {
        const res = await fetch('/api/auth/signup', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cafeName,
            ownerName,
            email,
            password,
            currency,
            city,
            planCode: selectedPlanCode,
            billingCycle,
            startWithTrial,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Unable to create café account.');

        if (data.paymentRequired) {
          setWizardStep(3);
          if (!paymentOptions.razorpayEnabled && paymentOptions.upiConfigured) {
            setPayMethod('upi');
            await loadUpiIntentForSelectedPlan();
          }
          return;
        }
        await onAuthenticated();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Workspace creation failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleEmailLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Authentication failed.');
      await onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to authenticate.');
    } finally {
      setLoading(false);
    }
  }

  async function quickDemoSignIn(demoEmail: string) {
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: demoEmail, password: 'password123' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Demo sign-in failed.');
      await onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRazorpayOnboardingPay() {
    setError('');
    setLoading(true);
    try {
      const ok = await ensureRazorpayScript();
      if (!ok || !window.Razorpay) {
        throw new Error('Unable to load Razorpay Checkout.');
      }

      const orderRes = await authFetch('/api/payments/razorpay/create-order', {
        method: 'POST',
        body: JSON.stringify({ planCode: selectedPlanCode, billingCycle }),
      });
      const orderJson = await orderRes.json();
      if (!orderRes.ok) {
        throw new Error(orderJson.error || 'Unable to start Razorpay checkout.');
      }

      const rzp = new window.Razorpay({
        key: orderJson.keyId,
        amount: orderJson.amountPaise,
        currency: orderJson.currency,
        name: 'DINELI',
        description: `${orderJson.planName} (${billingCycle})`,
        order_id: orderJson.orderId,
        theme: { color: '#241610' },
        handler: async (response: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          const verifyRes = await authFetch('/api/payments/razorpay/verify', {
            method: 'POST',
            body: JSON.stringify(response),
          });
          const verifyJson = await verifyRes.json();
          if (!verifyRes.ok) {
            setError(verifyJson.error || 'Payment verification failed.');
            return;
          }
          onClearOnboarding();
          await onAuthenticated();
        },
      });
      rzp.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Razorpay checkout failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleUpiOnboardingSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const fd = new FormData();
      fd.append('planCode', selectedPlanCode);
      fd.append('billingCycle', billingCycle);
      fd.append('utrReference', utrReference.trim());
      if (payerUpiId.trim()) fd.append('payerUpiId', payerUpiId.trim());
      if (proofFile) fd.append('proof', proofFile);

      const res = await authFetch('/api/payments/upi/submit', {
        method: 'POST',
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to submit UPI reference.');
      setPaymentMessage(
        json.message ||
          'UPI reference submitted and marked PENDING. Dineli Founder approval will activate your plan.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit UPI payment.');
    } finally {
      setLoading(false);
    }
  }

  function formatPlanPrice(plan: PublicPlanSpec) {
    const amount = billingCycle === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice;
    return `₹${amount.toLocaleString('en-IN')}/${billingCycle === 'yearly' ? 'yr' : 'mo'}`;
  }

  const isWizardMode = Boolean(onboardingState?.active) || mode === 'signup';

  return (
    <div className="min-h-screen bg-ivory grid lg:grid-cols-12">
      {/* Left Brand Showcase */}
      <div className="lg:col-span-5 relative overflow-hidden bg-espresso text-ivory flex flex-col justify-between p-8 sm:p-12">
        <img
          src="/assets/images/cafe_hero_banner_1796992971844.jpg"
          alt="Dineli specialty café interior"
          className="absolute inset-0 w-full h-full object-cover opacity-35"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-espresso via-espresso/80 to-espresso/55" />

        <div className="relative z-10 flex items-center justify-between">
          <div>
            <div className="font-serif text-3xl tracking-tight font-semibold text-ivory">
              DINELI
            </div>
            <div className="text-[11px] uppercase tracking-[0.28em] text-gold-soft mt-1">
              Scan. Order. Repeat.
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md border border-gold/30 bg-chocolate/70 text-xs text-gold-soft">
            <Coffee className="w-3.5 h-3.5" /> Hospitality Cloud
          </span>
        </div>

        <div className="relative z-10 max-w-lg my-12">
          <p className="text-xs uppercase tracking-[0.24em] text-gold-soft font-semibold mb-4">
            Restaurant &amp; Café Operating System
          </p>
          <h1 className="font-serif text-4xl sm:text-5xl leading-[1.1] font-medium text-ivory">
            Every table, ticket, and pour in calm command.
          </h1>
          <p className="mt-5 text-sm leading-relaxed text-cream/80">
            Unify QR table ordering, large-scale AI menu import, live kitchen execution,
            multi-branch revenue analytics, and flexible UPI or Razorpay billing.
          </p>

          <div className="mt-8 grid grid-cols-3 gap-4 border-t border-ivory/15 pt-6">
            <div>
              <div className="font-serif text-2xl text-gold-soft">QR</div>
              <div className="text-xs text-cream/75 mt-1">Instant live menus</div>
            </div>
            <div>
              <div className="font-serif text-2xl text-gold-soft">KDS</div>
              <div className="text-xs text-cream/75 mt-1">Live kitchen tickets</div>
            </div>
            <div>
              <div className="font-serif text-2xl text-gold-soft">AI</div>
              <div className="text-xs text-cream/75 mt-1">Dineli Intelligence</div>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex flex-wrap items-center justify-between gap-4 text-xs text-cream/70">
          <div className="flex items-center gap-5">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-gold-soft" /> Role-based security
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Building2 className="w-4 h-4 text-gold-soft" /> Multi-branch ready
            </span>
          </div>
          <a
            href="/founder"
            className="text-[11px] font-semibold text-gold-soft hover:text-ivory underline underline-offset-4 transition"
          >
            Founder Console →
          </a>
        </div>
      </div>

      {/* Right Sign-In / 3-Step Onboarding Panel */}
      <div className="lg:col-span-7 flex items-center justify-center p-6 sm:p-10">
        <div
          className={`w-full ${isWizardMode && wizardStep >= 2 ? 'max-w-2xl' : 'max-w-md'} bg-[#FFFDF9] border border-beige rounded-2xl p-7 sm:p-9 shadow-sm transition-all`}
        >
          {!onboardingState?.active && wizardStep !== 3 && (
            <div className="flex rounded-xl bg-cream p-1 mb-6">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setWizardStep(1);
                  setError('');
                }}
                className={`flex-1 py-2 text-xs font-semibold rounded-lg transition ${
                  mode === 'login' ? 'bg-[#FFFDF9] text-espresso shadow-xs' : 'text-roast'
                }`}
              >
                Owner / Staff Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setWizardStep(1);
                  setError('');
                }}
                className={`flex-1 py-2 text-xs font-semibold rounded-lg transition ${
                  mode === 'signup' ? 'bg-[#FFFDF9] text-espresso shadow-xs' : 'text-roast'
                }`}
              >
                New Café Onboarding
              </button>
            </div>
          )}

          {/* LOGIN VIEW */}
          {!isWizardMode && (
            <div>
              <div className="mb-5">
                <h2 className="font-serif text-2xl font-semibold text-espresso">Sign in to Dineli</h2>
                <p className="text-xs text-roast mt-1">
                  Access your branches, live QR menu, analytics, and kitchen display.
                </p>
              </div>

              {error && (
                <div className="mb-4 rounded-lg border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900">
                  {error}
                </div>
              )}

              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={loading}
                className="w-full flex items-center justify-center gap-2.5 rounded-xl border border-beige bg-ivory py-2.5 text-sm font-semibold text-espresso hover:bg-cream transition disabled:opacity-60"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M12 10.2v3.9h5.4c-.2 1.2-1.4 3.6-5.4 3.6-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.2 14.6 2.2 12 2.2 6.6 2.2 2.2 6.6 2.2 12S6.6 21.8 12 21.8c6.9 0 9.6-4.8 9.6-7.3 0-.5-.1-.9-.1-1.3H12z"
                  />
                </svg>
                Continue with Google
              </button>

              <div className="relative my-5 flex items-center">
                <div className="flex-grow border-t border-beige" />
                <span className="mx-3 text-[11px] uppercase tracking-widest text-roast">
                  or email &amp; password
                </span>
                <div className="flex-grow border-t border-beige" />
              </div>

              <form onSubmit={handleEmailLogin} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@southway.in"
                    className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2.5 text-sm outline-none focus:border-gold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">Password</label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2.5 text-sm outline-none focus:border-gold"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-espresso text-ivory py-2.5 text-sm font-semibold hover:bg-chocolate transition disabled:opacity-60"
                >
                  {loading ? 'Signing in...' : 'Sign In'}
                </button>
              </form>

              <div className="mt-5 pt-4 border-t border-beige">
                <div className="text-[11px] uppercase tracking-wider text-roast font-semibold mb-2">
                  Explore Seeded Multi-Branch Demo
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => quickDemoSignIn('owner@southway.in')}
                    className="rounded-lg border border-beige bg-cream/60 px-3 py-2 text-xs font-medium text-espresso hover:bg-cream transition text-left"
                  >
                    <div className="font-semibold">Demo Owner</div>
                    <div className="text-[11px] text-roast truncate">owner@southway.in</div>
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => quickDemoSignIn('staff@southway.in')}
                    className="rounded-lg border border-beige bg-cream/60 px-3 py-2 text-xs font-medium text-espresso hover:bg-cream transition text-left"
                  >
                    <div className="font-semibold">Kitchen Barista</div>
                    <div className="text-[11px] text-roast truncate">staff@southway.in</div>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ONBOARDING / SIGNUP WIZARD */}
          {isWizardMode && (
            <div className="space-y-5">
              {/* Step Indicator */}
              <div className="flex items-center justify-between border-b border-beige pb-4">
                <div>
                  <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.2em] text-gold font-semibold">
                    <Sparkles className="w-3.5 h-3.5" /> Step {wizardStep} of{' '}
                    {startWithTrial ? 2 : 3}
                  </div>
                  <h2 className="font-serif text-2xl font-semibold text-espresso mt-0.5">
                    {wizardStep === 1
                      ? 'Café & Owner Profile'
                      : wizardStep === 2
                        ? 'Choose Your Dineli Plan'
                        : 'Complete Plan Activation'}
                  </h2>
                  {onboardingState?.active && (
                    <p className="text-xs text-roast mt-0.5">
                      Signed in as <strong>{onboardingState.email}</strong>
                    </p>
                  )}
                </div>
              </div>

              {error && (
                <div className="rounded-lg border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900">
                  {error}
                </div>
              )}

              {/* STEP 1: CAFE & ACCOUNT DETAILS */}
              {wizardStep === 1 && (
                <div className="space-y-4">
                  {!onboardingState?.active && (
                    <>
                      <button
                        type="button"
                        onClick={handleGoogleLogin}
                        disabled={loading}
                        className="w-full flex items-center justify-center gap-2.5 rounded-xl border border-beige bg-ivory py-2.5 text-sm font-semibold text-espresso hover:bg-cream transition"
                      >
                        <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                          <path
                            fill="#EA4335"
                            d="M12 10.2v3.9h5.4c-.2 1.2-1.4 3.6-5.4 3.6-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.2 14.6 2.2 12 2.2 6.6 2.2 2.2 6.6 2.2 12S6.6 21.8 12 21.8c6.9 0 9.6-4.8 9.6-7.3 0-.5-.1-.9-.1-1.3H12z"
                          />
                        </svg>
                        Sign Up Faster with Google
                      </button>
                      <div className="relative flex items-center">
                        <div className="flex-grow border-t border-beige" />
                        <span className="mx-3 text-[11px] uppercase tracking-widest text-roast">
                          or register with email
                        </span>
                        <div className="flex-grow border-t border-beige" />
                      </div>
                    </>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-chocolate mb-1">
                      Café or Restaurant Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={cafeName}
                      onChange={(e) => setCafeName(e.target.value)}
                      placeholder="e.g. Verandah Coffee House"
                      className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2.5 text-sm outline-none focus:border-gold"
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="col-span-2">
                      <label className="block text-xs font-semibold text-chocolate mb-1">
                        Owner Name *
                      </label>
                      <input
                        type="text"
                        required
                        value={ownerName}
                        onChange={(e) => setOwnerName(e.target.value)}
                        placeholder="Full name"
                        className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2.5 text-sm outline-none focus:border-gold"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-chocolate mb-1">
                        Currency
                      </label>
                      <select
                        value={currency}
                        onChange={(e) => setCurrency(e.target.value)}
                        className="w-full rounded-xl border border-beige bg-ivory px-2.5 py-2.5 text-sm outline-none focus:border-gold"
                      >
                        <option value="₹">INR (₹)</option>
                        <option value="$">USD ($)</option>
                        <option value="€">EUR (€)</option>
                        <option value="£">GBP (£)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-chocolate mb-1">
                      City (optional)
                    </label>
                    <input
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="Bengaluru"
                      className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2.5 text-sm outline-none focus:border-gold"
                    />
                  </div>

                  {!onboardingState?.active && (
                    <>
                      <div>
                        <label className="block text-xs font-semibold text-chocolate mb-1">
                          Owner Email *
                        </label>
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="founder@yourcafe.in"
                          className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2.5 text-sm outline-none focus:border-gold"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-chocolate mb-1">
                          Password (min 8 chars) *
                        </label>
                        <input
                          type="password"
                          required
                          minLength={8}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Create a secure password"
                          className="w-full rounded-xl border border-beige bg-ivory px-3.5 py-2.5 text-sm outline-none focus:border-gold"
                        />
                      </div>
                    </>
                  )}

                  {onboardingState?.active && (
                    <label className="flex items-start gap-2.5 rounded-xl border border-beige bg-cream/60 p-3 text-xs text-chocolate cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeSampleData}
                        onChange={(e) => setIncludeSampleData(e.target.checked)}
                        className="mt-0.5 accent-espresso"
                      />
                      <span>
                        Populate realistic sample orders &amp; guest feedback so analytics are
                        immediately interactive.
                      </span>
                    </label>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      if (!cafeName.trim() || !ownerName.trim()) {
                        setError('Please enter both your Café Name and Owner Name.');
                        return;
                      }
                      if (!onboardingState?.active && (!email.trim() || password.length < 8)) {
                        setError('Enter a valid email and a password of at least 8 characters.');
                        return;
                      }
                      setError('');
                      setWizardStep(2);
                    }}
                    className="w-full rounded-xl bg-espresso text-ivory py-3 text-sm font-semibold hover:bg-chocolate transition flex items-center justify-center gap-2"
                  >
                    Continue to Plan Selection <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* STEP 2: PLAN SELECTION */}
              {wizardStep === 2 && (
                <form onSubmit={finalizeOnboardingWorkspace} className="space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-semibold text-chocolate">Billing Cycle</span>
                    <div className="inline-flex bg-cream border border-beige rounded-xl p-1">
                      <button
                        type="button"
                        onClick={() => setBillingCycle('monthly')}
                        className={`px-3 py-1 rounded-lg text-xs font-semibold transition ${
                          billingCycle === 'monthly' ? 'bg-espresso text-ivory' : 'text-roast'
                        }`}
                      >
                        Monthly
                      </button>
                      <button
                        type="button"
                        onClick={() => setBillingCycle('yearly')}
                        className={`px-3 py-1 rounded-lg text-xs font-semibold transition ${
                          billingCycle === 'yearly' ? 'bg-espresso text-ivory' : 'text-roast'
                        }`}
                      >
                        Yearly (Save ~17%)
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {plans.map((plan) => {
                      const selected = selectedPlanCode === plan.code;
                      return (
                        <button
                          key={plan.code}
                          type="button"
                          onClick={() => setSelectedPlanCode(plan.code)}
                          className={`text-left rounded-2xl border p-4 transition flex flex-col justify-between gap-3 ${
                            selected
                              ? 'border-gold bg-cream/60 ring-2 ring-gold/40'
                              : 'border-beige bg-ivory hover:bg-cream/30'
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[11px] uppercase tracking-wider font-bold text-gold">
                                {plan.name}
                              </span>
                              {selected && <Check className="w-4 h-4 text-espresso" />}
                            </div>
                            <div className="font-serif text-xl font-semibold text-espresso mt-1 tabular-nums">
                              {formatPlanPrice(plan)}
                            </div>
                            <div className="text-[11px] text-roast mt-1 leading-snug">
                              {plan.tagline}
                            </div>
                          </div>

                          <ul className="space-y-1 text-[11px] text-chocolate border-t border-beige pt-2.5">
                            <li>
                              {plan.maxBranches} branch{plan.maxBranches > 1 ? 'es' : ''} ·{' '}
                              {plan.maxStaff} staff
                            </li>
                            <li>{plan.maxMenuItems} menu items</li>
                            <li>
                              {plan.hasPdfImport ? '✓ PDF/Image OCR Import' : 'CSV/Excel Import'}
                            </li>
                            <li>
                              {plan.hasAiFeatures ? '✓ Dineli Intelligence AI' : 'Core POS & QR'}
                            </li>
                          </ul>
                        </button>
                      );
                    })}
                  </div>

                  {trialPolicy.enabled ? (
                    <label className="flex items-start gap-2.5 rounded-xl border border-gold/40 bg-cream/70 p-3.5 text-xs text-chocolate cursor-pointer">
                      <input
                        type="checkbox"
                        checked={startWithTrial}
                        onChange={(e) => setStartWithTrial(e.target.checked)}
                        className="mt-0.5 accent-espresso"
                      />
                      <div className="space-y-1">
                        <div>
                          <strong>
                            Start with {trialPolicy.durationDays}-day free trial ({trialPolicy.defaultPlanName} features)
                          </strong>
                        </div>
                        <div className="text-[11px] text-roast">
                          No card or UPI payment details required. You will never be auto-charged
                          when the {trialPolicy.durationDays}-day trial ends — choose Razorpay or
                          Direct UPI anytime up to Day {trialPolicy.durationDays}.
                        </div>
                      </div>
                    </label>
                  ) : (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                      Free trials are currently paused by the Dineli platform administrator. Select
                      your plan above to continue via Razorpay or Direct UPI.
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => setWizardStep(1)}
                      className="rounded-xl border border-beige px-4 py-2.5 text-xs font-semibold text-espresso hover:bg-cream transition flex items-center gap-1.5"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" /> Back
                    </button>

                    <button
                      type="submit"
                      disabled={loading}
                      className="flex-1 rounded-xl bg-espresso text-ivory py-3 text-sm font-semibold hover:bg-chocolate transition disabled:opacity-60 flex items-center justify-center gap-2"
                    >
                      {loading
                        ? 'Provisioning workspace...'
                        : startWithTrial && trialPolicy.enabled
                          ? `Start ${trialPolicy.durationDays}-Day Free Trial & Launch`
                          : 'Create Workspace & Proceed to Payment'}
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </form>
              )}

              {/* STEP 3: IMMEDIATE PAYMENT (WHEN TRIAL UNCHECKED) */}
              {wizardStep === 3 && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-beige bg-cream/60 p-4 flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold text-espresso">
                        {activePlan?.name} Plan ({billingCycle})
                      </div>
                      <div className="text-[11px] text-roast">
                        Your café account is provisioned in <strong>pending_payment</strong> mode.
                      </div>
                    </div>
                    <div className="font-serif text-xl font-semibold text-espresso tabular-nums">
                      ₹
                      {(billingCycle === 'yearly'
                        ? activePlan?.yearlyPrice ?? 0
                        : activePlan?.monthlyPrice ?? 0
                      ).toLocaleString('en-IN')}
                    </div>
                  </div>

                  {paymentMessage ? (
                    <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-xs text-emerald-900 space-y-3">
                      <div className="flex items-center gap-2 font-semibold text-sm">
                        <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                        UPI Submission Received
                      </div>
                      <p>{paymentMessage}</p>
                      <button
                        type="button"
                        onClick={async () => {
                          onClearOnboarding();
                          await onAuthenticated();
                        }}
                        className="rounded-xl bg-espresso text-ivory px-4 py-2.5 text-xs font-semibold hover:bg-chocolate transition"
                      >
                        Enter Café Workspace
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => setPayMethod('razorpay')}
                          className={`rounded-xl border p-3 text-left transition ${
                            payMethod === 'razorpay'
                              ? 'border-gold bg-cream/70 ring-1 ring-gold'
                              : 'border-beige bg-ivory'
                          }`}
                        >
                          <div className="flex items-center gap-2 text-xs font-semibold text-espresso">
                            <CreditCard className="w-4 h-4 text-gold" /> Razorpay Instant
                          </div>
                          <div className="text-[11px] text-roast mt-0.5">
                            {paymentOptions.razorpayEnabled
                              ? 'Cards, UPI, Netbanking'
                              : 'Requires Razorpay keys'}
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setPayMethod('upi');
                            if (!upiIntent) loadUpiIntentForSelectedPlan();
                          }}
                          className={`rounded-xl border p-3 text-left transition ${
                            payMethod === 'upi'
                              ? 'border-gold bg-cream/70 ring-1 ring-gold'
                              : 'border-beige bg-ivory'
                          }`}
                        >
                          <div className="flex items-center gap-2 text-xs font-semibold text-espresso">
                            <Smartphone className="w-4 h-4 text-gold" /> Direct UPI QR
                          </div>
                          <div className="text-[11px] text-roast mt-0.5">
                            {paymentOptions.upiConfigured
                              ? 'Scan QR & submit UTR'
                              : 'Founder UPI setup pending'}
                          </div>
                        </button>
                      </div>

                      {payMethod === 'razorpay' ? (
                        <div className="space-y-3 rounded-xl border border-beige bg-ivory p-4">
                          <p className="text-xs text-roast">
                            Pay securely through Razorpay. Subscription activates immediately upon
                            server-side HMAC signature verification.
                          </p>
                          <button
                            type="button"
                            disabled={loading || !paymentOptions.razorpayEnabled}
                            onClick={handleRazorpayOnboardingPay}
                            className="w-full rounded-xl bg-espresso text-ivory py-3 text-xs font-semibold hover:bg-chocolate transition disabled:opacity-50"
                          >
                            {paymentOptions.razorpayEnabled
                              ? loading
                                ? 'Opening Razorpay...'
                                : 'Pay Now via Razorpay'
                              : 'Razorpay not configured — switch to Direct UPI or continue to Billing'}
                          </button>
                        </div>
                      ) : (
                        <form
                          onSubmit={handleUpiOnboardingSubmit}
                          className="space-y-3 rounded-xl border border-beige bg-ivory p-4"
                        >
                          {loadingIntent ? (
                            <div className="text-xs text-roast py-4 text-center">
                              Generating exact-amount UPI QR...
                            </div>
                          ) : upiIntent ? (
                            <>
                              <div className="flex flex-col sm:flex-row gap-4 items-center">
                                <img
                                  src={upiIntent.dynamicQrDataUrl}
                                  alt="Dineli UPI Payment QR"
                                  className="w-36 h-36 rounded-xl border border-beige bg-white p-1.5"
                                />
                                <div className="space-y-1.5 text-xs flex-1">
                                  <div className="font-semibold text-espresso">
                                    Pay ₹{upiIntent.amount.toLocaleString('en-IN')} to{' '}
                                    {upiIntent.businessName}
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <code className="rounded bg-cream px-2 py-1 text-[11px] font-mono">
                                      {upiIntent.upiId}
                                    </code>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        navigator.clipboard?.writeText(upiIntent.upiId);
                                        setCopiedUpi(true);
                                        setTimeout(() => setCopiedUpi(false), 1800);
                                      }}
                                      className="text-[11px] font-semibold text-gold inline-flex items-center gap-1"
                                    >
                                      <Copy className="w-3 h-3" /> {copiedUpi ? 'Copied' : 'Copy'}
                                    </button>
                                  </div>
                                  <p className="text-[11px] text-roast">{upiIntent.instructions}</p>
                                </div>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <div>
                                  <label className="block text-[11px] font-semibold text-chocolate mb-1">
                                    UTR / Transaction Reference *
                                  </label>
                                  <input
                                    type="text"
                                    required
                                    value={utrReference}
                                    onChange={(e) => setUtrReference(e.target.value)}
                                    placeholder="e.g. 429108551234"
                                    className="w-full rounded-xl border border-beige bg-[#FFFDF9] px-3 py-2 text-xs outline-none focus:border-gold"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-chocolate mb-1">
                                    Your UPI ID (optional)
                                  </label>
                                  <input
                                    type="text"
                                    value={payerUpiId}
                                    onChange={(e) => setPayerUpiId(e.target.value)}
                                    placeholder="cafe@oksbi"
                                    className="w-full rounded-xl border border-beige bg-[#FFFDF9] px-3 py-2 text-xs outline-none focus:border-gold"
                                  />
                                </div>
                              </div>

                              <div>
                                <label className="block text-[11px] font-semibold text-chocolate mb-1">
                                  Payment Screenshot Proof (optional)
                                </label>
                                <label className="flex items-center gap-2 rounded-xl border border-dashed border-beige bg-[#FFFDF9] px-3 py-2 text-xs text-roast cursor-pointer">
                                  <Upload className="w-3.5 h-3.5 text-gold" />
                                  <span className="truncate">
                                    {proofFile ? proofFile.name : 'Upload PNG/JPG screenshot'}
                                  </span>
                                  <input
                                    type="file"
                                    accept="image/png,image/jpeg,image/webp"
                                    className="hidden"
                                    onChange={(e) => setProofFile(e.target.files?.[0] ?? null)}
                                  />
                                </label>
                              </div>

                              <button
                                type="submit"
                                disabled={loading}
                                className="w-full rounded-xl bg-espresso text-ivory py-2.5 text-xs font-semibold hover:bg-chocolate transition disabled:opacity-60"
                              >
                                {loading ? 'Submitting UTR...' : 'Submit UTR for Founder Verification'}
                              </button>
                            </>
                          ) : (
                            <div className="text-xs text-roast">
                              Direct UPI has not been configured by the Dineli Founder yet. You can
                              continue to your dashboard and complete billing later.
                            </div>
                          )}
                        </form>
                      )}

                      <button
                        type="button"
                        onClick={async () => {
                          onClearOnboarding();
                          await onAuthenticated();
                        }}
                        className="w-full text-center text-xs font-semibold text-roast hover:text-espresso underline underline-offset-4 pt-1"
                      >
                        Enter workspace now &amp; finish payment from Subscription Billing
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
