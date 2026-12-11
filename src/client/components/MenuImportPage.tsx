import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  History,
  Image as ImageIcon,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';

interface MenuImportJob {
  id: number;
  cafeId: number;
  fileName: string;
  fileType: string;
  fileSizeBytes: number;
  status: string;
  progressPercent: number;
  totalItems: number;
  validItems: number;
  reviewItems: number;
  duplicateItems: number;
  failedItems: number;
  publishedItems: number;
  skippedItems: number;
  errorMessage: string | null;
  createdAt: string;
  publishedAt: string | null;
}

interface StagedImportItem {
  id: number;
  importId: number;
  rowIndex: number;
  name: string;
  description: string;
  category: string;
  subcategory: string;
  price: number | null;
  dietaryType: 'veg' | 'non_veg' | 'vegan';
  portionSize: string;
  variants: Array<{ name: string; price?: number }>;
  addons: Array<{ name: string; price?: number }>;
  allergens: string;
  isAvailable: boolean | null;
  validationStatus: 'valid' | 'review' | 'failed';
  validationMessage: string | null;
  duplicateStatus:
    | 'none'
    | 'exact'
    | 'price_diff'
    | 'portion_diff'
    | 'variant_diff'
    | 'similar_name';
  matchedMenuItemId: number | null;
  matchedItemName: string | null;
  matchedItemPrice: number | null;
  resolution: 'publish_new' | 'update_existing' | 'keep_separate' | 'skip';
  isSelected: boolean;
}

interface MenuImportPageProps {
  selectedBranchId: number;
  currency: string;
  canEdit: boolean;
  onPublished?: () => void;
  onNavigate?: (tab: string) => void;
}

const SAMPLE_BULK_TEXT = `Signature Cappuccino | Coffee | 180 | veg | Double espresso with steamed milk | Regular
Iced Pour Over | Coffee | 210 | vegan | Single-origin cold filter brew | 300ml
Truffle Mushroom Croissant | Bakery | 265 | veg | Flaky butter croissant with wild mushrooms
Smoked Chicken Focaccia | Kitchen | 320 | non_veg | Herb focaccia with roasted chicken & pesto`;

