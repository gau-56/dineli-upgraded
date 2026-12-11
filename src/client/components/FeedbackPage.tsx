import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, MessageSquare, Star } from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';

interface FeedbackRecord {
  id: number;
  tableNumber: number | null;
  customerName: string;
  overallRating: number;
  foodQuality: number;
  serviceQuality: number;
  comment: string;
  isResolved: boolean;
  createdAt: string;
}

export function FeedbackPage({
  selectedBranchId,
  canResolve,
}: {
  selectedBranchId: number;
  canResolve: boolean;
}) {
  const [summary, setSummary] = useState({
    total: 0,
    avgOverall: 0,
    avgFood: 0,
    avgService: 0,
    unresolvedAlerts: 0,
  });
  const [items, setItems] = useState<FeedbackRecord[]>([]);
  const [loading, setLoading] = useState(true);

  async function loadFeedback() {
    setLoading(true);
    try {
      const res = await authFetch(`/api/feedback?cafeId=${selectedBranchId}`);
      const json = await res.json();
      if (res.ok) {
        setSummary(json.summary);
        setItems(json.feedback ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadFeedback();
  }, [selectedBranchId]);

  async function toggleResolve(id: number) {
    const res = await authFetch(`/api/feedback/${id}/resolve`, { method: 'PATCH' });
    if (res.ok) await loadFeedback();
  }

  return (
    <div className="space-y-6">
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6">
        <div className="text-xs uppercase tracking-[0.2em] text-gold font-semibold">
          Guest Experience
        </div>
        <h1 className="font-serif text-2xl font-semibold text-espresso mt-1">
          Customer Feedback &amp; Service Alerts
        </h1>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-5">
          <div className="rounded-xl bg-cream/70 border border-beige p-4">
            <div className="text-xs text-roast">Overall Experience</div>
            <div className="font-serif text-2xl font-semibold text-espresso mt-1 tabular-nums">
              {summary.avgOverall || '—'} / 5
            </div>
            <div className="text-[11px] text-roast mt-0.5">{summary.total} reviews</div>
          </div>
          <div className="rounded-xl bg-cream/70 border border-beige p-4">
            <div className="text-xs text-roast">Food Quality</div>
            <div className="font-serif text-2xl font-semibold text-espresso mt-1 tabular-nums">
              {summary.avgFood || '—'} / 5
            </div>
          </div>
          <div className="rounded-xl bg-cream/70 border border-beige p-4">
            <div className="text-xs text-roast">Service Quality</div>
            <div className="font-serif text-2xl font-semibold text-espresso mt-1 tabular-nums">
              {summary.avgService || '—'} / 5
            </div>
          </div>
          <div className="rounded-xl bg-cream/70 border border-beige p-4">
            <div className="text-xs text-roast">Negative Review Alerts</div>
            <div className="font-serif text-2xl font-semibold text-red-900 mt-1 tabular-nums">
              {summary.unresolvedAlerts}
            </div>
            <div className="text-[11px] text-roast mt-0.5">Ratings ≤ 3 needing review</div>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="h-56 rounded-2xl bg-cream border border-beige animate-pulse" />
      ) : items.length === 0 ? (
        <div className="bg-[#FFFDF9] border border-dashed border-beige rounded-2xl p-12 text-center">
          <MessageSquare className="w-8 h-8 text-roast mx-auto mb-2" />
          <p className="text-sm font-semibold text-espresso">No guest reviews submitted yet</p>
          <p className="text-xs text-roast mt-1">
            Guests can rate food and service directly on the QR table menu after ordering.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((fb) => {
            const isAlert = fb.overallRating <= 3 && !fb.isResolved;
            return (
              <div
                key={fb.id}
                className={`bg-[#FFFDF9] border rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                  isAlert ? 'border-red-300 bg-red-50/40' : 'border-beige'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-semibold text-sm text-espresso">{fb.customerName}</span>
                    {fb.tableNumber && (
                      <span className="text-xs text-roast">Table {fb.tableNumber}</span>
                    )}
                    <div className="inline-flex items-center gap-0.5 text-gold">
                      {Array.from({ length: 5 }).map((_, i) => (
                        <Star
                          key={i}
                          className={`w-3.5 h-3.5 ${
                            i < fb.overallRating ? 'fill-gold text-gold' : 'text-beige'
                          }`}
                        />
                      ))}
                    </div>
                    {isAlert && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-red-900 text-ivory px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider">
                        <AlertTriangle className="w-3 h-3" /> Attention Needed
                      </span>
                    )}
                  </div>

                  <p className="text-sm text-chocolate">
                    {fb.comment || 'No written feedback left.'}
                  </p>

                  <div className="text-xs text-roast flex gap-4">
                    <span>Food: {fb.foodQuality}/5</span>
                    <span>Service: {fb.serviceQuality}/5</span>
                    <span>{new Date(fb.createdAt).toLocaleString()}</span>
                  </div>
                </div>

                {canResolve && (
                  <button
                    type="button"
                    onClick={() => toggleResolve(fb.id)}
                    className={`shrink-0 inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold border transition ${
                      fb.isResolved
                        ? 'border-beige bg-cream text-roast'
                        : 'border-espresso bg-espresso text-ivory hover:bg-chocolate'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {fb.isResolved ? 'Resolved' : 'Mark Resolved'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
