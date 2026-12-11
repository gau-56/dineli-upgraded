import { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Building2,
  ChefHat,
  Clock,
  CreditCard,
  FileDown,
  FileUp,
  LayoutDashboard,
  LogOut,
  Menu as MenuIcon,
  MessageSquareHeart,
  QrCode,
  ShieldAlert,
  Sparkles,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { auth, authFetch, logOutFirebase } from '../lib/firebase.ts';
import type { SessionPayload, StaffRole } from './types.ts';
import { AuthView } from './components/AuthView.tsx';
import { DashboardPage } from './components/DashboardPage.tsx';
import { AnalyticsPage } from './components/AnalyticsPage.tsx';
import { IntelligencePage } from './components/IntelligencePage.tsx';
import { MenuPage } from './components/MenuPage.tsx';
import { MenuImportPage } from './components/MenuImportPage.tsx';
import { TablesPage } from './components/TablesPage.tsx';
import { KitchenPage } from './components/KitchenPage.tsx';
import { FeedbackPage } from './components/FeedbackPage.tsx';
import { StaffPage } from './components/StaffPage.tsx';
import { BranchesPage } from './components/BranchesPage.tsx';
import { SubscriptionsPage } from './components/SubscriptionsPage.tsx';
import { NotificationsPage } from './components/NotificationsPage.tsx';
import { ReportsPage } from './components/ReportsPage.tsx';
import { FounderConsole } from './components/FounderConsole.tsx';

interface NavItem {
  id: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles: StaffRole[];
  section: 'core' | 'operations' | 'enterprise';
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'dashboard',
    label: 'Overview',
    icon: LayoutDashboard,
    roles: ['owner', 'manager', 'waiter'],
    section: 'core',
  },
  {
    id: 'analytics',
    label: 'Analytics',
    icon: BarChart3,
    roles: ['owner', 'manager'],
    section: 'core',
  },
  {
    id: 'intelligence',
    label: 'Dineli Intelligence',
    icon: Sparkles,
    roles: ['owner', 'manager'],
    section: 'core',
  },
  {
    id: 'menu',
    label: 'Menu Studio',
    icon: UtensilsCrossed,
    roles: ['owner', 'manager', 'kitchen'],
    section: 'operations',
  },
  {
    id: 'menu-import',
    label: 'Bulk Menu Import',
    icon: FileUp,
    roles: ['owner', 'manager'],
    section: 'operations',
  },
  {
    id: 'tables',
    label: 'QR Tables',
    icon: QrCode,
    roles: ['owner', 'manager', 'waiter'],
    section: 'operations',
  },
  {
    id: 'kitchen',
    label: 'Live Kitchen',
    icon: ChefHat,
    roles: ['owner', 'manager', 'kitchen', 'waiter'],
    section: 'operations',
  },
  {
    id: 'feedback',
    label: 'Feedback',
    icon: MessageSquareHeart,
    roles: ['owner', 'manager', 'waiter'],
    section: 'operations',
  },
  {
    id: 'staff',
    label: 'Staff & Roles',
    icon: Users,
    roles: ['owner', 'manager'],
    section: 'enterprise',
  },
  {
    id: 'branches',
    label: 'Branches',
    icon: Building2,
    roles: ['owner', 'manager'],
    section: 'enterprise',
  },
  {
    id: 'reports',
    label: 'Reports & Exports',
    icon: FileDown,
    roles: ['owner', 'manager'],
    section: 'enterprise',
  },
  {
    id: 'subscriptions',
    label: 'Subscription',
    icon: CreditCard,
    roles: ['owner', 'manager'],
    section: 'enterprise',
  },
  {
    id: 'notifications',
    label: 'Notifications',
    icon: Bell,
    roles: ['owner', 'manager', 'kitchen', 'waiter'],
    section: 'enterprise',
  },
];

export function App() {
  const isFounderRoute =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/founder');

  if (isFounderRoute) {
    return <FounderConsole />;
  }

  return <WorkspaceApp />;
}

