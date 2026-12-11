import { useEffect, useState } from 'react';
import {
  Coffee,
  Edit3,
  Plus,
  Search,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';

interface MenuItemRecord {
  id: number;
  cafeId: number;
  categoryId: number | null;
  categoryName: string;
  subcategory?: string;
  name: string;
  description: string;
  price: number;
  portionSize?: string;
  variantsJson?: string;
  addonsJson?: string;
  allergens?: string;
  imageUrl: string | null;
  dietaryType: 'veg' | 'non_veg' | 'vegan';
  prepTimeMinutes: number;
  isBestseller: boolean;
  isFeatured: boolean;
  isAvailable: boolean;
  unitsSold: number;
  revenue: number;
}

interface MenuPageProps {
  selectedBranchId: number;
  currency: string;
  canEdit: boolean;
  onNavigate?: (tab: string) => void;
}

const PRESET_DISH_IMAGES = [
  { label: 'Artisan Cappuccino', url: '/assets/images/artisan_cappuccino_1796992971780.jpg' },
  { label: 'Iced Cold Coffee', url: '/assets/images/iced_cold_coffee_1796992972781.jpg' },
  { label: 'Spiced Masala Chai', url: '/assets/images/masala_chai_cup_1796992972690.jpg' },
  { label: 'Grilled Sourdough', url: '/assets/images/gourmet_veg_sandwich_1796992973634.jpg' },
  { label: 'Chocolate Brownie', url: '/assets/images/chocolate_fudge_brownie_1796992974274.jpg' },
];

export function MenuPage({ selectedBranchId, currency, canEdit, onNavigate }: MenuPageProps) {
  const [items, setItems] = useState<MenuItemRecord[]>([]);
  const [categories, setCategories] = useState<Array<{ id: number; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [dietFilter, setDietFilter] = useState('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MenuItemRecord | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Coffee');
  const [subcategory, setSubcategory] = useState('');
  const [portionSize, setPortionSize] = useState('');
  const [allergens, setAllergens] = useState('');
  const [variantsText, setVariantsText] = useState('');
  const [addonsText, setAddonsText] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [dietaryType, setDietaryType] = useState<'veg' | 'non_veg' | 'vegan'>('veg');
  const [prepTimeMinutes, setPrepTimeMinutes] = useState('8');
  const [isBestseller, setIsBestseller] = useState(false);
  const [isFeatured, setIsFeatured] = useState(false);
  const [imageUrl, setImageUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  async function loadMenu() {
    setLoading(true);
    try {
      const res = await authFetch(`/api/menu?cafeId=${selectedBranchId}`);
      const json = await res.json();
      if (res.ok) {
        setItems(json.items ?? []);
        setCategories(json.categories ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMenu();
  }, [selectedBranchId]);

  function openAddModal() {
    setEditing(null);
    setName('');
    setCategory(categories[0]?.name || 'Coffee');
    setSubcategory('');
    setPortionSize('');
    setAllergens('');
    setVariantsText('');
    setAddonsText('');
    setDescription('');
    setPrice('');
    setDietaryType('veg');
    setPrepTimeMinutes('8');
    setIsBestseller(false);
    setIsFeatured(false);
    setImageUrl('');
    setFormError('');
    setModalOpen(true);
  }

  function formatPairs(rawJson?: string): string {
    if (!rawJson) return '';
    try {
      const arr = JSON.parse(rawJson) as Array<{ name: string; price?: number }>;
      if (!Array.isArray(arr)) return '';
      return arr.map((x) => (x.price ? `${x.name}:${x.price}` : x.name)).join(', ');
    } catch {
      return '';
    }
  }

  function parsePairs(raw: string): Array<{ name: string; price?: number }> {
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((chunk) => {
        const [label, priceStr] = chunk.split(':').map((x) => x.trim());
        const num = priceStr ? Number(priceStr) : undefined;
        return num && Number.isFinite(num) && num > 0 ? { name: label, price: num } : { name: label };
      });
  }

  function openEditModal(item: MenuItemRecord) {
    setEditing(item);
    setName(item.name);
    setCategory(item.categoryName);
    setSubcategory(item.subcategory ?? '');
    setPortionSize(item.portionSize ?? '');
    setAllergens(item.allergens ?? '');
    setVariantsText(formatPairs(item.variantsJson));
    setAddonsText(formatPairs(item.addonsJson));
    setDescription(item.description);
    setPrice(String(item.price));
    setDietaryType(item.dietaryType);
    setPrepTimeMinutes(String(item.prepTimeMinutes));
    setIsBestseller(item.isBestseller);
    setIsFeatured(item.isFeatured);
    setImageUrl(item.imageUrl ?? '');
    setFormError('');
    setModalOpen(true);
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setFormError('');
    try {
      const form = new FormData();
      form.append('image', file);
      const res = await authFetch('/api/menu/upload-image', {
        method: 'POST',
        body: form,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Image upload failed');
      setImageUrl(json.imageUrl);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to upload image');
    } finally {
      setUploading(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      const payload = {
        cafeId: selectedBranchId,
        name,
        category,
        subcategory,
        portionSize,
        allergens,
        variants: parsePairs(variantsText),
        addons: parsePairs(addonsText),
        description,
        price: Number(price),
        dietaryType,
        prepTimeMinutes: Number(prepTimeMinutes) || 8,
        isBestseller,
        isFeatured,
        imageUrl: imageUrl || null,
      };
      const url = editing ? `/api/menu/${editing.id}` : '/api/menu';
      const method = editing ? 'PUT' : 'POST';
      const res = await authFetch(url, {
        method,
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Save failed');
      setModalOpen(false);
      await loadMenu();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save dish');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(item: MenuItemRecord) {
    const res = await authFetch(`/api/menu/${item.id}/toggle`, { method: 'PATCH' });
    if (res.ok) await loadMenu();
  }

  async function handleDelete(item: MenuItemRecord) {
    const res = await authFetch(`/api/menu/${item.id}`, { method: 'DELETE' });
    if (res.ok) await loadMenu();
  }

  const filtered = items.filter((item) => {
    const matchesSearch =
      !search ||
      item.name.toLowerCase().includes(search.toLowerCase()) ||
      item.categoryName.toLowerCase().includes(search.toLowerCase());
    const matchesCat = categoryFilter === 'all' || item.categoryName === categoryFilter;
    const matchesDiet = dietFilter === 'all' || item.dietaryType === dietFilter;
    return matchesSearch && matchesCat && matchesDiet;
  });

  const dietBadge = (d: string) => {
    if (d === 'non_veg') return { label: 'Non-Veg', cls: 'border-red-700 text-red-800' };
    if (d === 'vegan') return { label: 'Vegan', cls: 'border-emerald-700 text-emerald-800' };
    return { label: 'Veg', cls: 'border-emerald-800 text-emerald-900' };
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="text-xs uppercase tracking-[0.2em] text-gold font-semibold">
            Menu Studio
          </div>
          <h1 className="font-serif text-2xl font-semibold text-espresso mt-1">
            Smart Menu &amp; Dish Performance
          </h1>
          <p className="text-xs text-roast mt-1">
            {items.length} dish(es) · {items.filter((i) => i.isAvailable).length} currently active on
            QR menus
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-roast absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search dishes..."
              className="pl-9 pr-3 py-2 rounded-xl border border-beige bg-ivory text-xs outline-none focus:border-gold w-48"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-xl border border-beige bg-ivory px-3 py-2 text-xs font-medium outline-none"
          >
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={dietFilter}
            onChange={(e) => setDietFilter(e.target.value)}
            className="rounded-xl border border-beige bg-ivory px-3 py-2 text-xs font-medium outline-none"
          >
            <option value="all">All Dietary</option>
            <option value="veg">Veg</option>
            <option value="vegan">Vegan</option>
            <option value="non_veg">Non-Veg</option>
          </select>

          {canEdit && (
            <>
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('menu-import')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-beige bg-ivory text-espresso px-3.5 py-2 text-xs font-semibold hover:bg-cream transition"
                >
                  <Upload className="w-3.5 h-3.5" /> Bulk Import Menu
                </button>
              )}
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-espresso text-ivory px-4 py-2 text-xs font-semibold hover:bg-chocolate transition"
              >
                <Plus className="w-4 h-4" /> Add Dish
              </button>
            </>
          )}
        </div>
      </div>

      {/* Menu Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 animate-pulse">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-64 rounded-2xl bg-cream border border-beige" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-[#FFFDF9] border border-dashed border-beige rounded-2xl p-12 text-center">
          <Coffee className="w-8 h-8 text-roast mx-auto mb-2" />
          <p className="text-sm font-semibold text-espresso">No menu items match your filters</p>
          <p className="text-xs text-roast mt-1">Adjust filters or add a new dish to get started.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filtered.map((item) => {
            const diet = dietBadge(item.dietaryType);
            return (
              <div
                key={item.id}
                className={`bg-[#FFFDF9] border border-beige rounded-2xl overflow-hidden flex flex-col justify-between transition ${
                  !item.isAvailable ? 'opacity-70' : ''
                }`}
              >
                <div>
                  <div className="h-44 bg-cream relative overflow-hidden">
                    {item.imageUrl ? (
                      <img
                        src={item.imageUrl}
                        alt={item.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-cream to-beige/70 text-roast">
                        <Coffee className="w-10 h-10 text-chocolate/50" />
                        <span className="text-[11px] uppercase tracking-widest mt-2 text-roast">
                          {item.categoryName}
                        </span>
                      </div>
                    )}
                    <div className="absolute top-3 left-3 flex gap-1.5">
                      {item.isBestseller && (
                        <span className="rounded-md bg-espresso/90 text-gold-soft px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider inline-flex items-center gap-1">
                          <Star className="w-3 h-3 fill-gold-soft" /> Bestseller
                        </span>
                      )}
                      {item.isFeatured && (
                        <span className="rounded-md bg-[#FFFDF9]/95 text-espresso px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider inline-flex items-center gap-1">
                          <Sparkles className="w-3 h-3 text-gold" /> Featured
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="p-5">
                    <div className="flex items-center justify-between text-[11px] text-roast mb-1.5">
                      <span className="uppercase tracking-wider font-semibold">
                        {item.categoryName} · {item.prepTimeMinutes}m prep
                      </span>
                      <span
                        className={`border rounded px-1.5 py-0.5 text-[10px] font-semibold ${diet.cls}`}
                      >
                        {diet.label}
                      </span>
                    </div>

                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-serif text-lg font-semibold text-espresso">
                        {item.name}
                      </h3>
                      <span className="font-semibold text-base text-espresso tabular-nums shrink-0">
                        {currency}
                        {item.price.toFixed(0)}
                      </span>
                    </div>

                    <p className="text-xs text-roast mt-2 line-clamp-2 min-h-[32px]">
                      {item.description || 'Prepared fresh to order.'}
                    </p>

                    <div className="mt-4 pt-3 border-t border-beige flex items-center justify-between text-xs text-roast tabular-nums">
                      <span>Sold: {item.unitsSold}</span>
                      <span>
                        Revenue: {currency}
                        {item.revenue.toFixed(0)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="px-5 py-3 bg-cream/50 border-t border-beige flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggle(item)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      item.isAvailable
                        ? 'bg-emerald-950/10 text-emerald-900 hover:bg-emerald-950/20'
                        : 'bg-stone-200 text-stone-700 hover:bg-stone-300'
                    }`}
                  >
                    {item.isAvailable ? 'Available' : 'Paused'}
                  </button>

                  {canEdit && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditModal(item)}
                        className="p-1.5 rounded-lg border border-beige bg-[#FFFDF9] text-espresso hover:bg-ivory"
                        title="Edit item"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(item)}
                        className="p-1.5 rounded-lg border border-beige bg-[#FFFDF9] text-red-800 hover:bg-red-50"
                        title="Delete item"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-espresso/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FFFDF9] border border-beige rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-3 border-b border-beige">
              <h2 className="font-serif text-xl font-semibold text-espresso">
                {editing ? `Edit ${editing.name}` : 'Add Menu Item'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-cream"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4 mt-4">
              {formError && (
                <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">
                    Dish Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Cappuccino"
                    className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-sm outline-none focus:border-gold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">
                    Category
                  </label>
                  <input
                    type="text"
                    required
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="Coffee"
                    className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-sm outline-none focus:border-gold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">
                    Price ({currency})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-sm outline-none focus:border-gold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">
                    Dietary Label
                  </label>
                  <select
                    value={dietaryType}
                    onChange={(e) =>
                      setDietaryType(e.target.value as 'veg' | 'non_veg' | 'vegan')
                    }
                    className="w-full rounded-xl border border-beige bg-ivory px-2.5 py-2 text-sm outline-none"
                  >
                    <option value="veg">Veg</option>
                    <option value="vegan">Vegan</option>
                    <option value="non_veg">Non-Veg</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">
                    Prep Time (min)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="120"
                    value={prepTimeMinutes}
                    onChange={(e) => setPrepTimeMinutes(e.target.value)}
                    className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-sm outline-none focus:border-gold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-chocolate mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Tasting notes, origin, or key ingredients..."
                  className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-sm outline-none focus:border-gold"
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">
                    Subcategory
                  </label>
                  <input
                    type="text"
                    value={subcategory}
                    onChange={(e) => setSubcategory(e.target.value)}
                    placeholder="Hot Classics"
                    className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs outline-none focus:border-gold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">
                    Portion Size
                  </label>
                  <input
                    type="text"
                    value={portionSize}
                    onChange={(e) => setPortionSize(e.target.value)}
                    placeholder="250ml / Serves 1"
                    className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs outline-none focus:border-gold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">
                    Allergens
                  </label>
                  <input
                    type="text"
                    value={allergens}
                    onChange={(e) => setAllergens(e.target.value)}
                    placeholder="Dairy, Nuts"
                    className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs outline-none focus:border-gold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">
                    Variants (Name:Price, comma-separated)
                  </label>
                  <input
                    type="text"
                    value={variantsText}
                    onChange={(e) => setVariantsText(e.target.value)}
                    placeholder="Regular:180, Large:240"
                    className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs outline-none focus:border-gold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-chocolate mb-1">
                    Add-ons (Name:Price, comma-separated)
                  </label>
                  <input
                    type="text"
                    value={addonsText}
                    onChange={(e) => setAddonsText(e.target.value)}
                    placeholder="Oat Milk:45, Extra Shot:50"
                    className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs outline-none focus:border-gold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-chocolate mb-1.5">
                  Food Photography
                </label>
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <label className="inline-flex items-center gap-1.5 rounded-xl border border-beige bg-cream px-3 py-2 text-xs font-semibold text-espresso cursor-pointer hover:bg-beige/60">
                    <Upload className="w-3.5 h-3.5" />
                    {uploading ? 'Uploading...' : 'Upload Image (PNG/JPG)'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={handleFileUpload}
                    />
                  </label>
                  {imageUrl && (
                    <button
                      type="button"
                      onClick={() => setImageUrl('')}
                      className="text-xs text-red-800 underline"
                    >
                      Remove Image
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {PRESET_DISH_IMAGES.map((p) => (
                    <button
                      key={p.url}
                      type="button"
                      onClick={() => setImageUrl(p.url)}
                      className={`px-2 py-1 rounded-md border text-[11px] ${
                        imageUrl === p.url
                          ? 'border-espresso bg-espresso text-ivory'
                          : 'border-beige bg-ivory text-roast'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-5 pt-1">
                <label className="flex items-center gap-2 text-xs font-medium text-espresso cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isBestseller}
                    onChange={(e) => setIsBestseller(e.target.checked)}
                    className="accent-espresso"
                  />
                  Mark as Bestseller
                </label>
                <label className="flex items-center gap-2 text-xs font-medium text-espresso cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isFeatured}
                    onChange={(e) => setIsFeatured(e.target.checked)}
                    className="accent-espresso"
                  />
                  Featured Dish
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-beige">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-beige px-4 py-2 text-xs font-semibold text-roast"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-espresso text-ivory px-5 py-2 text-xs font-semibold hover:bg-chocolate transition disabled:opacity-60"
                >
                  {saving ? 'Saving...' : editing ? 'Save Changes' : 'Add Dish'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