export function MenuImportPage({
  selectedBranchId,
  currency,
  canEdit,
  onPublished,
  onNavigate,
}: MenuImportPageProps) {
  const [history, setHistory] = useState<MenuImportJob[]>([]);
  const [maxMb, setMaxMb] = useState(15);
  const [activeJob, setActiveJob] = useState<MenuImportJob | null>(null);
  const [stagedItems, setStagedItems] = useState<StagedImportItem[]>([]);

  const [entryTab, setEntryTab] = useState<'file' | 'manual'>('file');
  const [manualText, setManualText] = useState('');
  const [batchName, setBatchName] = useState('Bulk Menu Entry');
  const [uploading, setUploading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [savingEdits, setSavingEdits] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [upgradeRequired, setUpgradeRequired] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [bulkCategory, setBulkCategory] = useState('');

  async function loadHistory() {
    const res = await authFetch(`/api/menu-imports?cafeId=${selectedBranchId}`);
    const json = await res.json();
    if (res.ok) {
      setHistory(json.imports ?? []);
      if (json.maxFileSizeMb) setMaxMb(json.maxFileSizeMb);
      if (!activeJob && Array.isArray(json.imports) && json.imports.length > 0) {
        await loadJobDetail(json.imports[0].id);
      }
    }
  }

  async function loadJobDetail(importId: number) {
    const res = await authFetch(`/api/menu-imports/${importId}`);
    const json = await res.json();
    if (res.ok) {
      setActiveJob(json.import);
      setStagedItems(json.items ?? []);
    }
  }

  useEffect(() => {
    setActiveJob(null);
    setStagedItems([]);
    loadHistory();
  }, [selectedBranchId]);

  useEffect(() => {
    if (!activeJob || (activeJob.status !== 'queued' && activeJob.status !== 'processing')) {
      return;
    }
    const timer = setInterval(() => {
      loadJobDetail(activeJob.id);
    }, 1500);
    return () => clearInterval(timer);
  }, [activeJob?.id, activeJob?.status]);

  async function handleFileUpload(file: File | undefined) {
    if (!file) return;
    setError('');
    setNotice('');
    setUpgradeRequired(false);
    setUploading(true);
    try {
      const form = new FormData();
      form.append('cafeId', String(selectedBranchId));
      form.append('file', file);
      const res = await authFetch('/api/menu-imports/upload', {
        method: 'POST',
        body: form,
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.upgradeRequired) setUpgradeRequired(true);
        throw new Error(json.error || 'Menu upload failed.');
      }
      await loadJobDetail(json.import.id);
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload file.');
    } finally {
      setUploading(false);
    }
  }

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!manualText.trim()) return;
    setError('');
    setNotice('');
    setUploading(true);
    try {
      const res = await authFetch('/api/menu-imports/manual', {
        method: 'POST',
        body: JSON.stringify({
          cafeId: selectedBranchId,
          batchName,
          rawText: manualText,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to parse manual entry.');
      setManualText('');
      await loadJobDetail(json.import.id);
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Manual entry failed.');
    } finally {
      setUploading(false);
    }
  }

  async function handleRetry() {
    if (!activeJob) return;
    setError('');
    const res = await authFetch(`/api/menu-imports/${activeJob.id}/retry`, { method: 'POST' });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || 'Retry failed.');
      return;
    }
    await loadJobDetail(activeJob.id);
  }

  function updateLocalRow(id: number, patch: Partial<StagedImportItem>) {
    setStagedItems((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const next = { ...row, ...patch };
        if (next.price && next.price > 0 && next.name.trim()) {
          next.validationStatus = 'valid';
        }
        return next;
      })
    );
  }

  async function persistChanges(rows: StagedImportItem[]) {
    if (!activeJob || rows.length === 0) return;
    setSavingEdits(true);
    try {
      const res = await authFetch(`/api/menu-imports/${activeJob.id}/items`, {
        method: 'PATCH',
        body: JSON.stringify({
          updates: rows.map((r) => ({
            id: r.id,
            name: r.name,
            description: r.description,
            category: r.category,
            price: r.price,
            dietaryType: r.dietaryType,
            portionSize: r.portionSize,
            resolution: r.resolution,
            isSelected: r.isSelected,
            isAvailable: r.isAvailable,
          })),
        }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || 'Failed to save edits.');
      }
      setNotice('Staged menu edits saved.');
      await loadJobDetail(activeJob.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save edits.');
    } finally {
      setSavingEdits(false);
    }
  }

  async function handleBulkCategory() {
    if (!activeJob || !bulkCategory.trim()) return;
    const selectedIds = filteredItems.filter((i) => i.isSelected).map((i) => i.id);
    if (selectedIds.length === 0) return;
    await authFetch(`/api/menu-imports/${activeJob.id}/items`, {
      method: 'PATCH',
      body: JSON.stringify({ bulkCategory: bulkCategory.trim(), itemIds: selectedIds }),
    });
    setBulkCategory('');
    await loadJobDetail(activeJob.id);
  }

  async function handleBulkResolution(
    resolution: 'publish_new' | 'update_existing' | 'keep_separate' | 'skip'
  ) {
    if (!activeJob) return;
    const selectedIds = filteredItems.filter((i) => i.isSelected).map((i) => i.id);
    if (selectedIds.length === 0) return;
    await authFetch(`/api/menu-imports/${activeJob.id}/items`, {
      method: 'PATCH',
      body: JSON.stringify({ bulkResolution: resolution, itemIds: selectedIds }),
    });
    await loadJobDetail(activeJob.id);
  }

  async function handleDeleteRows(ids: number[]) {
    if (!activeJob || ids.length === 0) return;
    await authFetch(`/api/menu-imports/${activeJob.id}/items`, {
      method: 'PATCH',
      body: JSON.stringify({ deleteIds: ids }),
    });
    await loadJobDetail(activeJob.id);
  }

  async function handlePublish() {
    if (!activeJob) return;
    setError('');
    setNotice('');
    setPublishing(true);
    try {
      await persistChanges(stagedItems);
      const res = await authFetch(`/api/menu-imports/${activeJob.id}/publish`, {
        method: 'POST',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Publishing failed.');
      setNotice(
        `Published ${json.created} new and updated ${json.updated} existing item(s) across ${json.categoriesCreated} new category(ies). Public QR menu synchronized live.`
      );
      await loadJobDetail(activeJob.id);
      await loadHistory();
      onPublished?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to publish menu.');
    } finally {
      setPublishing(false);
    }
  }

  const filteredItems = useMemo(() => {
    return stagedItems.filter((item) => {
      const q = search.trim().toLowerCase();
      const matchesQ =
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q);
      const matchesStatus =
        statusFilter === 'all' ||
        (statusFilter === 'duplicates' && item.duplicateStatus !== 'none') ||
        (statusFilter === 'review' && item.validationStatus === 'review') ||
        (statusFilter === 'failed' && item.validationStatus === 'failed') ||
        (statusFilter === 'valid' && item.validationStatus === 'valid');
      return matchesQ && matchesStatus;
    });
  }, [stagedItems, search, statusFilter]);

  const readyToPublishCount = stagedItems.filter(
    (i) => i.isSelected && i.resolution !== 'skip' && i.price && i.price > 0 && i.name.trim()
  ).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="text-xs uppercase tracking-[0.2em] text-gold font-semibold">
            Large-Scale Menu Import
          </div>
          <h1 className="font-serif text-2xl font-semibold text-espresso mt-1">
            Import, Review &amp; Publish to Live QR Menu
          </h1>
          <p className="text-xs text-roast mt-1">
            Upload PDFs, Excel (.xlsx), CSV spreadsheets, printed menu photos (OCR), or paste bulk
            entries. Duplicate detection prevents accidental overwrites.
          </p>
        </div>

        <div className="flex bg-cream rounded-xl p-1 border border-beige self-start">
          <button
            type="button"
            onClick={() => setEntryTab('file')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
              entryTab === 'file' ? 'bg-espresso text-ivory' : 'text-roast'
            }`}
          >
            File Upload (PDF / XLSX / CSV / Image)
          </button>
          <button
            type="button"
            onClick={() => setEntryTab('manual')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
              entryTab === 'manual' ? 'bg-espresso text-ivory' : 'text-roast'
            }`}
          >
            Manual Bulk Entry
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900 flex flex-wrap items-center justify-between gap-3">
          <span>{error}</span>
          {upgradeRequired && onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('subscriptions')}
              className="rounded-lg bg-espresso text-ivory px-3 py-1.5 text-xs font-semibold"
            >
              View Plans
            </button>
          )}
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-950 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-800 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Upload / Manual Input Panel */}
      {canEdit && (
        <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6">
          {entryTab === 'file' ? (
            <label className="flex flex-col items-center justify-center border-2 border-dashed border-beige rounded-2xl bg-ivory/60 hover:bg-cream/60 transition p-8 cursor-pointer text-center">
              <Upload className="w-8 h-8 text-gold mb-2" />
              <div className="font-serif text-lg font-semibold text-espresso">
                {uploading
                  ? 'Uploading & queuing extraction...'
                  : 'Select or drop your café menu file'}
              </div>
              <div className="text-xs text-roast mt-1 max-w-xl">
                Supports PDF (batched pages + scanned OCR), Excel (.xlsx), CSV, and printed menu
                images (PNG/JPG/WEBP) up to {maxMb}MB. Missing prices are flagged for review — never
                guessed.
              </div>
              <div className="flex flex-wrap items-center justify-center gap-4 mt-4 text-[11px] font-semibold text-chocolate">
                <span className="inline-flex items-center gap-1">
                  <FileText className="w-3.5 h-3.5 text-gold" /> PDF / Scanned OCR
                </span>
                <span className="inline-flex items-center gap-1">
                  <FileSpreadsheet className="w-3.5 h-3.5 text-gold" /> Excel (.xlsx) &amp; CSV
                </span>
                <span className="inline-flex items-center gap-1">
                  <ImageIcon className="w-3.5 h-3.5 text-gold" /> Printed Menu Photo
                </span>
              </div>
              <input
                type="file"
                accept=".pdf,.xlsx,.csv,.txt,image/png,image/jpeg,image/webp"
                disabled={uploading}
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  handleFileUpload(f);
                }}
              />
            </label>
          ) : (
            <form onSubmit={handleManualSubmit} className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-espresso">
                    Paste Structured or Delimited Menu Lines
                  </div>
                  <div className="text-[11px] text-roast">
                    Format per line: <code className="text-chocolate">Name | Category | Price | veg/non_veg/vegan | Description | Portion</code> (or plain text list)
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setManualText(SAMPLE_BULK_TEXT)}
                  className="rounded-lg border border-beige bg-ivory px-3 py-1.5 text-xs font-semibold text-espresso hover:bg-cream self-start"
                >
                  Load Example Lines
                </button>
              </div>
              <input
                type="text"
                value={batchName}
                onChange={(e) => setBatchName(e.target.value)}
                placeholder="Batch label (e.g. Winter Beverages Update)"
                className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs outline-none focus:border-gold"
              />
              <textarea
                rows={6}
                required
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                placeholder={SAMPLE_BULK_TEXT}
                className="w-full rounded-xl border border-beige bg-ivory px-3 py-2.5 text-xs font-mono outline-none focus:border-gold"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={uploading}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-espresso text-ivory px-5 py-2.5 text-xs font-semibold hover:bg-chocolate transition disabled:opacity-60"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {uploading ? 'Processing...' : 'Extract & Preview Items'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Active Import Job Progress & Staged Editable Table */}
      {activeJob && (
        <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-beige">
            <div>
              <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-gold font-semibold">
                <span>Batch #{activeJob.id}</span>
                <span>·</span>
                <span>{activeJob.fileType.toUpperCase()}</span>
                <span>·</span>
                <span className="capitalize">{activeJob.status.replace('_', ' ')}</span>
              </div>
              <h2 className="font-serif text-xl font-semibold text-espresso mt-0.5">
                {activeJob.fileName}
              </h2>
              {activeJob.errorMessage && (
                <p className="text-xs text-red-800 mt-1">{activeJob.errorMessage}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeJob.status === 'failed' && (
                <button
                  type="button"
                  onClick={handleRetry}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-beige bg-ivory px-3.5 py-2 text-xs font-semibold text-espresso hover:bg-cream"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Retry Import
                </button>
              )}
              <button
                type="button"
                disabled={savingEdits || stagedItems.length === 0}
                onClick={() => persistChanges(stagedItems)}
                className="rounded-xl border border-beige bg-ivory px-3.5 py-2 text-xs font-semibold text-espresso hover:bg-cream disabled:opacity-50"
              >
                {savingEdits ? 'Saving...' : 'Save Preview Edits'}
              </button>
              <button
                type="button"
                disabled={publishing || readyToPublishCount === 0 || activeJob.status === 'processing'}
                onClick={handlePublish}
                className="inline-flex items-center gap-1.5 rounded-xl bg-espresso text-ivory px-4 py-2 text-xs font-semibold hover:bg-chocolate transition disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                {publishing
                  ? 'Publishing to QR Menu...'
                  : `Publish ${readyToPublishCount} Item(s)`}
              </button>
            </div>
          </div>

          {/* Progress Bar */}
          {(activeJob.status === 'queued' || activeJob.status === 'processing') && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs text-roast">
                <span>Extracting menu rows &amp; checking duplicates...</span>
                <span className="tabular-nums font-semibold">{activeJob.progressPercent}%</span>
              </div>
              <div className="h-2 rounded-full bg-cream overflow-hidden">
                <div
                  className="h-full bg-gold transition-all duration-300"
                  style={{ width: `${activeJob.progressPercent}%` }}
                />
              </div>
            </div>
          )}

          {/* Summary Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="rounded-xl border border-beige bg-ivory p-3">
              <div className="text-[11px] text-roast">Extracted Total</div>
              <div className="font-serif text-xl font-semibold text-espresso tabular-nums">
                {stagedItems.length || activeJob.totalItems}
              </div>
            </div>
            <div className="rounded-xl border border-beige bg-ivory p-3">
              <div className="text-[11px] text-roast">Valid &amp; Ready</div>
              <div className="font-serif text-xl font-semibold text-emerald-900 tabular-nums">
                {stagedItems.filter((i) => i.validationStatus === 'valid').length}
              </div>
            </div>
            <div className="rounded-xl border border-beige bg-ivory p-3">
              <div className="text-[11px] text-roast">Needs Review</div>
              <div className="font-serif text-xl font-semibold text-amber-900 tabular-nums">
                {stagedItems.filter((i) => i.validationStatus === 'review').length}
              </div>
            </div>
            <div className="rounded-xl border border-beige bg-ivory p-3">
              <div className="text-[11px] text-roast">Duplicates Flagged</div>
              <div className="font-serif text-xl font-semibold text-espresso tabular-nums">
                {stagedItems.filter((i) => i.duplicateStatus !== 'none').length}
              </div>
            </div>
            <div className="rounded-xl border border-beige bg-ivory p-3">
              <div className="text-[11px] text-roast">Failed / Missing Price</div>
              <div className="font-serif text-xl font-semibold text-red-900 tabular-nums">
                {stagedItems.filter((i) => i.validationStatus === 'failed').length}
              </div>
            </div>
          </div>

          {/* Filter & Bulk Controls */}
          {stagedItems.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-roast absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter preview rows..."
                    className="pl-8 pr-3 py-1.5 rounded-xl border border-beige bg-ivory text-xs outline-none focus:border-gold w-48"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="rounded-xl border border-beige bg-ivory px-3 py-1.5 text-xs outline-none"
                >
                  <option value="all">All Rows ({stagedItems.length})</option>
                  <option value="valid">Valid Only</option>
                  <option value="review">Needs Review</option>
                  <option value="duplicates">Duplicates Only</option>
                  <option value="failed">Missing Price / Failed</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={bulkCategory}
                  onChange={(e) => setBulkCategory(e.target.value)}
                  placeholder="Bulk category..."
                  className="rounded-xl border border-beige bg-ivory px-3 py-1.5 text-xs w-36 outline-none"
                />
                <button
                  type="button"
                  onClick={handleBulkCategory}
                  className="rounded-xl border border-beige bg-cream px-3 py-1.5 text-xs font-semibold text-espresso hover:bg-beige/60"
                >
                  Assign Category
                </button>
                <button
                  type="button"
                  onClick={() => handleBulkResolution('skip')}
                  className="rounded-xl border border-beige bg-ivory px-3 py-1.5 text-xs font-semibold text-roast hover:bg-cream"
                >
                  Skip Selected
                </button>
              </div>
            </div>
          )}

          {/* Editable Preview Table */}
          {filteredItems.length > 0 && (
            <div className="overflow-x-auto border border-beige rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-cream/80 border-b border-beige text-[11px] uppercase tracking-wider text-roast">
                  <tr>
                    <th className="p-2.5 w-8">
                      <input
                        type="checkbox"
                        checked={filteredItems.every((r) => r.isSelected)}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setStagedItems((prev) =>
                            prev.map((r) =>
                              filteredItems.some((f) => f.id === r.id)
                                ? { ...r, isSelected: checked }
                                : r
                            )
                          );
                        }}
                        className="accent-espresso"
                      />
                    </th>
                    <th className="p-2.5">Dish Name &amp; Description</th>
                    <th className="p-2.5">Category &amp; Portion</th>
                    <th className="p-2.5 w-24">Price ({currency})</th>
                    <th className="p-2.5 w-28">Dietary</th>
                    <th className="p-2.5">Duplicate / Status</th>
                    <th className="p-2.5 w-40">Publish Action</th>
                    <th className="p-2.5 w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-beige/70">
                  {filteredItems.map((item) => (
                    <tr key={item.id} className="align-top hover:bg-ivory/60">
                      <td className="p-2.5 pt-3">
                        <input
                          type="checkbox"
                          checked={item.isSelected}
                          onChange={(e) =>
                            updateLocalRow(item.id, { isSelected: e.target.checked })
                          }
                          className="accent-espresso"
                        />
                      </td>
                      <td className="p-2.5 space-y-1 min-w-[210px]">
                        <input
                          type="text"
                          value={item.name}
                          onChange={(e) => updateLocalRow(item.id, { name: e.target.value })}
                          className="w-full rounded-lg border border-beige bg-ivory px-2.5 py-1 text-xs font-semibold text-espresso"
                        />
                        <input
                          type="text"
                          value={item.description}
                          onChange={(e) =>
                            updateLocalRow(item.id, { description: e.target.value })
                          }
                          placeholder="Description..."
                          className="w-full rounded-lg border border-beige/70 bg-ivory px-2.5 py-1 text-[11px] text-roast"
                        />
                        {item.variants.length > 0 && (
                          <div className="text-[10px] text-gold font-semibold">
                            Variants:{' '}
                            {item.variants
                              .map((v) => `${v.name}${v.price ? ` (${currency}${v.price})` : ''}`)
                              .join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="p-2.5 space-y-1 min-w-[140px]">
                        <input
                          type="text"
                          value={item.category}
                          onChange={(e) => updateLocalRow(item.id, { category: e.target.value })}
                          className="w-full rounded-lg border border-beige bg-ivory px-2.5 py-1 text-xs text-espresso"
                        />
                        <input
                          type="text"
                          value={item.portionSize}
                          onChange={(e) =>
                            updateLocalRow(item.id, { portionSize: e.target.value })
                          }
                          placeholder="Portion size"
                          className="w-full rounded-lg border border-beige/70 bg-ivory px-2.5 py-1 text-[11px] text-roast"
                        />
                      </td>
                      <td className="p-2.5">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={item.price ?? ''}
                          placeholder="Enter price"
                          onChange={(e) =>
                            updateLocalRow(item.id, {
                              price: e.target.value ? Number(e.target.value) : null,
                            })
                          }
                          className={`w-24 rounded-lg border px-2 py-1 text-xs font-semibold tabular-nums ${
                            !item.price || item.price <= 0
                              ? 'border-red-400 bg-red-50 text-red-900'
                              : 'border-beige bg-ivory text-espresso'
                          }`}
                        />
                      </td>
                      <td className="p-2.5">
                        <select
                          value={item.dietaryType}
                          onChange={(e) =>
                            updateLocalRow(item.id, {
                              dietaryType: e.target.value as 'veg' | 'non_veg' | 'vegan',
                            })
                          }
                          className="rounded-lg border border-beige bg-ivory px-2 py-1 text-xs"
                        >
                          <option value="veg">Veg</option>
                          <option value="vegan">Vegan</option>
                          <option value="non_veg">Non-Veg</option>
                        </select>
                      </td>
                      <td className="p-2.5 min-w-[160px]">
                        {item.validationStatus === 'failed' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-800">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            {item.validationMessage || 'Missing price'}
                          </span>
                        ) : item.duplicateStatus !== 'none' ? (
                          <div className="space-y-0.5 text-[11px]">
                            <span className="font-semibold text-amber-900">
                              Duplicate ({item.duplicateStatus.replace('_', ' ')})
                            </span>
                            {item.matchedItemName && (
                              <div className="text-roast">
                                Existing: {item.matchedItemName}
                                {item.matchedItemPrice ? ` (${currency}${item.matchedItemPrice})` : ''}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] font-semibold text-emerald-900">
                            Ready to publish
                          </span>
                        )}
                      </td>
                      <td className="p-2.5">
                        <select
                          value={item.resolution}
                          onChange={(e) =>
                            updateLocalRow(item.id, {
                              resolution: e.target.value as StagedImportItem['resolution'],
                              isSelected: e.target.value !== 'skip',
                            })
                          }
                          className="w-full rounded-lg border border-beige bg-ivory px-2 py-1 text-xs font-medium"
                        >
                          <option value="publish_new">Publish New</option>
                          {item.matchedMenuItemId && (
                            <option value="update_existing">Update Existing</option>
                          )}
                          <option value="keep_separate">Keep Separate</option>
                          <option value="skip">Skip Row</option>
                        </select>
                      </td>
                      <td className="p-2.5">
                        <button
                          type="button"
                          onClick={() => handleDeleteRows([item.id])}
                          className="p-1.5 rounded-lg border border-beige text-red-800 hover:bg-red-50"
                          title="Remove row"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Import History */}
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6">
        <h2 className="font-serif text-lg font-semibold text-espresso flex items-center gap-2 mb-4">
          <History className="w-4 h-4 text-gold" /> Import History
        </h2>
        {history.length === 0 ? (
          <p className="text-xs text-roast py-4">No menu imports recorded for this branch yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-beige uppercase tracking-wider text-roast">
                  <th className="py-2">File / Batch</th>
                  <th className="py-2">Format</th>
                  <th className="py-2">Status</th>
                  <th className="py-2">Extracted</th>
                  <th className="py-2">Published</th>
                  <th className="py-2">Date</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-beige/70">
                {history.map((h) => (
                  <tr key={h.id}>
                    <td className="py-2.5 font-semibold text-espresso">{h.fileName}</td>
                    <td className="py-2.5 uppercase text-roast">{h.fileType}</td>
                    <td className="py-2.5 uppercase text-[11px] font-semibold">
                      {h.status.replace('_', ' ')}
                    </td>
                    <td className="py-2.5 tabular-nums">{h.totalItems}</td>
                    <td className="py-2.5 tabular-nums">{h.publishedItems}</td>
                    <td className="py-2.5 text-roast">
                      {new Date(h.createdAt).toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => loadJobDetail(h.id)}
                        className="rounded-lg border border-beige bg-ivory px-3 py-1 text-xs font-semibold text-espresso hover:bg-cream"
                      >
                        {activeJob?.id === h.id ? 'Viewing' : 'Open Preview'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
