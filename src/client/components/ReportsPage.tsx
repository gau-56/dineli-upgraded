import { useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';

const REPORT_TYPES = [
  {
    key: 'revenue',
    title: 'Revenue Summary',
    description: 'Daily revenue, order volume, and period totals calculated from PostgreSQL.',
  },
  {
    key: 'orders',
    title: 'Orders Ledger',
    description: 'Complete itemized order log with customer info, statuses, and ticket totals.',
  },
  {
    key: 'menu',
    title: 'Menu Performance',
    description: 'Units sold, revenue contribution, dietary tags, and availability per item.',
  },
  {
    key: 'feedback',
    title: 'Customer Feedback',
    description: 'Overall, food, and service ratings with guest comments and resolution status.',
  },
] as const;

export function ReportsPage({ selectedBranchId }: { selectedBranchId: number }) {
  const [period, setPeriod] = useState<'today' | '7days' | '30days' | 'month'>('30days');
  const [downloading, setDownloading] = useState<string>('');
  const [error, setError] = useState('');

  async function downloadReport(type: string, format: 'csv' | 'pdf') {
    const key = `${type}.${format}`;
    setDownloading(key);
    setError('');
    try {
      const res = await authFetch(
        `/api/exports/${key}?cafeId=${selectedBranchId}&period=${period}`
      );
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || 'Failed to generate export');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dineli-${type}-${period}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download report.');
    } finally {
      setDownloading('');
    }
  }

  return (
    <div className="space-y-6">
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="text-xs uppercase tracking-[0.2em] text-gold font-semibold">
            Reports &amp; Exports
          </div>
          <h1 className="font-serif text-2xl font-semibold text-espresso mt-1">
            Downloadable CSV &amp; PDF Reports
          </h1>
          <p className="text-xs text-roast mt-1">
            Generate audit-ready spreadsheets and espresso-styled PDF executive reports.
          </p>
        </div>

        <div className="flex bg-cream rounded-xl p-1 border border-beige self-start">
          {(['today', '7days', '30days', 'month'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                period === p ? 'bg-espresso text-ivory' : 'text-roast'
              }`}
            >
              {p === 'today'
                ? 'Today'
                : p === '7days'
                  ? 'Weekly (7d)'
                  : p === '30days'
                    ? 'Monthly (30d)'
                    : 'This Month'}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {REPORT_TYPES.map((rep) => (
          <div
            key={rep.key}
            className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 flex flex-col justify-between gap-5"
          >
            <div>
              <h2 className="font-serif text-xl font-semibold text-espresso">{rep.title}</h2>
              <p className="text-xs text-roast mt-1.5 leading-relaxed">{rep.description}</p>
            </div>

            <div className="flex items-center gap-3 pt-3 border-t border-beige">
              <button
                type="button"
                disabled={downloading === `${rep.key}.csv`}
                onClick={() => downloadReport(rep.key, 'csv')}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-beige bg-ivory py-2.5 text-xs font-semibold text-espresso hover:bg-cream transition disabled:opacity-60"
              >
                <FileSpreadsheet className="w-4 h-4 text-gold" />
                {downloading === `${rep.key}.csv` ? 'Generating...' : 'Export CSV'}
              </button>

              <button
                type="button"
                disabled={downloading === `${rep.key}.pdf`}
                onClick={() => downloadReport(rep.key, 'pdf')}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-espresso text-ivory py-2.5 text-xs font-semibold hover:bg-chocolate transition disabled:opacity-60"
              >
                <FileText className="w-4 h-4 text-gold-soft" />
                {downloading === `${rep.key}.pdf` ? 'Generating...' : 'Export PDF'}
                <Download className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
