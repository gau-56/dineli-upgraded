import { useEffect, useState } from 'react';
import { CheckCircle2, ChefHat, Clock, ExternalLink, RefreshCw, Utensils } from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';
import type { StaffRole } from '../types.ts';

interface KitchenTicket {
  id: number;
  orderNumber: string;
  tableLabel: string;
  customerName: string;
  notes: string;
  total: number;
  status: 'new' | 'preparing' | 'ready' | 'served' | 'cancelled';
  createdAt: string;
  items: Array<{ id: number; itemName: string; quantity: number; itemNotes: string }>;
}

interface KitchenPageProps {
  selectedBranchId: number;
  cafeSlug: string;
  currency: string;
  role: StaffRole;
}

export function KitchenPage({
  selectedBranchId,
  cafeSlug,
  currency,
  role,
}: KitchenPageProps) {
  const [tickets, setTickets] = useState<KitchenTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  async function loadTickets() {
    try {
      const res = await authFetch(`/api/kitchen/orders?cafeId=${selectedBranchId}`);
      const json = await res.json();
      if (res.ok) setTickets(json.orders ?? []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setLoading(true);
    loadTickets();
    const timer = setInterval(loadTickets, 5000);
    return () => clearInterval(timer);
  }, [selectedBranchId]);

  async function updateStatus(orderId: number, status: string) {
    setUpdatingId(orderId);
    try {
      const res = await authFetch(`/api/kitchen/orders/${orderId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      if (res.ok) await loadTickets();
    } finally {
      setUpdatingId(null);
    }
  }

  const columns: Array<{
    key: 'new' | 'preparing' | 'ready';
    title: string;
    icon: typeof Clock;
    nextStatus: string;
    nextLabel: string;
  }> = [
    {
      key: 'new',
      title: 'Incoming Orders',
      icon: Clock,
      nextStatus: 'preparing',
      nextLabel: 'Accept & Prepare',
    },
    {
      key: 'preparing',
      title: 'In Preparation',
      icon: ChefHat,
      nextStatus: 'ready',
      nextLabel: 'Mark Ready',
    },
    {
      key: 'ready',
      title: 'Ready to Serve',
      icon: CheckCircle2,
      nextStatus: 'served',
      nextLabel: 'Mark Served',
    },
  ];

  const elapsedMinutes = (iso: string) =>
    Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));

  return (
    <div className="space-y-6">
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="text-xs uppercase tracking-[0.2em] text-gold font-semibold">
            Kitchen Display System
          </div>
          <h1 className="font-serif text-2xl font-semibold text-espresso mt-1">
            Live Order Queue
          </h1>
          <p className="text-xs text-roast mt-1">
            Auto-syncing every 5 seconds with QR table checkouts.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={loadTickets}
            className="inline-flex items-center gap-1.5 rounded-xl border border-beige bg-ivory px-3.5 py-2 text-xs font-semibold text-espresso hover:bg-cream"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Sync Now
          </button>
          <a
            href={`/cafe/${encodeURIComponent(cafeSlug)}/kitchen`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl bg-espresso text-ivory px-3.5 py-2 text-xs font-semibold hover:bg-chocolate"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Full-Screen KDS
          </a>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 animate-pulse">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-80 rounded-2xl bg-cream border border-beige" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          {columns.map((col) => {
            const colTickets = tickets.filter((t) => t.status === col.key);
            const Icon = col.icon;
            return (
              <div key={col.key} className="bg-cream/80 border border-beige rounded-2xl p-4">
                <div className="flex items-center justify-between pb-3 mb-3 border-b border-beige">
                  <div className="flex items-center gap-2 font-semibold text-sm text-espresso">
                    <Icon className="w-4 h-4 text-gold" />
                    {col.title}
                  </div>
                  <span className="rounded-md bg-[#FFFDF9] border border-beige px-2 py-0.5 text-xs font-semibold text-espresso tabular-nums">
                    {colTickets.length}
                  </span>
                </div>

                {colTickets.length === 0 ? (
                  <div className="py-12 text-center text-xs text-roast">
                    <Utensils className="w-6 h-6 mx-auto mb-2 text-roast/50" />
                    No tickets in {col.title.toLowerCase()}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {colTickets.map((ticket) => (
                      <div
                        key={ticket.id}
                        className="bg-[#FFFDF9] border border-beige rounded-xl p-4 space-y-3"
                      >
                        <div className="flex items-start justify-between">
                          <div>
                            <div className="font-semibold text-sm text-espresso">
                              {ticket.tableLabel} · {ticket.orderNumber}
                            </div>
                            <div className="text-xs text-roast">
                              {ticket.customerName} · {currency}
                              {ticket.total.toFixed(0)}
                            </div>
                          </div>
                          <span className="text-[11px] font-semibold text-roast tabular-nums">
                            {elapsedMinutes(ticket.createdAt)}m ago
                          </span>
                        </div>

                        <ul className="divide-y divide-beige/70 text-xs">
                          {ticket.items.map((it) => (
                            <li key={it.id} className="py-1.5 flex items-center gap-2">
                              <span className="rounded bg-cream border border-beige px-1.5 py-0.5 font-semibold text-espresso tabular-nums">
                                {it.quantity}×
                              </span>
                              <span className="font-medium text-espresso">{it.itemName}</span>
                            </li>
                          ))}
                        </ul>

                        {ticket.notes && (
                          <div className="rounded-lg bg-amber-950/5 border border-amber-800/15 px-2.5 py-2 text-xs text-chocolate">
                            Note: {ticket.notes}
                          </div>
                        )}

                        <div className="flex items-center gap-2 pt-1">
                          {(role !== 'waiter' || col.nextStatus === 'served') && (
                            <button
                              type="button"
                              disabled={updatingId === ticket.id}
                              onClick={() => updateStatus(ticket.id, col.nextStatus)}
                              className="flex-1 rounded-lg bg-espresso text-ivory py-2 text-xs font-semibold hover:bg-chocolate transition disabled:opacity-50"
                            >
                              {col.nextLabel}
                            </button>
                          )}
                          {role !== 'waiter' && (
                            <button
                              type="button"
                              disabled={updatingId === ticket.id}
                              onClick={() => updateStatus(ticket.id, 'cancelled')}
                              className="rounded-lg border border-beige px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-50 transition"
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
