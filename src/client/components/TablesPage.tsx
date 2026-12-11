import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  History,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';

interface CafeTableRecord {
  id: number;
  tableNumber: number;
  label: string;
  seats: number;
  qrToken: string;
  isActive: boolean;
  menuUrl: string;
  fullMenuUrl: string;
  qrImageUrl: string;
  orderCount: number;
  revenue: number;
  lastOrderAt: string | null;
}

interface BaseUrlInfo {
  baseUrl: string;
  source: string;
  isProductionReady: boolean;
}

interface TablesPageProps {
  selectedBranchId: number;
  currency: string;
  canEdit: boolean;
}

export function TablesPage({ selectedBranchId, currency, canEdit }: TablesPageProps) {
  const [tables, setTables] = useState<CafeTableRecord[]>([]);
  const [cafeName, setCafeName] = useState('');
  const [cafeSlug, setCafeSlug] = useState('');
  const [baseUrlInfo, setBaseUrlInfo] = useState<BaseUrlInfo | null>(null);
  const [loading, setLoading] = useState(true);

  const [newNumber, setNewNumber] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newSeats, setNewSeats] = useState('4');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [downloadingKey, setDownloadingKey] = useState('');
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const [regenOpen, setRegenOpen] = useState(false);
  const [rotateTokens, setRotateTokens] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  const [editingTable, setEditingTable] = useState<CafeTableRecord | null>(null);
  const [previewQrTable, setPreviewQrTable] = useState<CafeTableRecord | null>(null);
  const [historyTable, setHistoryTable] = useState<{
    table: CafeTableRecord;
    orders: Array<{
      id: number;
      orderNumber: string;
      customerName: string;
      status: string;
      total: number;
      createdAt: string;
      items: Array<{ itemName: string; quantity: number }>;
    }>;
  } | null>(null);

  async function loadTables() {
    setLoading(true);
    try {
      const res = await authFetch(`/api/tables?cafeId=${selectedBranchId}`);
      const json = await res.json();
      if (res.ok) {
        setTables(json.tables ?? []);
        setCafeName(json.cafe?.name ?? '');
        setCafeSlug(json.cafe?.slug ?? '');
        setBaseUrlInfo(json.baseUrlInfo ?? null);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadTables();
  }, [selectedBranchId]);

  async function downloadAuthBinary(url: string, filename: string, key: string) {
    setDownloadingKey(key);
    setError('');
    try {
      const res = await authFetch(url);
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || 'Download failed.');
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download asset.');
    } finally {
      setDownloadingKey('');
    }
  }

  async function handleAddTable(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const res = await authFetch('/api/tables', {
      method: 'POST',
      body: JSON.stringify({
        cafeId: selectedBranchId,
        tableNumber: Number(newNumber),
        label: newLabel,
        seats: Number(newSeats) || 4,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || 'Unable to add table');
      return;
    }
    setNewNumber('');
    setNewLabel('');
    await loadTables();
  }

  async function handleUpdateTable(e: React.FormEvent) {
    e.preventDefault();
    if (!editingTable) return;
    const res = await authFetch(`/api/tables/${editingTable.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        tableNumber: editingTable.tableNumber,
        label: editingTable.label,
        seats: editingTable.seats,
      }),
    });
    if (res.ok) {
      setEditingTable(null);
      await loadTables();
    }
  }

  async function handleToggle(t: CafeTableRecord) {
    const res = await authFetch(`/api/tables/${t.id}/toggle`, { method: 'PATCH' });
    if (res.ok) await loadTables();
  }

  async function handleDelete(t: CafeTableRecord) {
    const res = await authFetch(`/api/tables/${t.id}`, { method: 'DELETE' });
    if (res.ok) await loadTables();
  }

  async function handleRegenerateQrs() {
    setRegenerating(true);
    setError('');
    try {
      const res = await authFetch('/api/tables/regenerate-qrs', {
        method: 'POST',
        body: JSON.stringify({ cafeId: selectedBranchId, rotateTokens }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to regenerate QRs');
      setRegenOpen(false);
      setNotice(
        `QR codes updated for domain ${json.baseUrlInfo?.baseUrl}. ${
          rotateTokens ? 'All table tokens rotated.' : 'Existing table tokens preserved.'
        }`
      );
      await loadTables();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to regenerate QR codes.');
    } finally {
      setRegenerating(false);
    }
  }

  async function openHistory(t: CafeTableRecord) {
    const res = await authFetch(`/api/tables/${t.id}/orders`);
    const json = await res.json();
    if (res.ok) {
      setHistoryTable({ table: t, orders: json.orders ?? [] });
    }
  }

  return (
    <div className="space-y-6">
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="text-xs uppercase tracking-[0.2em] text-gold font-semibold">
              QR Table Studio
            </div>
            <h1 className="font-serif text-2xl font-semibold text-espresso mt-1">
              {cafeName || 'Branch'} — Tables &amp; Printable QR Stands
            </h1>
            <p className="text-xs text-roast mt-1">
              Active public QR domain:{' '}
              <code className="font-mono text-espresso font-semibold">
                {baseUrlInfo?.baseUrl || 'auto'}
              </code>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={downloadingKey === 'zip' || tables.length === 0}
              onClick={() =>
                downloadAuthBinary(
                  `/api/tables/qr-bundle.zip?cafeId=${selectedBranchId}`,
                  `${cafeSlug || 'dineli'}-qr-codes.zip`,
                  'zip'
                )
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-beige bg-ivory px-3 py-2 text-xs font-semibold text-espresso hover:bg-cream disabled:opacity-50"
            >
              <Archive className="w-3.5 h-3.5" />
              {downloadingKey === 'zip' ? 'Packing ZIP...' : 'All QRs (ZIP)'}
            </button>
            <button
              type="button"
              disabled={downloadingKey === 'stands' || tables.length === 0}
              onClick={() =>
                downloadAuthBinary(
                  `/api/tables/stands-bundle.pdf?cafeId=${selectedBranchId}`,
                  `${cafeSlug || 'dineli'}-table-stands.pdf`,
                  'stands'
                )
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-beige bg-ivory px-3 py-2 text-xs font-semibold text-espresso hover:bg-cream disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              {downloadingKey === 'stands' ? 'Rendering PDF...' : 'All Stands (PDF)'}
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={() => setRegenOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-beige bg-cream px-3 py-2 text-xs font-semibold text-espresso hover:bg-beige/60"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Regenerate QRs
              </button>
            )}
          </div>
        </div>

        {canEdit && (
          <form
            onSubmit={handleAddTable}
            className="flex flex-wrap items-center gap-2 pt-4 border-t border-beige"
          >
            <input
              type="number"
              min="1"
              required
              value={newNumber}
              onChange={(e) => setNewNumber(e.target.value)}
              placeholder="Table #"
              className="w-24 rounded-xl border border-beige bg-ivory px-3 py-2 text-xs outline-none focus:border-gold"
            />
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Zone label (e.g. Patio)"
              className="w-44 rounded-xl border border-beige bg-ivory px-3 py-2 text-xs outline-none focus:border-gold"
            />
            <input
              type="number"
              min="1"
              max="24"
              value={newSeats}
              onChange={(e) => setNewSeats(e.target.value)}
              placeholder="Seats"
              className="w-20 rounded-xl border border-beige bg-ivory px-3 py-2 text-xs outline-none focus:border-gold"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-xl bg-espresso text-ivory px-4 py-2 text-xs font-semibold hover:bg-chocolate transition"
            >
              <Plus className="w-4 h-4" /> Add Table
            </button>
          </form>
        )}
      </div>

      {baseUrlInfo && !baseUrlInfo.isProductionReady && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-800 shrink-0 mt-0.5" />
          <div>
            <strong>Preview / Localhost Domain Detected ({baseUrlInfo.baseUrl}):</strong>{' '}
            QR codes currently target your local/preview host. For smartphone scanning in a real
            café after deployment, set <code className="font-mono">BASE_URL</code> or configure your
            production HTTPS domain in Founder Settings, then click <strong>Regenerate QRs</strong>.
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-gold/40 bg-cream px-4 py-3 text-xs text-espresso">
          {notice}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 animate-pulse">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-56 rounded-2xl bg-cream border border-beige" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {tables.map((t) => (
            <div
              key={t.id}
              className={`bg-[#FFFDF9] border border-beige rounded-2xl p-5 flex flex-col justify-between gap-4 ${
                !t.isActive ? 'opacity-65' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-[11px] uppercase tracking-widest text-gold font-semibold">
                    Table {t.tableNumber} · {t.seats} Seats
                  </div>
                  <h3 className="font-serif text-xl font-semibold text-espresso mt-0.5">
                    {t.label || `Table ${t.tableNumber}`}
                  </h3>
                  <div className="text-xs text-roast mt-2 tabular-nums">
                    {t.orderCount} orders · {currency}
                    {t.revenue.toFixed(0)} generated
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setPreviewQrTable(t)}
                  className="w-20 h-20 rounded-xl border border-beige bg-ivory p-1.5 shrink-0 hover:border-gold transition"
                  title="Preview QR Code"
                >
                  <img
                    src={`${t.qrImageUrl}?size=360`}
                    alt={`QR Table ${t.tableNumber}`}
                    className="w-full h-full object-contain"
                  />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-beige">
                <a
                  href={`${t.qrImageUrl}?download=1&size=1024`}
                  download
                  className="inline-flex items-center gap-1 rounded-lg border border-beige bg-ivory px-2.5 py-1.5 text-xs font-semibold text-espresso hover:bg-cream"
                >
                  <Download className="w-3.5 h-3.5" /> PNG
                </a>
                <button
                  type="button"
                  disabled={downloadingKey === `stand-${t.id}`}
                  onClick={() =>
                    downloadAuthBinary(
                      `/api/tables/${t.id}/stand.pdf`,
                      `${cafeSlug || 'dineli'}-table-${t.tableNumber}-stand.pdf`,
                      `stand-${t.id}`
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-beige bg-ivory px-2.5 py-1.5 text-xs font-semibold text-espresso hover:bg-cream"
                >
                  <FileText className="w-3.5 h-3.5" /> Stand PDF
                </button>
                <a
                  href={t.menuUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-beige bg-ivory px-2.5 py-1.5 text-xs font-semibold text-espresso hover:bg-cream"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Menu
                </a>
                <button
                  type="button"
                  onClick={() => openHistory(t)}
                  className="inline-flex items-center gap-1 rounded-lg border border-beige bg-ivory px-2.5 py-1.5 text-xs font-semibold text-espresso hover:bg-cream"
                >
                  <History className="w-3.5 h-3.5" /> Orders
                </button>
              </div>

              {canEdit && (
                <div className="flex items-center justify-between pt-2 border-t border-beige/60 text-xs">
                  <button
                    type="button"
                    onClick={() => handleToggle(t)}
                    className={`rounded-md px-2.5 py-1 font-semibold ${
                      t.isActive
                        ? 'bg-emerald-950/10 text-emerald-900'
                        : 'bg-stone-200 text-stone-700'
                    }`}
                  >
                    {t.isActive ? 'Active' : 'Inactive'}
                  </button>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingTable(t)}
                      className="p-1.5 rounded-lg border border-beige hover:bg-cream"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(t)}
                      className="p-1.5 rounded-lg border border-beige text-red-800 hover:bg-red-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* QR Preview Modal */}
      {previewQrTable && (
        <div className="fixed inset-0 z-50 bg-espresso/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FFFDF9] border border-beige rounded-2xl max-w-sm w-full p-6 text-center">
            <div className="flex justify-between items-center mb-4">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-gold">
                <QrCode className="w-4 h-4" /> Table {previewQrTable.tableNumber}
              </div>
              <button
                type="button"
                onClick={() => setPreviewQrTable(null)}
                className="p-1 rounded-lg hover:bg-cream"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-ivory border border-beige rounded-2xl p-6 inline-block">
              <img
                src={`${previewQrTable.qrImageUrl}?size=720`}
                alt={`Table ${previewQrTable.tableNumber} QR`}
                className="w-56 h-56 mx-auto"
              />
            </div>
            <h3 className="font-serif text-xl font-semibold text-espresso mt-4">
              {previewQrTable.label || `Table ${previewQrTable.tableNumber}`}
            </h3>
            <p className="text-[11px] text-roast mt-1 break-all font-mono">
              {previewQrTable.fullMenuUrl || previewQrTable.menuUrl}
            </p>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(previewQrTable.fullMenuUrl || previewQrTable.menuUrl);
                setCopiedId(previewQrTable.id);
                setTimeout(() => setCopiedId(null), 1800);
              }}
              className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-chocolate underline"
            >
              <Copy className="w-3 h-3" />
              {copiedId === previewQrTable.id ? 'URL Copied' : 'Copy Full Table URL'}
            </button>
            <div className="grid grid-cols-2 gap-2 mt-5">
              <a
                href={`${previewQrTable.qrImageUrl}?download=1&size=1024`}
                download
                className="rounded-xl bg-espresso text-ivory py-2.5 text-xs font-semibold"
              >
                Download 1024px PNG
              </a>
              <button
                type="button"
                onClick={() =>
                  downloadAuthBinary(
                    `/api/tables/${previewQrTable.id}/stand.pdf`,
                    `${cafeSlug || 'dineli'}-table-${previewQrTable.tableNumber}-stand.pdf`,
                    `stand-${previewQrTable.id}`
                  )
                }
                className="rounded-xl border border-beige bg-ivory text-espresso py-2.5 text-xs font-semibold"
              >
                Print Stand PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Regenerate QR Domain Modal */}
      {regenOpen && (
        <div className="fixed inset-0 z-50 bg-espresso/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FFFDF9] border border-beige rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-serif text-xl font-semibold text-espresso">
              Regenerate Production QR Codes
            </h3>
            <p className="text-xs text-roast leading-relaxed">
              Re-stamps all QR downloads &amp; table stands to target{' '}
              <code className="font-mono font-semibold text-espresso">
                {baseUrlInfo?.baseUrl || 'current domain'}
              </code>
              .
            </p>
            <label className="flex items-start gap-2.5 rounded-xl border border-beige bg-cream/60 p-3 text-xs text-chocolate cursor-pointer">
              <input
                type="checkbox"
                checked={rotateTokens}
                onChange={(e) => setRotateTokens(e.target.checked)}
                className="mt-0.5 accent-espresso"
              />
              <span>
                Also rotate secret table QR tokens (invalidates previously printed table QR cards).
              </span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRegenOpen(false)}
                className="rounded-xl border border-beige px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={regenerating}
                onClick={handleRegenerateQrs}
                className="rounded-xl bg-espresso text-ivory px-4 py-2 text-xs font-semibold disabled:opacity-60"
              >
                {regenerating ? 'Updating...' : 'Regenerate QRs'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Table Modal */}
      {editingTable && (
        <div className="fixed inset-0 z-50 bg-espresso/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleUpdateTable}
            className="bg-[#FFFDF9] border border-beige rounded-2xl max-w-sm w-full p-6 space-y-4"
          >
            <h3 className="font-serif text-xl font-semibold text-espresso">
              Edit Table {editingTable.tableNumber}
            </h3>
            <div>
              <label className="block text-xs font-semibold text-chocolate mb-1">Table Number</label>
              <input
                type="number"
                min="1"
                required
                value={editingTable.tableNumber}
                onChange={(e) =>
                  setEditingTable({ ...editingTable, tableNumber: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-chocolate mb-1">Zone Label</label>
              <input
                type="text"
                value={editingTable.label}
                onChange={(e) => setEditingTable({ ...editingTable, label: e.target.value })}
                className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-chocolate mb-1">Seats</label>
              <input
                type="number"
                min="1"
                max="24"
                value={editingTable.seats}
                onChange={(e) => setEditingTable({ ...editingTable, seats: Number(e.target.value) })}
                className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingTable(null)}
                className="rounded-xl border border-beige px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-espresso text-ivory px-4 py-2 text-xs font-semibold"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Table Order History Drawer */}
      {historyTable && (
        <div className="fixed inset-0 z-50 bg-espresso/60 backdrop-blur-xs flex justify-end">
          <div className="bg-[#FFFDF9] border-l border-beige w-full max-w-md h-full overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-beige">
              <div>
                <div className="text-xs uppercase tracking-widest text-gold font-semibold">
                  Table Activity
                </div>
                <h3 className="font-serif text-xl font-semibold text-espresso">
                  Table {historyTable.table.tableNumber} Orders
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setHistoryTable(null)}
                className="p-1.5 rounded-lg hover:bg-cream"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {historyTable.orders.length === 0 ? (
              <p className="text-xs text-roast py-12 text-center">
                No orders recorded for this table yet.
              </p>
            ) : (
              <div className="divide-y divide-beige mt-2">
                {historyTable.orders.map((ord) => (
                  <div key={ord.id} className="py-4">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm text-espresso">{ord.orderNumber}</span>
                      <span className="text-sm font-semibold text-espresso tabular-nums">
                        {currency}
                        {ord.total.toFixed(0)}
                      </span>
                    </div>
                    <div className="text-xs text-roast mt-0.5">
                      {ord.customerName || 'Guest'} · {ord.status.toUpperCase()} ·{' '}
                      {new Date(ord.createdAt).toLocaleString()}
                    </div>
                    <div className="mt-2 text-xs text-chocolate space-y-0.5">
                      {ord.items.map((it, idx) => (
                        <div key={idx}>
                          {it.quantity}× {it.itemName}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
