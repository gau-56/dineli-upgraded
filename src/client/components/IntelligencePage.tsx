import { useEffect, useState } from 'react';
import { RefreshCw, Sparkles, TrendingUp, Lightbulb, ArrowRight } from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';

interface IntelligenceReport {
  generatedAt: string;
  engineMode: 'gemini-grounded' | 'deterministic-rules';
  cafeName: string;
  currency: string;
  periodLabel: string;
  executiveSummary: string;
  dailyBriefing: string[];
  weeklyHighlights: Array<{ label: string; value: string; detail: string }>;
  insights: Array<{
    id: string;
    category: string;
    priority: 'high' | 'medium' | 'low';
    title: string;
    explanation: string;
    metricBadge: string;
    recommendation: string;
  }>;
}

export function IntelligencePage({
  selectedBranchId,
  onNavigate,
}: {
  selectedBranchId: number;
  onNavigate?: (tab: string) => void;
}) {
  const [period, setPeriod] = useState<'7days' | '30days'>('30days');
  const [report, setReport] = useState<IntelligenceReport | null>(null);
  const [blockedError, setBlockedError] = useState<string>('');
  const [loading, setLoading] = useState(true);

  async function loadIntelligence() {
    setLoading(true);
    setBlockedError('');
    try {
      const res = await authFetch(
        `/api/intelligence?cafeId=${selectedBranchId}&period=${period}`
      );
      const json = await res.json();
      if (res.ok) {
        setReport(json);
      } else {
        setReport(null);
        setBlockedError(json.error || 'Dineli Intelligence requires an upgraded plan.');
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadIntelligence();
  }, [selectedBranchId, period]);

  if (loading && !report && !blockedError) {
    return <div className="h-96 rounded-2xl bg-cream border border-beige animate-pulse" />;
  }
  if (blockedError) {
    return (
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-8 max-w-2xl space-y-4">
        <div className="text-xs uppercase tracking-[0.2em] text-gold font-semibold">
          Plan Upgrade Required
        </div>
        <h2 className="font-serif text-2xl font-semibold text-espresso">
          Dineli Intelligence AI Advisor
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
  if (!report) return null;

  const priorityTone = (p: string) => {
    if (p === 'high') return 'bg-espresso text-ivory';
    if (p === 'medium') return 'bg-gold/20 text-espresso';
    return 'bg-cream text-roast';
  };

  return (
    <div className="space-y-6">
      {/* Executive Header */}
      <div className="bg-espresso text-ivory rounded-2xl p-7 relative overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 text-xs uppercase tracking-[0.22em] text-gold-soft font-semibold">
              <Sparkles className="w-4 h-4" /> Dineli Intelligence · Business Advisor
            </div>
            <h1 className="font-serif text-2xl sm:text-3xl font-medium mt-2">
              {report.cafeName} Executive Diagnosis
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-cream/85">
              {report.executiveSummary}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex bg-chocolate rounded-xl p-1 border border-ivory/10">
              <button
                type="button"
                onClick={() => setPeriod('7days')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  period === '7days' ? 'bg-gold text-espresso' : 'text-cream/80'
                }`}
              >
                7 Days
              </button>
              <button
                type="button"
                onClick={() => setPeriod('30days')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  period === '30days' ? 'bg-gold text-espresso' : 'text-cream/80'
                }`}
              >
                30 Days
              </button>
            </div>
            <button
              type="button"
              onClick={loadIntelligence}
              disabled={loading}
              className="rounded-xl border border-ivory/20 bg-chocolate/80 px-3 py-2 text-xs font-semibold text-ivory hover:bg-chocolate transition flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-6 pt-5 border-t border-ivory/15">
          {report.weeklyHighlights.map((h) => (
            <div key={h.label} className="rounded-xl bg-chocolate/60 border border-ivory/10 p-3.5">
              <div className="text-[11px] uppercase tracking-wider text-cream/70">{h.label}</div>
              <div className="font-serif text-xl font-semibold text-gold-soft mt-1 tabular-nums">
                {h.value}
              </div>
              <div className="text-[11px] text-cream/70 mt-0.5">{h.detail}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Daily Briefing */}
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-serif text-lg font-semibold text-espresso flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-gold" /> Daily Operational Briefing
          </h2>
          <span className="text-[11px] text-roast">
            Grounded strictly in PostgreSQL records ·{' '}
            {report.engineMode === 'gemini-grounded' ? 'AI Narrative Synthesis' : 'Rule Engine'}
          </span>
        </div>
        <ul className="space-y-2.5">
          {report.dailyBriefing.map((line, i) => (
            <li key={i} className="flex items-start gap-2.5 text-sm text-chocolate">
              <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-gold shrink-0" />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Actionable Insights Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {report.insights.map((ins) => (
          <div
            key={ins.id}
            className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 flex flex-col justify-between gap-4"
          >
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <span
                  className={`rounded-md px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${priorityTone(ins.priority)}`}
                >
                  {ins.priority} priority · {ins.category}
                </span>
                <span className="text-xs font-semibold text-roast tabular-nums">
                  {ins.metricBadge}
                </span>
              </div>
              <h3 className="font-serif text-xl font-semibold text-espresso">{ins.title}</h3>
              <p className="text-sm text-roast mt-2 leading-relaxed">{ins.explanation}</p>
            </div>

            <div className="rounded-xl bg-cream/80 border border-beige p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-espresso mb-1">
                <Lightbulb className="w-3.5 h-3.5 text-gold" /> Recommended Action
              </div>
              <p className="text-xs text-chocolate leading-relaxed flex items-start gap-1.5">
                <ArrowRight className="w-3.5 h-3.5 text-gold mt-0.5 shrink-0" />
                <span>{ins.recommendation}</span>
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