function WorkspaceApp() {
  const [session, setSession] = useState<SessionPayload | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [onboardingState, setOnboardingState] = useState<{
    active: boolean;
    email: string;
    name: string;
  } | null>(null);

  const [activeTab, setActiveTab] = useState('dashboard');
  const [selectedBranchId, setSelectedBranchId] = useState<number>(1);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const day7PromptedForUserRef = useRef<number | null>(null);

  async function refreshSession() {
    setCheckingAuth(true);
    try {
      const res = await authFetch('/api/auth/me');
      if (res.ok) {
        const payload = (await res.json()) as SessionPayload;
        setSession(payload);
        setOnboardingState(null);
        setSelectedBranchId((prev) =>
          payload.branches.some((b) => b.id === prev)
            ? prev
            : payload.user.cafeId
        );

        const isBillingRole =
          payload.user.role === 'owner' || payload.user.role === 'manager';
        const isExpired =
          Boolean(payload.trialInfo?.isTrialExpired) ||
          payload.organization?.subscriptionStatus === 'expired';
        const isDay7 = Boolean(payload.trialInfo?.isFinalTrialDay);

        const allowed = NAV_ITEMS.filter((n) => n.roles.includes(payload.user.role));
        if (isBillingRole && isExpired) {
          setActiveTab('subscriptions');
        } else if (
          isBillingRole &&
          isDay7 &&
          day7PromptedForUserRef.current !== payload.user.id
        ) {
          day7PromptedForUserRef.current = payload.user.id;
          setActiveTab('subscriptions');
        } else {
          setActiveTab((curr) =>
            allowed.some((n) => n.id === curr)
              ? curr
              : payload.user.role === 'kitchen'
                ? 'kitchen'
                : 'dashboard'
          );
        }

        authFetch('/api/notifications')
          .then((r) => r.json())
          .then((n) => {
            if (typeof n.unreadCount === 'number') setUnreadCount(n.unreadCount);
          })
          .catch(() => {});
        return;
      }

      const errData = await res.json().catch(() => ({}));
      if (res.status === 403 && errData.needsOnboarding) {
        setSession(null);
        setOnboardingState({
          active: true,
          email: errData.email || '',
          name: errData.name || '',
        });
        return;
      }

      setSession(null);
    } finally {
      setCheckingAuth(false);
    }
  }

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, () => {
      refreshSession();
    });
    return () => unsub();
  }, []);

  async function handleSignOut() {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
    if (auth.currentUser) {
      await logOutFirebase().catch(() => {});
    }
    setSession(null);
    setOnboardingState(null);
  }

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-ivory flex items-center justify-center">
        <div className="text-center space-y-2">
          <div className="font-serif text-3xl font-semibold text-espresso">DINELI</div>
          <div className="text-xs uppercase tracking-[0.25em] text-gold">
            Scan. Order. Repeat.
          </div>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <AuthView
        onAuthenticated={refreshSession}
        onboardingState={onboardingState}
        onClearOnboarding={() => setOnboardingState(null)}
      />
    );
  }

  const { user, organization, branches, trialInfo } = session;
  const activeBranch = branches.find((b) => b.id === selectedBranchId) ?? branches[0];
  const isTrialOrSubExpired =
    Boolean(trialInfo?.isTrialExpired) || organization?.subscriptionStatus === 'expired';
  const visibleNav = NAV_ITEMS.filter((n) => {
    if (!n.roles.includes(user.role)) return false;
    if (isTrialOrSubExpired && (user.role === 'owner' || user.role === 'manager')) {
      return n.id === 'subscriptions' || n.id === 'notifications';
    }
    return true;
  });

  const renderSection = (section: NavItem['section'], title: string) => {
    const items = visibleNav.filter((n) => n.section === section);
    if (items.length === 0) return null;
    return (
      <div className="space-y-1">
        <div className="px-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-cream/50">
          {title}
        </div>
        {items.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium transition ${
                active
                  ? 'bg-gold text-espresso font-semibold'
                  : 'text-cream/80 hover:bg-chocolate hover:text-ivory'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 shrink-0" />
                {item.label}
              </span>
              {item.id === 'notifications' && unreadCount > 0 && (
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                    active ? 'bg-espresso text-ivory' : 'bg-gold/25 text-gold-soft'
                  }`}
                >
                  {unreadCount}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-ivory text-espresso flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 bg-espresso text-ivory flex-col justify-between border-r border-chocolate sticky top-0 h-screen overflow-y-auto">
        <div className="p-5 space-y-6">
          <div className="px-2 pt-1 pb-4 border-b border-ivory/10">
            <div className="font-serif text-2xl font-semibold tracking-tight text-ivory">
              DINELI
            </div>
            <div className="text-[10px] uppercase tracking-[0.26em] text-gold-soft mt-0.5">
              Scan. Order. Repeat.
            </div>
          </div>

          <nav className="space-y-5">
            {renderSection('core', 'Executive')}
            {renderSection('operations', 'Operations')}
            {renderSection('enterprise', 'Organization')}
          </nav>
        </div>

        <div className="p-4 border-t border-ivory/10 space-y-3">
          <div className="rounded-xl bg-chocolate/70 p-3 text-xs">
            <div className="font-semibold text-ivory truncate">{user.name}</div>
            <div className="text-[11px] text-cream/70 truncate">{user.email}</div>
            <div className="mt-2 inline-flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-gold-soft font-semibold">
              {user.role} · {organization?.subscriptionPlanName ?? organization?.subscriptionPlan ?? 'Starter'}
            </div>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center justify-center gap-2 rounded-xl border border-ivory/15 py-2 text-xs font-semibold text-cream/85 hover:bg-chocolate transition"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-espresso/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-64 bg-espresso text-ivory h-full overflow-y-auto p-5 flex flex-col justify-between">
            <div className="space-y-5">
              <div className="flex items-center justify-between pb-3 border-b border-ivory/10">
                <div>
                  <div className="font-serif text-xl font-semibold">DINELI</div>
                  <div className="text-[10px] uppercase tracking-[0.22em] text-gold-soft">
                    Scan. Order. Repeat.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1 text-cream/80"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="space-y-4">
                {renderSection('core', 'Executive')}
                {renderSection('operations', 'Operations')}
                {renderSection('enterprise', 'Organization')}
              </nav>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              className="mt-6 w-full flex items-center justify-center gap-2 rounded-xl border border-ivory/15 py-2 text-xs font-semibold"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-ivory/90 backdrop-blur-md border-b border-beige px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-beige bg-[#FFFDF9]"
              aria-label="Open menu"
            >
              <MenuIcon className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-wider text-roast font-semibold truncate">
                {organization?.name || 'Dineli Workspace'}
              </div>
              <div className="text-sm font-semibold text-espresso truncate">
                {visibleNav.find((n) => n.id === activeTab)?.label || 'Overview'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {branches.length > 1 && user.role === 'owner' ? (
              <select
                value={selectedBranchId}
                onChange={(e) => setSelectedBranchId(Number(e.target.value))}
                className="rounded-xl border border-beige bg-[#FFFDF9] px-3 py-2 text-xs font-semibold text-espresso outline-none focus:border-gold"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.branchCode})
                  </option>
                ))}
              </select>
            ) : (
              <span className="hidden sm:inline-block rounded-xl border border-beige bg-[#FFFDF9] px-3 py-1.5 text-xs font-semibold text-espresso">
                {activeBranch?.name || user.cafeName}
              </span>
            )}

            <button
              type="button"
              onClick={() => setActiveTab('notifications')}
              className="relative p-2 rounded-xl border border-beige bg-[#FFFDF9] hover:bg-cream transition"
              title="Notifications"
            >
              <Bell className="w-4 h-4 text-espresso" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 rounded-md bg-espresso text-ivory px-1.5 py-0.2 text-[10px] font-semibold tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 p-5 sm:p-8 max-w-[1440px] w-full mx-auto space-y-5">
          {organization?.isSuspended && (
            <div className="rounded-2xl border border-red-300 bg-red-50 px-5 py-4 text-xs text-red-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-sm">Workspace Suspended by Dineli Admin</div>
                  <p className="mt-0.5">
                    {organization.suspensionReason ||
                      'Contact Dineli support or review your billing status.'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {!organization?.isSuspended &&
            trialInfo?.isTrialing &&
            activeTab !== 'subscriptions' && (
              <div
                className={`rounded-2xl border px-5 py-3.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  trialInfo.isFinalTrialDay
                    ? 'border-gold bg-espresso text-ivory'
                    : 'border-gold/40 bg-cream/80 text-espresso'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <Clock
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      trialInfo.isFinalTrialDay ? 'text-gold-soft' : 'text-gold'
                    }`}
                  />
                  <div>
                    <div className="font-semibold">
                      {trialInfo.isFinalTrialDay
                        ? `Final Day (Day ${trialInfo.trialDayNumber} of ${trialInfo.trialDurationDays}) of Your Free Trial`
                        : `Free Trial Active — Day ${trialInfo.trialDayNumber} of ${trialInfo.trialDurationDays} (${trialInfo.trialDaysRemaining} days left)`}
                    </div>
                    <p
                      className={`mt-0.5 ${
                        trialInfo.isFinalTrialDay ? 'text-cream/80' : 'text-roast'
                      }`}
                    >
                      {trialInfo.isFinalTrialDay
                        ? 'You will not be auto-charged. Upgrade today via Razorpay or Direct UPI to keep all features uninterrupted.'
                        : 'Enjoy Professional plan trial access with zero card details or automatic billing.'}
                    </p>
                  </div>
                </div>
                {(user.role === 'owner' || user.role === 'manager') && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('subscriptions')}
                    className={`rounded-xl px-4 py-2 text-xs font-semibold shrink-0 ${
                      trialInfo.isFinalTrialDay
                        ? 'bg-gold text-espresso hover:bg-gold-soft'
                        : 'bg-espresso text-ivory hover:bg-chocolate'
                    }`}
                  >
                    {trialInfo.isFinalTrialDay ? 'Upgrade via Razorpay / UPI' : 'View Billing'}
                  </button>
                )}
              </div>
            )}

          {!organization?.isSuspended &&
            (organization?.subscriptionStatus === 'pending_payment' ||
              isTrialOrSubExpired) && (
              <div className="rounded-2xl border border-amber-300 bg-amber-50 px-5 py-4 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-sm">
                      {organization?.subscriptionStatus === 'pending_payment'
                        ? 'Subscription Payment Verification Pending'
                        : trialInfo?.isTrialExpired
                          ? `${trialInfo.trialDurationDays}-Day Free Trial Ended — No Automatic Charges`
                          : 'Subscription Expired'}
                    </div>
                    <p className="mt-0.5">
                      {organization?.subscriptionStatus === 'pending_payment'
                        ? 'Complete Razorpay checkout or wait for Founder approval of your submitted UPI UTR to unlock full plan features.'
                        : 'Choose a Dineli plan and upgrade via Razorpay or Direct UPI to restore full café operations.'}
                    </p>
                  </div>
                </div>
                {(user.role === 'owner' || user.role === 'manager') && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('subscriptions')}
                    className="rounded-xl bg-espresso text-ivory px-4 py-2 text-xs font-semibold hover:bg-chocolate shrink-0"
                  >
                    Upgrade via Razorpay / UPI
                  </button>
                )}
              </div>
            )}

          {isTrialOrSubExpired &&
            (user.role === 'owner' || user.role === 'manager') &&
            activeTab !== 'notifications' ? (
            <SubscriptionsPage
              isOwner={user.role === 'owner'}
              currency={activeBranch?.currency ?? user.currency}
              trialInfo={trialInfo}
              onPlanUpdated={refreshSession}
            />
          ) : (
            <>
              {activeTab === 'dashboard' && (
                <DashboardPage
                  user={user}
                  selectedBranchId={selectedBranchId}
                  onNavigate={setActiveTab}
                />
              )}
          {activeTab === 'analytics' && (
            <AnalyticsPage
              selectedBranchId={selectedBranchId}
              onNavigate={setActiveTab}
            />
          )}
          {activeTab === 'intelligence' && (
            <IntelligencePage
              selectedBranchId={selectedBranchId}
              onNavigate={setActiveTab}
            />
          )}
          {activeTab === 'menu' && (
            <MenuPage
              selectedBranchId={selectedBranchId}
              currency={activeBranch?.currency ?? user.currency}
              canEdit={user.role === 'owner' || user.role === 'manager'}
              onNavigate={setActiveTab}
            />
          )}
          {activeTab === 'menu-import' && (
            <MenuImportPage
              selectedBranchId={selectedBranchId}
              currency={activeBranch?.currency ?? user.currency}
              canEdit={user.role === 'owner' || user.role === 'manager'}
              onNavigate={setActiveTab}
            />
          )}
          {activeTab === 'tables' && (
            <TablesPage
              selectedBranchId={selectedBranchId}
              currency={activeBranch?.currency ?? user.currency}
              canEdit={user.role === 'owner' || user.role === 'manager'}
            />
          )}
          {activeTab === 'kitchen' && (
            <KitchenPage
              selectedBranchId={selectedBranchId}
              cafeSlug={activeBranch?.slug ?? user.cafeSlug}
              currency={activeBranch?.currency ?? user.currency}
              role={user.role}
            />
          )}
          {activeTab === 'feedback' && (
            <FeedbackPage
              selectedBranchId={selectedBranchId}
              canResolve={user.role === 'owner' || user.role === 'manager'}
            />
          )}
          {activeTab === 'staff' && (
            <StaffPage
              selectedBranchId={selectedBranchId}
              cafeSlug={activeBranch?.slug ?? user.cafeSlug}
              currentUserRole={user.role}
            />
          )}
          {activeTab === 'branches' && (
            <BranchesPage
              isOwner={user.role === 'owner'}
              selectedBranchId={selectedBranchId}
              onSelectBranch={(id) => {
                setSelectedBranchId(id);
                setActiveTab('dashboard');
              }}
              onBranchesChanged={refreshSession}
            />
          )}
          {activeTab === 'reports' && (
            <ReportsPage selectedBranchId={selectedBranchId} />
          )}
          {activeTab === 'subscriptions' && (
            <SubscriptionsPage
              isOwner={user.role === 'owner'}
              currency={activeBranch?.currency ?? user.currency}
              trialInfo={trialInfo}
              onPlanUpdated={refreshSession}
            />
          )}
          {activeTab === 'notifications' && (
            <NotificationsPage onUnreadChange={setUnreadCount} />
          )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
