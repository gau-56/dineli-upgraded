import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { authFetch } from '../../lib/firebase.ts';
import type { DatePreset } from '../types.ts';

interface AnalyticsPayload {
  cafe: { name: string; currency: string };
  range: { preset: DatePreset; label: string };
  revenueSeries: {
    daily: Array<{ label: string; revenue: number; orders: number }>;
    weekly: Array<{ label: string; revenue: number; orders: number }>;
    monthly: Array<{ label: string; revenue: number; orders: number }>;
    yearly: Array<{ label: string; revenue: number; orders: number }>;
  };
  orders: {
    total: number;
    nonCancelled: number;
    completionRate: number;
    averageOrderValue: number;
    byStatus: Array<{ status: string; count: number }>;
    hourlyDistribution: Array<{ label: string; orders: number; revenue: number }>;
    peakHour: { label: string; orders: number; revenue: number } | null;
  };
  menu: {
    bestSellingItems: Array<{ id: number; name: string; category: string; quantity: number; revenue: number }>;
    leastSellingItems: Array<{ id: number; name: string; category: string; quantity: number; revenue: number }>;
    categoryPerformance: Array<{ category: string; quantity: number; revenue: number; itemCount: number }>;
  };
  customers: {
    identifiableCustomers: number;
    repeatCustomers: number;
    repeatRate: number;
    feedbackTotal: number;
    avgOverall: number;
    avgFood: number;
    avgService: number;
    ratingDistribution: Array<{ label: string; count: number }>;
    satisfactionTrend: Array<{ date: string; overall: number; food: number; service: number }>;
  };
  branchComparison: Array<{
    cafeId: number;
    name: string;
    orders: number;
    revenue: number;
    averageOrderValue: number;
  }>;
}

const CHART_SHADES = ['#241610', '#5A3D2E', '#B89152', '#8C6D46', '#DFC89F'];

