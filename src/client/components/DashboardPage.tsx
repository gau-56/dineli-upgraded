import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowUpRight,
  ArrowDownRight,
  Calendar,
  CheckCircle2,
  Clock,
  Coffee,
  QrCode,
  ShoppingBag,
  Sparkles,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';
import type { AuthUser, DatePreset } from '../types.ts';

interface DashboardData {
  cafe: {
    id: number;
    name: string;
    slug: string;
    branchCode: string;
    city: string | null;
    address: string | null;
    currency: string;
  };
  range: {
    preset: DatePreset;
    label: string;
  };
  kpis: {
    todayRevenue: number;
    todayOrders: number;
    periodRevenue: number;
    revenueGrowthPct: number;
    totalOrders: number;
    averageOrderValue: number;
    completedOrders: number;
    pendingOrders: number;
    cancelledOrders: number;
    completionRate: number;
    avgRating: number;
    feedbackCount: number;
    menuCount: number;
    tableCount: number;
  };
  revenueTrend: Array<{ label: string; iso: string; revenue: number; orders: number }>;
  popularDishes: Array<{ name: string; category: string; quantity: number; revenue: number }>;
  recentOrders: Array<{
    id: number;
    orderNumber: string;
    tableLabel: string;
    customerName: string;
    status: string;
    total: number;
    itemCount: number;
    createdAt: string;
  }>;
  recentActivity: Array<{
    id: number;
    actorName: string;
    actorRole: string;
    action: string;
    details: string;
    createdAt: string;
  }>;
}

interface DashboardPageProps {
  user: AuthUser;
  selectedBranchId: number;
  onNavigate: (tab: string) => void;
}

const PRESETS: Array<{ value: DatePreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7days', label: 'Last 7 Days' },
  { value: '30days', label: 'Last 30 Days' },
  { value: 'month', label: 'This Month' },
  { value: 'custom', label: 'Custom Range' },
];

