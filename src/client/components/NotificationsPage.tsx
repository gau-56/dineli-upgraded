import { useEffect, useState } from 'react';
import { Bell, CheckCheck, AlertTriangle, ShoppingBag, TrendingUp, CreditCard } from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';

interface NotificationRecord {
  id: number;
  type: string;
  severity: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export function NotificationsPage({ onUnreadChange }: { onUnreadChange: (count: number) => void }) {
  const [items, setItems] = useState<NotificationRecord[]>([]);
  const [loading, setLoading] = useState(true);

  async function loadNotifications() {
    setLoading(true);
    try {
      const res = await authFetch('/api/notifications');
      const json = await res.json();
      if (res.ok) {
        setItems(json.notifications ?? []);
        onUnreadChange(json.unreadCount ?? 0);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadNotifications();
  }, []);

  async function toggleRead(id: number) {
    const res = await authFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
    if (res.ok) await loadNotifications();
  }

  async function markAllRead() {
    const res = await authFetch('/api/notifications/read-all', { method: 'POST' });
    if (res.ok) await loadNotifications();
  }

  const iconFor = (type: string) => {
    if (type === 'feedback_alert') return AlertTriangle;
    if (type === 'new_order' || type === 'order_status') return ShoppingBag;
    if (type === 'performance') return TrendingUp;
    if (type === 'subscription') return CreditCard;
    return Bell;
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="text-xs uppercase tracking-[0.2em] text-gold font-semibold">
            Notifications Center
          </div>
          <h1 className="font-serif text-2xl font-semibold text-espresso mt-1">
            Alerts &amp; Operational Feed
          </h1>
          <p className="text-xs text-roast mt-1">
            New QR orders, ticket updates, negative review alerts, and subscription notices.
          </p>
        </div>

        <button
          type="button"
          onClick={markAllRead}
          className="inline-flex items-center gap-1.5 rounded-xl border border-beige bg-ivory px-4 py-2 text-xs font-semibold text-espresso hover:bg-cream self-start"
        >
          <CheckCheck className="w-4 h-4 text-gold" /> Mark All Read
        </button>
      </div>

      {loading ? (
        <div className="h-56 rounded-2xl bg-cream border border-beige animate-pulse" />
      ) : items.length === 0 ? (
        <div className="bg-[#FFFDF9] border border-dashed border-beige rounded-2xl p-12 text-center text-xs text-roast">
          No notifications yet.
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((n) => {
            const Icon = iconFor(n.type);
            return (
              <div
                key={n.id}
                className={`rounded-2xl border p-5 flex items-start justify-between gap-4 transition ${
                  n.isRead
                    ? 'bg-[#FFFDF9] border-beige opacity-75'
                    : 'bg-cream/65 border-gold/50'
                }`}
              >
                <div className="flex items-start gap-3.5">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      n.severity === 'urgent'
                        ? 'bg-red-900 text-ivory'
                        : 'bg-espresso text-gold-soft'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-espresso">{n.title}</h3>
                      {!n.isRead && (
                        <span className="rounded bg-gold/25 text-espresso px-1.5 py-0.5 text-[10px] font-semibold uppercase">
                          Unread
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-chocolate mt-1">{n.message}</p>
                    <div className="text-[11px] text-roast mt-1.5">
                      {new Date(n.createdAt).toLocaleString()}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => toggleRead(n.id)}
                  className="shrink-0 rounded-lg border border-beige bg-[#FFFDF9] px-3 py-1.5 text-xs font-semibold text-espresso hover:bg-ivory"
                >
                  {n.isRead ? 'Mark Unread' : 'Mark Read'}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
