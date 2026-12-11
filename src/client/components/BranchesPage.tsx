import { useEffect, useState } from 'react';
import { Building2, MapPin, Plus, ArrowUpRight, X } from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';

interface BranchMetric {
  id: number;
  name: string;
  slug: string;
  branchCode: string;
  city: string | null;
  address: string | null;
  currency: string;
  isActive: boolean;
  tableCount: number;
  menuCount: number;
  orderCount: number;
  completedOrders: number;
  revenue: number;
  avgOrderValue: number;
  avgRating: number;
}

export function BranchesPage({
  isOwner,
  selectedBranchId,
  onSelectBranch,
  onBranchesChanged,
}: {
  isOwner: boolean;
  selectedBranchId: number;
  onSelectBranch: (id: number) => void;
  onBranchesChanged: () => Promise<void>;
}) {
  const [branches, setBranches] = useState<BranchMetric[]>([]);
  const [totals, setTotals] = useState({
    branches: 0,
    activeBranches: 0,
    revenue: 0,
    orders: 0,
  });
  const [periodLabel, setPeriodLabel] = useState('Last 30 Days');
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [error, setError] = useState('');

  const [name, setName] = useState('');
  const [branchCode, setBranchCode] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [copyPrimaryMenu, setCopyPrimaryMenu] = useState(true);

  async function loadBranches() {
    setLoading(true);
    try {
      const res = await authFetch('/api/branches?period=30days');
      const json = await res.json();
      if (res.ok) {
        setBranches(json.branches ?? []);
        setTotals(json.totals);
        setPeriodLabel(json.periodLabel);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadBranches();
  }, []);

  async function handleCreateBranch(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const res = await authFetch('/api/branches', {
      method: 'POST',
      body: JSON.stringify({ name, branchCode, city, address, copyPrimaryMenu }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || 'Failed to add branch');
      return;
    }
    setModalOpen(false);
    setName('');
    setBranchCode('');
    setCity('');
    setAddress('');
    await onBranchesChanged();
    await loadBranches();
  }

  async function handleToggle(id: number) {
    setError('');
    const res = await authFetch(`/api/branches/${id}/toggle`, { method: 'PATCH' });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || 'Unable to update branch');
      return;
    }
    await onBranchesChanged();
    await loadBranches();
  }

  const c = branches[0]?.currency ?? '₹';

  return (
    <div className="space-y-6">
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="text-xs uppercase tracking-[0.2em] text-gold font-semibold">
            Multi-Branch Hub
          </div>
          <h1 className="font-serif text-2xl font-semibold text-espresso mt-1">
            Centralized Brand Overview ({periodLabel})
          </h1>
          <p className="text-xs text-roast mt-1">
            Compare revenue, order volume, and menu coverage across every branch.
          </p>
        </div>

        {isOwner && (
          <button
            type="button"
            onClick={() => {
              setError('');
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-espresso text-ivory px-4 py-2.5 text-xs font-semibold hover:bg-chocolate transition self-start"
          >
            <Plus className="w-4 h-4" /> Add Branch
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900">
          {error}
        </div>
      )}

      {/* Centralized Org KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-cream/70 border border-beige rounded-2xl p-4">
          <div className="text-xs text-roast">Total Branches</div>
          <div className="font-serif text-2xl font-semibold text-espresso mt-1 tabular-nums">
            {totals.branches}
          </div>
        </div>
        <div className="bg-cream/70 border border-beige rounded-2xl p-4">
          <div className="text-xs text-roast">Active Outlets</div>
          <div className="font-serif text-2xl font-semibold text-espresso mt-1 tabular-nums">
            {totals.activeBranches}
          </div>
        </div>
        <div className="bg-cream/70 border border-beige rounded-2xl p-4">
          <div className="text-xs text-roast">Combined Revenue</div>
          <div className="font-serif text-2xl font-semibold text-espresso mt-1 tabular-nums">
            {c}
            {totals.revenue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </div>
        </div>
        <div className="bg-cream/70 border border-beige rounded-2xl p-4">
          <div className="text-xs text-roast">Combined Orders</div>
          <div className="font-serif text-2xl font-semibold text-espresso mt-1 tabular-nums">
            {totals.orders}
          </div>
        </div>
      </div>

      {/* Branch Cards */}
      {loading ? (
        <div className="h-64 rounded-2xl bg-cream border border-beige animate-pulse" />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {branches.map((b) => (
            <div
              key={b.id}
              className={`bg-[#FFFDF9] border rounded-2xl p-6 space-y-4 ${
                b.id === selectedBranchId ? 'border-espresso' : 'border-beige'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-xs text-gold font-semibold uppercase tracking-widest">
                    <Building2 className="w-3.5 h-3.5" /> {b.branchCode}
                    {b.id === selectedBranchId && (
                      <span className="rounded bg-espresso text-ivory px-1.5 py-0.5 text-[10px]">
                        Focused
                      </span>
                    )}
                  </div>
                  <h3 className="font-serif text-xl font-semibold text-espresso mt-1">{b.name}</h3>
                  <div className="flex items-center gap-1 text-xs text-roast mt-0.5">
                    <MapPin className="w-3.5 h-3.5" /> {b.address || b.city || 'Primary location'}
                  </div>
                </div>

                {isOwner && (
                  <button
                    type="button"
                    onClick={() => handleToggle(b.id)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                      b.isActive
                        ? 'bg-emerald-950/10 text-emerald-900'
                        : 'bg-stone-200 text-stone-700'
                    }`}
                  >
                    {b.isActive ? 'Active' : 'Paused'}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-3 gap-3 border-y border-beige py-3 text-xs tabular-nums">
                <div>
                  <div className="text-roast">Revenue</div>
                  <div className="font-semibold text-base text-espresso mt-0.5">
                    {b.currency}
                    {b.revenue.toFixed(0)}
                  </div>
                </div>
                <div>
                  <div className="text-roast">Orders</div>
                  <div className="font-semibold text-base text-espresso mt-0.5">{b.orderCount}</div>
                </div>
                <div>
                  <div className="text-roast">Avg Ticket</div>
                  <div className="font-semibold text-base text-espresso mt-0.5">
                    {b.currency}
                    {b.avgOrderValue.toFixed(0)}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="text-roast">
                  {b.menuCount} dishes · {b.tableCount} QR tables ·{' '}
                  {b.avgRating ? `${b.avgRating} ★` : 'No reviews'}
                </span>
                <button
                  type="button"
                  onClick={() => onSelectBranch(b.id)}
                  className="inline-flex items-center gap-1 font-semibold text-espresso hover:text-gold"
                >
                  Inspect Branch <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add Branch Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-espresso/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateBranch}
            className="bg-[#FFFDF9] border border-beige rounded-2xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex justify-between items-center pb-2 border-b border-beige">
              <h3 className="font-serif text-xl font-semibold text-espresso">
                Add New Café Branch
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg hover:bg-cream"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-chocolate mb-1">
                Branch Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Southway Jayanagar"
                className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-chocolate mb-1">
                  Branch Code
                </label>
                <input
                  type="text"
                  value={branchCode}
                  onChange={(e) => setBranchCode(e.target.value)}
                  placeholder="JYN-03"
                  className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-chocolate mb-1">City</label>
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Bengaluru"
                  className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-chocolate mb-1">Address</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="11th Main, 4th Block"
                className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-sm"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-espresso cursor-pointer">
              <input
                type="checkbox"
                checked={copyPrimaryMenu}
                onChange={(e) => setCopyPrimaryMenu(e.target.checked)}
                className="accent-espresso"
              />
              Copy menu categories &amp; items from primary branch
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-xl border border-beige px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-espresso text-ivory px-4 py-2 text-xs font-semibold"
              >
                Create Branch
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