export function DashboardPage({ user, selectedBranchId, onNavigate }: DashboardPageProps) {
  const [preset, setPreset] = useState<DatePreset>('7days');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [seeding, setSeeding] = useState(false);

  async function loadDashboard() {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        cafeId: String(selectedBranchId),
        period: preset,
      });
      if (preset === 'custom' && startDate && endDate) {
        qs.set('startDate', startDate);
        qs.set('endDate', endDate);
      }
      const res = await authFetch(`/api/dashboard?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load dashboard');
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch dashboard metrics.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (preset === 'custom' && (!startDate || !endDate)) return;
    loadDashboard();
  }, [selectedBranchId, preset, startDate, endDate]);

  async function handlePopulateSample() {
    setSeeding(true);
    try {
      const res = await authFetch('/api/workspace/populate-sample', {
        method: 'POST',
        body: JSON.stringify({ cafeId: selectedBranchId }),
      });
      if (res.ok) await loadDashboard();
    } finally {
      setSeeding(false);
    }
  }

  if (loading && !data) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-28 rounded-2xl bg-cream border border-beige" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-32 rounded-2xl bg-cream border border-beige" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-red-300 bg-red-50 p-6 text-sm text-red-900">
        {error}
      </div>
    );
  }

  if (!data) return null;
  const { cafe, kpis } = data;
  const c = cafe.currency;

  const statusBadge = (status: string) => {
    switch (status) {
      case 'served':
        return 'bg-emerald-950/10 text-emerald-900 border-emerald-800/20';
      case 'ready':
        return 'bg-amber-950/10 text-amber-900 border-amber-800/20';
      case 'preparing':
        return 'bg-stone-200 text-espresso border-stone-300';
      case 'cancelled':
        return 'bg-red-950/10 text-red-900 border-red-800/20';
      default:
        return 'bg-gold/15 text-espresso border-gold/40';
    }
  };

  return (
    <div className="space-y-6">
      {/* Personalized Welcome + Café Profile & Date Filters */}
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 flex flex-col xl:flex-row xl:items-center justify-between gap-5">
        <div>
          <div className="flex flex-wrap items-center gap-2.5 text-xs text-roast">
            <span className="font-semibold uppercase tracking-[0.2em] text-gold">
              {cafe.branchCode}
            </span>
            <span>·</span>
            <span>{cafe.city || 'Flagship Branch'}</span>
            <span>·</span>
            <span>{kpis.tableCount} QR Tables</span>
            <span>·</span>
            <span>{kpis.menuCount} Menu Items</span>
          </div>
          <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-espresso mt-1.5">
            Welcome back, {user.name.split(' ')[0]}
          </h1>
          <p className="text-sm text-roast mt-1">
            Live operational ledger for <span className="font-semibold text-espresso">{cafe.name}</span>
            {cafe.address ? ` — ${cafe.address}` : ''}.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="flex flex-wrap gap-1 bg-cream p-1 rounded-xl border border-beige">
            {PRESETS.map((p) => (
              <button
                key={p.value}
                type="button"
                onClick={() => setPreset(p.value)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  preset === p.value
                    ? 'bg-espresso text-ivory'
                    : 'text-roast hover:text-espresso'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {preset === 'custom' && (
            <div className="flex items-center gap-2 text-xs">
              <Calendar className="w-4 h-4 text-roast" />
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="rounded-lg border border-beige bg-ivory px-2.5 py-1.5"
              />
              <span className="text-roast">to</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="rounded-lg border border-beige bg-ivory px-2.5 py-1.5"
              />
            </div>
          )}
        </div>
      </div>

      {/* Empty Café Quick Bootstrap Banner */}
      {kpis.totalOrders === 0 && (
        <div className="rounded-2xl border border-gold/40 bg-cream/80 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Sparkles className="w-5 h-5 text-gold mt-0.5 shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-espresso">
                No orders recorded in {data.range.label} yet
              </h3>
              <p className="text-xs text-roast mt-0.5">
                Scan a table QR code in QR Tables to place a live order, or populate sample café
                history into PostgreSQL to explore analytics immediately.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('tables')}
              className="rounded-xl border border-beige bg-[#FFFDF9] px-3.5 py-2 text-xs font-semibold text-espresso hover:bg-ivory transition"
            >
              Open QR Tables
            </button>
            <button
              type="button"
              disabled={seeding}
              onClick={handlePopulateSample}
              className="rounded-xl bg-espresso text-ivory px-3.5 py-2 text-xs font-semibold hover:bg-chocolate transition disabled:opacity-60"
            >
              {seeding ? 'Populating...' : 'Load Sample History'}
            </button>
          </div>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-roast">
            <span>Today&apos;s Revenue</span>
            <TrendingUp className="w-4 h-4 text-gold" />
          </div>
          <div className="font-serif text-3xl font-semibold text-espresso mt-3 tabular-nums">
            {c}
            {kpis.todayRevenue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </div>
          <div className="text-xs text-roast mt-2 tabular-nums">
            {kpis.todayOrders} active/completed order(s) today
          </div>
        </div>

        <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-roast">
            <span>{data.range.label} Revenue</span>
            <span
              className={`inline-flex items-center gap-0.5 text-xs font-semibold ${
                kpis.revenueGrowthPct >= 0 ? 'text-emerald-800' : 'text-red-800'
              }`}
            >
              {kpis.revenueGrowthPct >= 0 ? (
                <ArrowUpRight className="w-3.5 h-3.5" />
              ) : (
                <ArrowDownRight className="w-3.5 h-3.5" />
              )}
              {Math.abs(kpis.revenueGrowthPct)}%
            </span>
          </div>
          <div className="font-serif text-3xl font-semibold text-espresso mt-3 tabular-nums">
            {c}
            {kpis.periodRevenue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </div>
          <div className="text-xs text-roast mt-2">
            Growth vs prior {data.range.label.toLowerCase()}
          </div>
        </div>

        <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-roast">
            <span>Total Orders</span>
            <ShoppingBag className="w-4 h-4 text-gold" />
          </div>
          <div className="font-serif text-3xl font-semibold text-espresso mt-3 tabular-nums">
            {kpis.totalOrders}
          </div>
          <div className="text-xs text-roast mt-2 tabular-nums">
            {kpis.completionRate}% completion rate
          </div>
        </div>

        <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-roast">
            <span>Avg Order Value</span>
            <Coffee className="w-4 h-4 text-gold" />
          </div>
          <div className="font-serif text-3xl font-semibold text-espresso mt-3 tabular-nums">
            {c}
            {kpis.averageOrderValue.toFixed(0)}
          </div>
          <div className="text-xs text-roast mt-2 tabular-nums">
            {kpis.avgRating > 0
              ? `Guest rating ${kpis.avgRating}/5 (${kpis.feedbackCount})`
              : 'Awaiting first guest review'}
          </div>
        </div>
      </div>

      {/* Order Status Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-cream/70 border border-beige rounded-2xl px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-800" />
            <div>
              <div className="text-xs text-roast font-medium">Completed Orders</div>
              <div className="text-xl font-semibold text-espresso tabular-nums">
                {kpis.completedOrders}
              </div>
            </div>
          </div>
          <span className="text-xs text-roast">Served</span>
        </div>

        <div className="bg-cream/70 border border-beige rounded-2xl px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Clock className="w-5 h-5 text-amber-800" />
            <div>
              <div className="text-xs text-roast font-medium">Pending Orders</div>
              <div className="text-xl font-semibold text-espresso tabular-nums">
                {kpis.pendingOrders}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('kitchen')}
            className="text-xs font-semibold text-espresso underline underline-offset-4 hover:text-gold"
          >
            Open Kitchen
          </button>
        </div>

        <div className="bg-cream/70 border border-beige rounded-2xl px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <XCircle className="w-5 h-5 text-red-800" />
            <div>
              <div className="text-xs text-roast font-medium">Cancelled Orders</div>
              <div className="text-xl font-semibold text-espresso tabular-nums">
                {kpis.cancelledOrders}
              </div>
            </div>
          </div>
          <span className="text-xs text-roast">{data.range.label}</span>
        </div>
      </div>

      {/* Revenue Chart + Popular Dishes */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-[#FFFDF9] border border-beige rounded-2xl p-6">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h2 className="font-serif text-lg font-semibold text-espresso">
                Revenue Trajectory
              </h2>
              <p className="text-xs text-roast mt-0.5">
                Daily non-cancelled revenue for {data.range.label.toLowerCase()}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="text-xs font-semibold text-chocolate hover:text-espresso underline underline-offset-4"
            >
              Full Analytics
            </button>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.revenueTrend}>
                <defs>
                  <linearGradient id="dineliGold" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#B89152" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#B89152" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#E5D9C8" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#5A3D2E', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#5A3D2E', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => `${c}${v}`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#241610',
                    borderColor: '#B89152',
                    borderRadius: '12px',
                    color: '#FAF6F0',
                    fontSize: '12px',
                  }}
                  formatter={(value: number) => [`${c}${Number(value).toFixed(0)}`, 'Revenue']}
                />
                <Area
                  type="monotone"
                  dataKey="revenue"
                  stroke="#3A2419"
                  strokeWidth={2.5}
                  fill="url(#dineliGold)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 bg-[#FFFDF9] border border-beige rounded-2xl p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-serif text-lg font-semibold text-espresso">Popular Dishes</h2>
              <p className="text-xs text-roast mt-0.5">Highest earning items in period</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('menu')}
              className="text-xs font-semibold text-chocolate hover:text-espresso underline underline-offset-4"
            >
              Manage Menu
            </button>
          </div>

          {data.popularDishes.length === 0 ? (
            <div className="py-12 text-center text-xs text-roast">
              No dish sales recorded in this period yet.
            </div>
          ) : (
            <div className="divide-y divide-beige">
              {data.popularDishes.map((dish, idx) => (
                <div key={dish.name} className="py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-6 h-6 rounded-md bg-cream border border-beige text-xs font-semibold text-espresso flex items-center justify-center shrink-0 tabular-nums">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-espresso truncate">{dish.name}</div>
                      <div className="text-xs text-roast">{dish.category}</div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-semibold text-espresso tabular-nums">
                      {c}
                      {dish.revenue.toFixed(0)}
                    </div>
                    <div className="text-xs text-roast tabular-nums">{dish.quantity} sold</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Orders + Business Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-[#FFFDF9] border border-beige rounded-2xl p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-serif text-lg font-semibold text-espresso">Recent Orders</h2>
            <button
              type="button"
              onClick={() => onNavigate('kitchen')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-chocolate hover:text-espresso"
            >
              <QrCode className="w-3.5 h-3.5" /> Live Queue
            </button>
          </div>
          {data.recentOrders.length === 0 ? (
            <div className="py-10 text-center text-xs text-roast">
              No orders placed during {data.range.label.toLowerCase()}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-beige text-[11px] uppercase tracking-wider text-roast">
                    <th className="py-2.5 font-semibold">Ticket</th>
                    <th className="py-2.5 font-semibold">Table / Guest</th>
                    <th className="py-2.5 font-semibold">Status</th>
                    <th className="py-2.5 font-semibold text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-beige/70">
                  {data.recentOrders.map((ord) => (
                    <tr key={ord.id} className="hover:bg-ivory/60 transition">
                      <td className="py-3 font-semibold text-espresso tabular-nums">
                        {ord.orderNumber}
                        <div className="text-[11px] font-normal text-roast">
                          {ord.itemCount} item(s)
                        </div>
                      </td>
                      <td className="py-3 text-espresso">
                        {ord.tableLabel}
                        <div className="text-[11px] text-roast">{ord.customerName}</div>
                      </td>
                      <td className="py-3">
                        <span
                          className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${statusBadge(ord.status)}`}
                        >
                          {ord.status}
                        </span>
                      </td>
                      <td className="py-3 text-right font-semibold text-espresso tabular-nums">
                        {c}
                        {ord.total.toFixed(0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-[#FFFDF9] border border-beige rounded-2xl p-6">
          <h2 className="font-serif text-lg font-semibold text-espresso mb-4">
            Business Activity
          </h2>
          {data.recentActivity.length === 0 ? (
            <div className="py-10 text-center text-xs text-roast">No activity logged yet.</div>
          ) : (
            <div className="space-y-4">
              {data.recentActivity.map((act) => (
                <div key={act.id} className="flex items-start justify-between gap-3 text-xs">
                  <div>
                    <span className="font-semibold text-espresso">{act.actorName}</span>{' '}
                    <span className="text-roast">({act.actorRole})</span>
                    <div className="text-chocolate mt-0.5">{act.details}</div>
                  </div>
                  <span className="text-[11px] text-roast shrink-0 tabular-nums">
                    {new Date(act.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
