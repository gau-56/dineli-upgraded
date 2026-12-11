import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  QrCode,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';
import type { PublicPlanSpec, TrialInfoPayload } from '../types.ts';

interface SubscriptionPayload {
  subscription: {
    plan: string;
    planName: string;
    status: string;
    isAllowedOperational?: boolean;
    billingCycle: 'monthly' | 'yearly';
    renewalDate: string;
    expiryDate: string;
    trialEndsAt: string | null;
    isSuspended: boolean;
    suspensionReason: string | null;
    paymentGatewayStatus: string;
  };
  trialInfo?: TrialInfoPayload;
  usage: {
    branchesUsed: number;
    branchesLimit: number;
    staffUsed: number;
    staffLimit: number;
    menuItemsUsed: number;
    menuItemsLimit: number;
    ordersThisPeriod: number;
    monthlyOrderLimit: number;
  };
  plans: PublicPlanSpec[];
  paymentOptions: {
    razorpayEnabled: boolean;
    razorpayMode: string;
    upiConfigured: boolean;
  };
  paymentRequests: Array<{
    id: number;
    planCode: string;
    billingCycle: string;
    amount: number;
    currency: string;
    paymentMethod: string;
    status: string;
    utrReference: string | null;
    rejectionReason: string | null;
    createdAt: string;
  }>;
  billingHistory: Array<{
    id: number;
    invoiceNumber: string;
    plan: string;
    amount: number;
    currency: string;
    status: string;
    description: string;
    createdAt: string;
  }>;
}