export function AnalyticsPage({
  selectedBranchId,
  onNavigate,
}: {
  selectedBranchId: number;
  onNavigate?: (tab: string) => void;
}) {
  const [period, setPeriod] = useState<DatePreset>('30days');
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('daily');
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [blockedError, setBlockedError] = useState<string>('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setBlockedError('');
    authFetch(`/api/analytics?cafeId=${selectedBranchId}&period=${period}`)
      .then(async (r) => ({ ok: r.ok, json: await r.json() }))
      .then(({ ok, json }) => {
        if (!active) return;
        if (ok && !json.error) {
          setData(json);
        } else {
          setData(null);
          setBlockedError(json.error || 'Analytics unavailable on your current plan.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedBranchId, period]);

  if (loading && !data && !blockedError) {
    return <div className="h-96 rounded-2xl bg-cream border border-beige animate-pulse" />;
  }
  if (blockedError) {
    return (
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-8 max-w-2xl space-y-4">
        <div className="text-xs uppercase tracking-[0.2em] text-gold font-semibold">
          Plan Upgrade Required
        </div>
        <h2 className="font-serif text-2xl font-semibold text-espresso">
          Advanced Business Analytics
        </h2>
        <p className="text-sm text-roast">{blockedError}</p>
        {onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate('subscriptions')}
            className="rounded-xl bg-espresso text-ivory px-5 py-2.5 text-xs font-semibold hover:bg-chocolate transition"
          >
            View Plans &amp; Upgrade
          </button>
        )}
      </div>
    );
  }
  if (!data) return null;

  const c = data.cafe.currency;
  const activeSeries = data.revenueSeries[granularity] ?? [];

  return (
    <div className="space-y-6">
      {/* Header & Period Switcher */}
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="text-xs uppercase tracking-[0.2em] text-gold font-semibold">
            Analytics Center
          </div>
          <h1 className="font-serif text-2xl font-semibold text-espresso mt-1">
            {data.cafe.name} — Performance &amp; Demand
          </h1>
        </div>
        <div className="flex flex-wrap gap-1 bg-cream p-1 rounded-xl border border-beige">
          {(['today', '7days', '30days', 'month'] as DatePreset[]).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                period === p ? 'bg-espresso text-ivory' : 'text-roast hover:text-espresso'
              }`}
            >
              {p === 'today'
                ? 'Today'
                : p === '7days'
                  ? '7 Days'
                  : p === '30days'
                    ? '30 Days'
                    : 'This Month'}
            </button>
          ))}
        </div>
      </div>

      {/* Revenue Granularities */}
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
          <div>
            <h2 className="font-serif text-lg font-semibold text-espresso">
              Revenue Analytics ({granularity})
            </h2>
            <p className="text-xs text-roast">
              Switch between daily, weekly, monthly, and yearly real transaction aggregates
            </p>
          </div>
          <div className="flex gap-1 bg-cream p-1 rounded-xl border border-beige self-start">
            {(['daily', 'weekly', 'monthly', 'yearly'] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGranularity(g)}
                className={`px-3 py-1 rounded-lg text-xs font-semibold capitalize transition ${
                  granularity === g ? 'bg-espresso text-ivory' : 'text-roast'
                }`}
              >
                {g}
              </button>
            ))}
          </div>
        </div>
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={activeSeries}>
              <CartesianGrid stroke="#E5D9C8" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" tick={{ fill: '#5A3D2E', fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fill: '#5A3D2E', fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={(v) => `${c}${v}`} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#241610',
                  borderColor: '#B89152',
                  borderRadius: '12px',
                  color: '#FAF6F0',
                  fontSize: '12px',
                }}
                formatter={(val: number, name: string) => [
                  name === 'revenue' ? `${c}${Number(val).toFixed(0)}` : val,
                  name === 'revenue' ? 'Revenue' : 'Orders',
                ]}
              />
              <Bar dataKey="revenue" fill="#3A2419" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Peak Hours & Order Status */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-[#FFFDF9] border border-beige rounded-2xl p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-serif text-lg font-semibold text-espresso">
                Peak Ordering Hours
              </h2>
              <p className="text-xs text-roast">
                {data.orders.peakHour
                  ? `Highest volume at ${data.orders.peakHour.label} (${data.orders.peakHour.orders} orders)`
                  : 'Order density across operating hours'}
              </p>
            </div>
            <div className="text-right text-xs text-roast tabular-nums">
              Completion: <strong className="text-espresso">{data.orders.completionRate}%</strong>
            </div>
          </div>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.orders.hourlyDistribution}>
                <CartesianGrid stroke="#E5D9C8" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: '#5A3D2E', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fill: '#5A3D2E', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#241610',
                    borderColor: '#B89152',
                    borderRadius: '12px',
                    color: '#FAF6F0',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="orders" fill="#B89152" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 bg-[#FFFDF9] border border-beige rounded-2xl p-6">
          <h2 className="font-serif text-lg font-semibold text-espresso">Orders by Status</h2>
          <p className="text-xs text-roast mb-4">Distribution across {data.orders.total} orders</p>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data.orders.byStatus.filter((s) => s.count > 0)}
                  dataKey="count"
                  nameKey="status"
                  innerRadius={42}
                  outerRadius={70}
                  paddingAngle={2}
                >
                  {data.orders.byStatus
                    .filter((s) => s.count > 0)
                    .map((entry, idx) => (
                      <Cell key={entry.status} fill={CHART_SHADES[idx % CHART_SHADES.length]} />
                    ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="space-y-1.5 mt-2">
            {data.orders.byStatus.map((s) => (
              <div key={s.status} className="flex items-center justify-between text-xs">
                <span className="capitalize text-roast">{s.status}</span>
                <span className="font-semibold text-espresso tabular-nums">{s.count}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Menu Analytics: Best-Selling, Least-Selling, Categories */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6">
          <h2 className="font-serif text-lg font-semibold text-espresso mb-1">
            Best-Selling Items
          </h2>
          <p className="text-xs text-roast mb-4">Top dishes by quantity &amp; revenue</p>
          <div className="divide-y divide-beige">
            {data.menu.bestSellingItems.map((item) => (
              <div key={item.id} className="py-2.5 flex items-center justify-between text-sm">
                <div>
                  <div className="font-semibold text-espresso">{item.name}</div>
                  <div className="text-xs text-roast">{item.category}</div>
                </div>
                <div className="text-right tabular-nums">
                  <div className="font-semibold text-espresso">
                    {c}
                    {item.revenue.toFixed(0)}
                  </div>
                  <div className="text-xs text-roast">{item.quantity} sold</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6">
          <h2 className="font-serif text-lg font-semibold text-espresso mb-1">
            Least-Selling Items
          </h2>
          <p className="text-xs text-roast mb-4">Candidates for menu refresh or bundles</p>
          <div className="divide-y divide-beige">
            {data.menu.leastSellingItems.map((item) => (
              <div key={item.id} className="py-2.5 flex items-center justify-between text-sm">
                <div>
                  <div className="font-semibold text-espresso">{item.name}</div>
                  <div className="text-xs text-roast">{item.category}</div>
                </div>
                <div className="text-right tabular-nums">
                  <div className="font-semibold text-espresso">
                    {c}
                    {item.revenue.toFixed(0)}
                  </div>
                  <div className="text-xs text-roast">{item.quantity} sold</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6">
          <h2 className="font-serif text-lg font-semibold text-espresso mb-1">
            Category Performance
          </h2>
          <p className="text-xs text-roast mb-4">Revenue share across menu groups</p>
          <div className="space-y-3">
            {data.menu.categoryPerformance.map((cat) => {
              const maxRev = Math.max(
                1,
                ...data.menu.categoryPerformance.map((x) => x.revenue)
              );
              const pct = Math.round((cat.revenue / maxRev) * 100);
              return (
                <div key={cat.category}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="font-semibold text-espresso">{cat.category}</span>
                    <span className="text-roast tabular-nums">
                      {c}
                      {cat.revenue.toFixed(0)} · {cat.quantity} units
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-cream overflow-hidden">
                    <div
                      className="h-full rounded-full bg-espresso transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Customer Satisfaction & Repeat Metrics */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-[#FFFDF9] border border-beige rounded-2xl p-6">
          <h2 className="font-serif text-lg font-semibold text-espresso mb-1">
            Customer &amp; Retention Signals
          </h2>
          <p className="text-xs text-roast mb-5">
            Calculated strictly from recorded guest phone identifiers &amp; verified reviews
          </p>
          <div className="grid grid-cols-2 gap-4">
            <div className="rounded-xl bg-cream/70 border border-beige p-4">
              <div className="text-xs text-roast">Repeat Customers</div>
              <div className="font-serif text-2xl font-semibold text-espresso mt-1 tabular-nums">
                {data.customers.repeatRate}%
              </div>
              <div className="text-[11px] text-roast mt-1">
                {data.customers.repeatCustomers} of {data.customers.identifiableCustomers} phone-linked guests
              </div>
            </div>
            <div className="rounded-xl bg-cream/70 border border-beige p-4">
              <div className="text-xs text-roast">Overall Rating</div>
              <div className="font-serif text-2xl font-semibold text-espresso mt-1 tabular-nums">
                {data.customers.avgOverall || '—'} / 5
              </div>
              <div className="text-[11px] text-roast mt-1">
                Food {data.customers.avgFood} · Service {data.customers.avgService}
              </div>
            </div>
          </div>

          <div className="mt-5 space-y-2">
            {data.customers.ratingDistribution.map((r) => (
              <div key={r.label} className="flex items-center gap-3 text-xs">
                <span className="w-12 text-roast">{r.label}</span>
                <div className="flex-1 h-2 bg-cream rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gold rounded-full"
                    style={{
                      width: `${
                        data.customers.feedbackTotal > 0
                          ? (r.count / data.customers.feedbackTotal) * 100
                          : 0
                      }%`,
                    }}
                  />
                </div>
                <span className="w-6 text-right font-semibold text-espresso tabular-nums">
                  {r.count}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-7 bg-[#FFFDF9] border border-beige rounded-2xl p-6">
          <h2 className="font-serif text-lg font-semibold text-espresso mb-1">
            Branch Revenue Comparison
          </h2>
          <p className="text-xs text-roast mb-4">
            Cross-branch comparison across your organization ({data.range.label})
          </p>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.branchComparison} layout="vertical">
                <CartesianGrid stroke="#E5D9C8" strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" tick={{ fill: '#5A3D2E', fontSize: 11 }} tickFormatter={(v) => `${c}${v}`} />
                <YAxis type="category" dataKey="name" width={130} tick={{ fill: '#241610', fontSize: 12 }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#241610',
                    borderColor: '#B89152',
                    borderRadius: '12px',
                    color: '#FAF6F0',
                    fontSize: '12px',
                  }}
                  formatter={(v: number) => [`${c}${Number(v).toFixed(0)}`, 'Revenue']}
                />
                <Bar dataKey="revenue" fill="#5A3D2E" radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