interface UpiIntentPayload {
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

async function loadRazorpayCheckoutScript(): Promise<boolean> {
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

export function SubscriptionsPage({
  isOwner,
  currency,
  trialInfo: initialTrialInfo,
  onPlanUpdated,
}: {
  isOwner: boolean;
  currency: string;
  trialInfo?: TrialInfoPayload | null;
  onPlanUpdated?: () => void;
}) {
  const [data, setData] = useState<SubscriptionPayload | null>(null);
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [busyPlan, setBusyPlan] = useState('');
  const [startingTrial, setStartingTrial] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Payment Checkout Modal State
  const [checkoutPlan, setCheckoutPlan] = useState<PublicPlanSpec | null>(null);
  const [payMethod, setPayMethod] = useState<'razorpay' | 'upi'>('razorpay');
  const [upiIntent, setUpiIntent] = useState<UpiIntentPayload | null>(null);
  const [loadingIntent, setLoadingIntent] = useState(false);
  const [utrReference, setUtrReference] = useState('');
  const [payerUpiId, setPayerUpiId] = useState('');
  const [notes, setNotes] = useState('');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [submittingUpi, setSubmittingUpi] = useState(false);
  const [copiedUpi, setCopiedUpi] = useState(false);

  // Cancel modal
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  async function loadSub() {
    const res = await authFetch('/api/subscription');
    const json = await res.json();
    if (res.ok) {
      setData(json);
      setCycle(json.subscription.billingCycle === 'yearly' ? 'yearly' : 'monthly');
    }
  }

  useEffect(() => {
    loadSub();
  }, []);

  async function handleStartEligibleTrial() {
    setStartingTrial(true);
    setError('');
    setNotice('');
    try {
      const res = await authFetch('/api/subscription/start-trial', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Unable to start free trial.');
      setNotice(
        `${json.trialDurationDays}-day free trial activated with no card required and zero automatic billing.`
      );
      await loadSub();
      onPlanUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start free trial.');
    } finally {
      setStartingTrial(false);
    }
  }

  async function openPaymentCheckout(
    plan: PublicPlanSpec,
    preferredMethod?: 'razorpay' | 'upi'
  ) {
    setError('');
    setNotice('');
    setCheckoutPlan(plan);
    setUpiIntent(null);
    setUtrReference('');
    setPayerUpiId('');
    setNotes('');
    setProofFile(null);

    const targetMethod =
      preferredMethod ?? (data?.paymentOptions.razorpayEnabled ? 'razorpay' : 'upi');
    setPayMethod(targetMethod);
    if (targetMethod === 'upi') {
      await fetchUpiIntent(plan.code, cycle);
    }
  }

  async function fetchUpiIntent(planCode: string, billingCycle: 'monthly' | 'yearly') {
    setLoadingIntent(true);
    setError('');
    try {
      const res = await authFetch('/api/payments/upi/intent', {
        method: 'POST',
        body: JSON.stringify({ planCode, billingCycle }),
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

  async function handleRazorpayCheckout(plan: PublicPlanSpec) {
    setBusyPlan(plan.code);
    setError('');
    setNotice('');
    try {
      const res = await authFetch('/api/payments/razorpay/create-order', {
        method: 'POST',
        body: JSON.stringify({ planCode: plan.code, billingCycle: cycle }),
      });
      const order = await res.json();
      if (!res.ok) {
        throw new Error(order.error || 'Unable to start Razorpay checkout.');
      }

      const loaded = await loadRazorpayCheckoutScript();
      if (!loaded || !window.Razorpay) {
        throw new Error('Could not load Razorpay Checkout script. Check network connectivity.');
      }

      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: order.businessName || 'DINELI',
        description: `${order.planName} (${cycle}) Subscription`,
        order_id: order.orderId,
        prefill: order.prefill,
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
            setError(verifyJson.error || 'Payment signature verification failed.');
            return;
          }
          setCheckoutPlan(null);
          setNotice(
            `Payment verified! Subscription activated on ${order.planName} (${cycle}).`
          );
          await loadSub();
          onPlanUpdated?.();
        },
      });
      rzp.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Razorpay payment.');
    } finally {
      setBusyPlan('');
    }
  }

  async function handleUpiSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!checkoutPlan) return;
    setSubmittingUpi(true);
    setError('');
    setNotice('');
    try {
      const form = new FormData();
      form.append('planCode', checkoutPlan.code);
      form.append('billingCycle', cycle);
      form.append('utrReference', utrReference.trim());
      form.append('payerUpiId', payerUpiId.trim());
      form.append('notes', notes.trim());
      if (proofFile) form.append('proof', proofFile);

      const res = await authFetch('/api/payments/upi/submit', {
        method: 'POST',
        body: form,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to submit UPI payment.');
      setCheckoutPlan(null);
      setNotice(json.message);
      await loadSub();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit UPI reference.');
    } finally {
      setSubmittingUpi(false);
    }
  }

  async function handleDownloadInvoice(invoiceId: number, invoiceNumber: string) {
    const res = await authFetch(`/api/subscription/invoices/${invoiceId}.pdf`);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${invoiceNumber}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function handleCancelSubmit(e: React.FormEvent) {
    e.preventDefault();
    const res = await authFetch('/api/subscription/cancel', {
      method: 'POST',
      body: JSON.stringify({ reason: cancelReason }),
    });
    const json = await res.json();
    if (res.ok) {
      setCancelOpen(false);
      setCancelReason('');
      setNotice(json.message);
      await loadSub();
      onPlanUpdated?.();
    } else {
      setError(json.error || 'Failed to submit cancellation request.');
    }
  }

  if (!data) {
    return <div className="h-80 rounded-2xl bg-cream border border-beige animate-pulse" />;
  }

  const { subscription, usage, plans, paymentOptions, paymentRequests, billingHistory } = data;
  const trialInfo = data.trialInfo ?? initialTrialInfo ?? null;
  const recommendedUpgradePlan =
    plans.find((p) => p.code === (trialInfo?.trialPlanCode || subscription.plan)) ??
    plans.find((p) => p.code === 'professional') ??
    plans[0];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="text-xs uppercase tracking-[0.2em] text-gold font-semibold">
            Subscription &amp; Billing
          </div>
          <h1 className="font-serif text-2xl font-semibold text-espresso mt-1">
            Plan: {subscription.planName} ·{' '}
            <span className="capitalize">
              {trialInfo?.isTrialing
                ? `Free Trial (Day ${trialInfo.trialDayNumber} of ${trialInfo.trialDurationDays})`
                : subscription.status.replace('_', ' ')}
            </span>
          </h1>
          <p className="text-xs text-roast mt-1">
            {trialInfo?.isTrialing && subscription.trialEndsAt
              ? `Trial ends ${new Date(subscription.trialEndsAt).toLocaleDateString('en-GB')} (${trialInfo.trialDaysRemaining} day${trialInfo.trialDaysRemaining === 1 ? '' : 's'} left · No auto-charge)`
              : subscription.trialEndsAt && trialInfo?.isTrialExpired
                ? `Trial ended ${new Date(subscription.trialEndsAt).toLocaleDateString('en-GB')} · No automatic charges`
                : `Renewal ${new Date(subscription.renewalDate).toLocaleDateString('en-GB')}`}{' '}
            · {subscription.paymentGatewayStatus}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex bg-cream rounded-xl p-1 border border-beige">
            <button
              type="button"
              onClick={() => setCycle('monthly')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${
                cycle === 'monthly' ? 'bg-espresso text-ivory' : 'text-roast'
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setCycle('yearly')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${
                cycle === 'yearly' ? 'bg-espresso text-ivory' : 'text-roast'
              }`}
            >
              Yearly (Save ~17%)
            </button>
          </div>
          {isOwner &&
            subscription.status === 'active' && (
              <button
                type="button"
                onClick={() => setCancelOpen(true)}
                className="rounded-xl border border-beige bg-ivory px-3.5 py-2 text-xs font-semibold text-roast hover:bg-cream"
              >
                Cancel Renewal
              </button>
            )}
        </div>
      </div>

      {/* Day 7 Final-Day Upgrade Screen OR Expired Trial Upgrade Prompt */}
      {(trialInfo?.isTrialExpired || (trialInfo?.isTrialing && trialInfo.isFinalTrialDay)) && (
        <div
          className={`rounded-2xl border p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
            trialInfo.isTrialExpired
              ? 'border-red-300 bg-red-50 text-red-950'
              : 'border-gold bg-espresso text-ivory'
          }`}
        >
          <div className="space-y-1.5 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.2em] font-semibold text-gold">
              {trialInfo.isTrialExpired ? (
                <>
                  <AlertTriangle className="w-3.5 h-3.5 text-red-700" /> Free Trial Completed
                </>
              ) : (
                <>
                  <Clock className="w-3.5 h-3.5 text-gold-soft" /> Day {trialInfo.trialDayNumber} of{' '}
                  {trialInfo.trialDurationDays} — Upgrade to Continue
                </>
              )}
            </div>
            <h2
              className={`font-serif text-xl font-semibold ${
                trialInfo.isTrialExpired ? 'text-red-950' : 'text-ivory'
              }`}
            >
              {trialInfo.isTrialExpired
                ? `Your ${trialInfo.trialDurationDays}-day free trial has ended — no automatic charges were made`
                : `Today is Day ${trialInfo.trialDayNumber} of your ${trialInfo.trialDurationDays}-day free trial`}
            </h2>
            <p
              className={`text-xs leading-relaxed ${
                trialInfo.isTrialExpired ? 'text-red-900' : 'text-cream/80'
              }`}
            >
              Dineli never stores cards or auto-charges after your trial ends. To keep QR ordering,
              live kitchen tickets, and menu imports uninterrupted, choose a plan and complete
              payment via Razorpay or Direct UPI.
            </p>
          </div>

          {isOwner && recommendedUpgradePlan && (
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => openPaymentCheckout(recommendedUpgradePlan, 'razorpay')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gold text-espresso px-4 py-2.5 text-xs font-semibold hover:bg-gold-soft transition"
              >
                <CreditCard className="w-3.5 h-3.5" /> Upgrade via Razorpay
              </button>
              <button
                type="button"
                onClick={() => openPaymentCheckout(recommendedUpgradePlan, 'upi')}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-4 py-2.5 text-xs font-semibold transition ${
                  trialInfo.isTrialExpired
                    ? 'border-espresso bg-espresso text-ivory hover:bg-chocolate'
                    : 'border-ivory/30 bg-chocolate text-ivory hover:bg-chocolate/80'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" /> Pay via Direct UPI
              </button>
            </div>
          )}
        </div>
      )}

      {/* Active Early-Day Trial Status Strip */}
      {trialInfo?.isTrialing && !trialInfo.isFinalTrialDay && (
        <div className="rounded-2xl border border-gold/40 bg-cream/70 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-espresso">
          <div className="flex items-start gap-2.5">
            <Sparkles className="w-4 h-4 text-gold shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">
                {trialInfo.trialDurationDays}-Day Free Trial Active · Day {trialInfo.trialDayNumber}{' '}
                of {trialInfo.trialDurationDays} ({trialInfo.trialDaysRemaining} days remaining)
              </div>
              <p className="text-roast mt-0.5">
                Includes Founder-configured {subscription.planName} trial features. No payment
                details required and zero automatic billing when your trial finishes.
              </p>
            </div>
          </div>
          {isOwner && recommendedUpgradePlan && (
            <button
              type="button"
              onClick={() => openPaymentCheckout(recommendedUpgradePlan)}
              className="rounded-xl bg-espresso text-ivory px-4 py-2 text-xs font-semibold hover:bg-chocolate shrink-0"
            >
              Upgrade Early
            </button>
          )}
        </div>
      )}

      {/* Eligible 1-Time Trial Activation for pending_payment orgs that opted out at signup */}
      {isOwner &&
        subscription.status === 'pending_payment' &&
        trialInfo?.trialEligible && (
          <div className="rounded-2xl border border-gold/40 bg-cream/60 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-espresso">
            <div>
              <div className="font-semibold">
                Activate Your One-Time {trialInfo.trialDurationDays}-Day Free Trial
              </div>
              <p className="text-roast mt-0.5">
                Try Dineli with no card or UPI details required and zero automatic charges.
              </p>
            </div>
            <button
              type="button"
              disabled={startingTrial}
              onClick={handleStartEligibleTrial}
              className="rounded-xl bg-espresso text-ivory px-4 py-2 text-xs font-semibold hover:bg-chocolate shrink-0 disabled:opacity-60"
            >
              {startingTrial
                ? 'Activating Trial...'
                : `Start ${trialInfo.trialDurationDays}-Day Free Trial`}
            </button>
          </div>
        )}

      {error && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-gold/40 bg-cream px-4 py-3 text-xs text-espresso flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-gold shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Usage & Entitlements Meters */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-5">
          <div className="text-xs text-roast">Branch Capacity</div>
          <div className="font-serif text-2xl font-semibold text-espresso mt-1 tabular-nums">
            {usage.branchesUsed} / {usage.branchesLimit}
          </div>
          <div className="h-2 bg-cream rounded-full mt-3 overflow-hidden">
            <div
              className="h-full bg-espresso rounded-full"
              style={{
                width: `${Math.min(100, (usage.branchesUsed / Math.max(1, usage.branchesLimit)) * 100)}%`,
              }}
            />
          </div>
        </div>
        <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-5">
          <div className="text-xs text-roast">Staff Seats Used</div>
          <div className="font-serif text-2xl font-semibold text-espresso mt-1 tabular-nums">
            {usage.staffUsed} / {usage.staffLimit}
          </div>
          <div className="h-2 bg-cream rounded-full mt-3 overflow-hidden">
            <div
              className="h-full bg-gold rounded-full"
              style={{
                width: `${Math.min(100, (usage.staffUsed / Math.max(1, usage.staffLimit)) * 100)}%`,
              }}
            />
          </div>
        </div>
        <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-5">
          <div className="text-xs text-roast">Menu Items (Branch)</div>
          <div className="font-serif text-2xl font-semibold text-espresso mt-1 tabular-nums">
            {usage.menuItemsUsed} / {usage.menuItemsLimit}
          </div>
          <div className="h-2 bg-cream rounded-full mt-3 overflow-hidden">
            <div
              className="h-full bg-chocolate rounded-full"
              style={{
                width: `${Math.min(100, (usage.menuItemsUsed / Math.max(1, usage.menuItemsLimit)) * 100)}%`,
              }}
            />
          </div>
        </div>
        <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-5">
          <div className="text-xs text-roast">Tracked Orders</div>
          <div className="font-serif text-2xl font-semibold text-espresso mt-1 tabular-nums">
            {usage.ordersThisPeriod}
            {usage.monthlyOrderLimit > 0 ? ` / ${usage.monthlyOrderLimit}` : ''}
          </div>
          <div className="text-xs text-roast mt-2">
            {usage.monthlyOrderLimit === 0 ? 'Unlimited QR order throughput' : 'Monthly tier allowance'}
          </div>
        </div>
      </div>

      {/* Plan Comparison */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {plans.map((plan) => {
          const isCurrent =
            subscription.plan === plan.code && subscription.status === 'active';
          const displayPrice = cycle === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice;
          return (
            <div
              key={plan.code}
              className={`rounded-2xl p-6 flex flex-col justify-between border ${
                isCurrent
                  ? 'bg-espresso text-ivory border-espresso'
                  : 'bg-[#FFFDF9] text-espresso border-beige'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-[0.22em] text-gold">
                    {plan.name}
                  </span>
                  {subscription.plan === plan.code && (
                    <span className="rounded bg-gold text-espresso px-2 py-0.5 text-[10px] font-semibold uppercase">
                      {subscription.status === 'active' ? 'Current Plan' : subscription.status.replace('_', ' ')}
                    </span>
                  )}
                </div>

                <div className="mt-4 flex items-baseline gap-1 tabular-nums">
                  <span className="font-serif text-3xl font-semibold">
                    {currency}
                    {displayPrice.toLocaleString('en-IN')}
                  </span>
                  <span className={`text-xs ${isCurrent ? 'text-cream/70' : 'text-roast'}`}>
                    /{cycle === 'yearly' ? 'year' : 'month'}
                  </span>
                </div>

                <p className={`text-xs mt-1.5 ${isCurrent ? 'text-cream/80' : 'text-roast'}`}>
                  {plan.tagline}
                </p>

                <div className={`text-xs mt-2 font-medium ${isCurrent ? 'text-gold-soft' : 'text-chocolate'}`}>
                  {plan.maxBranches} branch(es) · {plan.maxStaff} staff · {plan.maxMenuItems} dishes
                </div>

                <ul className="mt-5 space-y-2.5 text-xs">
                  {plan.features.map((f) => (
                    <li key={f} className="flex items-center gap-2">
                      <Check className="w-3.5 h-3.5 text-gold shrink-0" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {isOwner && (
                <button
                  type="button"
                  disabled={busyPlan === plan.code}
                  onClick={() => openPaymentCheckout(plan)}
                  className={`mt-6 w-full rounded-xl py-2.5 text-xs font-semibold transition ${
                    isCurrent
                      ? 'bg-gold text-espresso hover:bg-gold-soft'
                      : 'bg-espresso text-ivory hover:bg-chocolate'
                  }`}
                >
                  {isCurrent ? `Renew ${plan.name}` : `Subscribe / Pay for ${plan.name}`}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Pending / Recent Payment Verification Requests */}
      {paymentRequests.length > 0 && (
        <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6">
          <h2 className="font-serif text-lg font-semibold text-espresso mb-4 flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-gold" /> Payment Submissions &amp; Verification Status
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-beige uppercase tracking-wider text-roast">
                  <th className="py-2">Plan</th>
                  <th className="py-2">Method</th>
                  <th className="py-2">Reference / UTR</th>
                  <th className="py-2">Status</th>
                  <th className="py-2">Notes</th>
                  <th className="py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-beige/70">
                {paymentRequests.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 font-semibold uppercase text-espresso">
                      {r.planCode} ({r.billingCycle})
                    </td>
                    <td className="py-2.5 uppercase text-roast">{r.paymentMethod.replace('_', ' ')}</td>
                    <td className="py-2.5 font-mono text-espresso">{r.utrReference || 'Gateway Order'}</td>
                    <td className="py-2.5 uppercase text-[11px] font-semibold">
                      <span
                        className={
                          r.status === 'approved' || r.status === 'paid'
                            ? 'text-emerald-900'
                            : r.status === 'rejected' || r.status === 'failed'
                              ? 'text-red-800'
                              : 'text-amber-900'
                        }
                      >
                        {r.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-roast">
                      {r.rejectionReason || (r.status === 'pending' ? 'Awaiting Founder verification' : 'Verified')}
                    </td>
                    <td className="py-2.5 text-right font-semibold tabular-nums">
                      {currency}
                      {r.amount.toLocaleString('en-IN')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Billing History & PDF Invoices */}
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-serif text-lg font-semibold text-espresso flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-gold" /> Verified Invoices &amp; Billing History
          </h2>
          <span className="text-[11px] text-roast">
            Razorpay ({paymentOptions.razorpayMode.toUpperCase()}) &amp; Direct UPI supported
          </span>
        </div>
        {billingHistory.length === 0 ? (
          <p className="text-xs text-roast py-6">No billing invoices issued yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-beige uppercase tracking-wider text-roast">
                  <th className="py-2">Invoice</th>
                  <th className="py-2">Plan</th>
                  <th className="py-2">Description</th>
                  <th className="py-2">Status</th>
                  <th className="py-2 text-right">Amount</th>
                  <th className="py-2 text-right">PDF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-beige/70">
                {billingHistory.map((b) => (
                  <tr key={b.id}>
                    <td className="py-3 font-semibold text-espresso tabular-nums">
                      {b.invoiceNumber}
                    </td>
                    <td className="py-3 uppercase font-semibold">{b.plan}</td>
                    <td className="py-3 text-roast">{b.description}</td>
                    <td className="py-3 uppercase text-[11px] font-semibold">{b.status}</td>
                    <td className="py-3 text-right font-semibold text-espresso tabular-nums">
                      {b.currency}
                      {b.amount.toLocaleString('en-IN')}
                    </td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleDownloadInvoice(b.id, b.invoiceNumber)}
                        className="inline-flex items-center gap-1 rounded-lg border border-beige bg-ivory px-2.5 py-1 text-[11px] font-semibold text-espresso hover:bg-cream"
                      >
                        <Download className="w-3 h-3" /> PDF
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Payment Modal: Razorpay + Direct UPI */}
      {checkoutPlan && (
        <div className="fixed inset-0 z-50 bg-espresso/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FFFDF9] border border-beige rounded-2xl w-full max-w-xl max-h-[92vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-beige">
              <div>
                <div className="text-[11px] uppercase tracking-widest text-gold font-semibold">
                  Verified Subscription Checkout
                </div>
                <h2 className="font-serif text-xl font-semibold text-espresso">
                  {checkoutPlan.name} · {currency}
                  {(cycle === 'yearly'
                    ? checkoutPlan.yearlyPrice
                    : checkoutPlan.monthlyPrice
                  ).toLocaleString('en-IN')}{' '}
                  ({cycle})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setCheckoutPlan(null)}
                className="p-1.5 rounded-lg hover:bg-cream"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex bg-cream rounded-xl p-1 border border-beige">
              <button
                type="button"
                onClick={() => setPayMethod('razorpay')}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold transition ${
                  payMethod === 'razorpay' ? 'bg-espresso text-ivory' : 'text-roast'
                }`}
              >
                Razorpay (UPI / Cards / Netbanking)
              </button>
              <button
                type="button"
                onClick={() => {
                  setPayMethod('upi');
                  if (!upiIntent) fetchUpiIntent(checkoutPlan.code, cycle);
                }}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold transition ${
                  payMethod === 'upi' ? 'bg-espresso text-ivory' : 'text-roast'
                }`}
              >
                Direct UPI Transfer (Manual UTR)
              </button>
            </div>

            {payMethod === 'razorpay' ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-beige bg-ivory p-4 text-xs text-roast space-y-1.5">
                  <div className="font-semibold text-espresso">
                    Instant Activation via Razorpay Signature Verification
                  </div>
                  <p>
                    Supports UPI apps, debit/credit cards, and netbanking. Your subscription
                    activates immediately after server-side HMAC signature verification.
                  </p>
                </div>
                {!paymentOptions.razorpayEnabled && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
                    Razorpay API keys (<code className="font-mono">RAZORPAY_KEY_ID</code> /{' '}
                    <code className="font-mono">RAZORPAY_KEY_SECRET</code>) are not configured on
                    this environment yet. Use Direct UPI Transfer or set Razorpay keys in server
                    environment variables.
                  </div>
                )}
                <button
                  type="button"
                  disabled={!paymentOptions.razorpayEnabled || busyPlan === checkoutPlan.code}
                  onClick={() => handleRazorpayCheckout(checkoutPlan)}
                  className="w-full rounded-xl bg-espresso text-ivory py-3 text-xs font-semibold hover:bg-chocolate transition disabled:opacity-50"
                >
                  {busyPlan === checkoutPlan.code
                    ? 'Initializing Razorpay...'
                    : `Pay ${currency}${(cycle === 'yearly'
                        ? checkoutPlan.yearlyPrice
                        : checkoutPlan.monthlyPrice
                      ).toLocaleString('en-IN')} with Razorpay`}
                </button>
              </div>
            ) : loadingIntent ? (
              <div className="h-48 rounded-xl bg-cream animate-pulse" />
            ) : !upiIntent ? (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
                Business UPI ID has not been configured by the Dineli Founder yet. Please configure
                UPI settings in <span className="font-semibold">/founder</span> or pay via Razorpay.
              </div>
            ) : (
              <form onSubmit={handleUpiSubmit} className="space-y-4">
                <div className="grid sm:grid-cols-2 gap-4 items-center rounded-2xl border border-beige bg-ivory p-4">
                  <div className="text-center">
                    <img
                      src={upiIntent.dynamicQrDataUrl}
                      alt="Dynamic UPI Payment QR"
                      className="w-44 h-44 mx-auto rounded-xl border border-beige bg-[#FFFDF9] p-2"
                    />
                    <a
                      href={upiIntent.upiUri}
                      className="inline-flex items-center gap-1 mt-2 text-[11px] font-semibold text-espresso underline"
                    >
                      <QrCode className="w-3 h-3" /> Open in UPI App
                    </a>
                  </div>
                  <div className="space-y-2 text-xs">
                    <div className="text-[11px] uppercase tracking-wider text-gold font-semibold">
                      Pay Exact Amount
                    </div>
                    <div className="font-serif text-2xl font-semibold text-espresso tabular-nums">
                      {currency}
                      {upiIntent.amount.toLocaleString('en-IN')}
                    </div>
                    <div>
                      <span className="text-roast">Payee:</span>{' '}
                      <span className="font-semibold text-espresso">{upiIntent.businessName}</span>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-roast">UPI ID:</span>
                      <code className="font-mono font-semibold text-espresso bg-cream px-2 py-0.5 rounded">
                        {upiIntent.upiId}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(upiIntent.upiId);
                          setCopiedUpi(true);
                          setTimeout(() => setCopiedUpi(false), 1800);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] text-chocolate underline"
                      >
                        <Copy className="w-3 h-3" /> {copiedUpi ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <p className="text-[11px] text-roast leading-relaxed pt-1">
                      {upiIntent.instructions}
                    </p>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-chocolate mb-1">
                      UTR / UPI Transaction ID *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={6}
                      maxLength={40}
                      value={utrReference}
                      onChange={(e) => setUtrReference(e.target.value)}
                      placeholder="e.g. 429108349201"
                      className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs font-mono outline-none focus:border-gold"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-chocolate mb-1">
                      Your Payer UPI ID (optional)
                    </label>
                    <input
                      type="text"
                      value={payerUpiId}
                      onChange={(e) => setPayerUpiId(e.target.value)}
                      placeholder="owner@okhdfcbank"
                      className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs outline-none focus:border-gold"
                    />
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-3 items-center">
                  <div>
                    <label className="block text-xs font-semibold text-chocolate mb-1">
                      Payment Screenshot Proof (optional)
                    </label>
                    <label className="inline-flex items-center gap-1.5 rounded-xl border border-beige bg-cream px-3 py-2 text-xs font-semibold text-espresso cursor-pointer hover:bg-beige/60 w-full justify-center">
                      <Upload className="w-3.5 h-3.5" />
                      {proofFile ? proofFile.name : 'Upload PNG / JPG Proof'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => setProofFile(e.target.files?.[0] ?? null)}
                      />
                    </label>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-chocolate mb-1">
                      Payment Notes (optional)
                    </label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Paid via GPay / PhonePe"
                      className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs outline-none focus:border-gold"
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-beige bg-cream/60 p-3 text-[11px] text-chocolate flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-gold shrink-0" />
                  <span>
                    Submissions remain <strong>PENDING</strong> until verified by the Dineli Founder.
                    Duplicate UTR references are automatically rejected.
                  </span>
                </div>

                <button
                  type="submit"
                  disabled={submittingUpi}
                  className="w-full rounded-xl bg-espresso text-ivory py-3 text-xs font-semibold hover:bg-chocolate transition disabled:opacity-60"
                >
                  {submittingUpi ? 'Submitting UTR...' : 'Submit UTR for Verification'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Cancel Modal */}
      {cancelOpen && (
        <div className="fixed inset-0 z-50 bg-espresso/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCancelSubmit}
            className="bg-[#FFFDF9] border border-beige rounded-2xl max-w-md w-full p-6 space-y-4"
          >
            <h3 className="font-serif text-xl font-semibold text-espresso">
              Request Subscription Cancellation
            </h3>
            <p className="text-xs text-roast">
              Your café workspace remains active until the end of the current paid period.
            </p>
            <textarea
              rows={3}
              required
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Optional feedback or reason for cancelling..."
              className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs outline-none focus:border-gold"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelOpen(false)}
                className="rounded-xl border border-beige px-4 py-2 text-xs font-semibold"
              >
                Keep Plan
              </button>
              <button
                type="submit"
                className="rounded-xl bg-red-900 text-ivory px-4 py-2 text-xs font-semibold"
              >
                Confirm Cancellation Request
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
