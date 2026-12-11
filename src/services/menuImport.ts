import ExcelJS from 'exceljs';
import { getDocumentProxy, extractText } from 'unpdf';
import { Type } from '@google/genai';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  cafes,
  menuCategories,
  menuImportItems,
  menuImports,
  menuItems,
  notifications,
  staffActivityLogs,
} from '../db/schema.ts';
import { GEMINI_MODEL, getGeminiClient } from '../lib/gemini.ts';
import { getOrganizationEntitlements } from './entitlements.ts';

export interface ExtractedMenuItem {
  rowIndex: number;
  rawText: string;
  name: string;
  description: string;
  price: number | null;
  category: string;
  subcategory: string;
  dietaryType: 'veg' | 'non_veg' | 'vegan';
  portionSize: string;
  variants: Array<{ name: string; price: number }>;
  addons: Array<{ name: string; price: number }>;
  customizations: Array<{ label: string; options: string[] }>;
  allergens: string;
  isAvailable: boolean | null;
}

// Keep recent binary upload buffers in memory briefly so failed jobs can be retried without re-upload
const retryBufferCache = new Map<number, { buffer: Buffer; mimeType: string; expiresAt: number }>();

export function cacheImportBuffer(importId: number, buffer: Buffer, mimeType: string) {
  retryBufferCache.set(importId, {
    buffer,
    mimeType,
    expiresAt: Date.now() + 30 * 60 * 1000,
  });
  if (retryBufferCache.size > 30) {
    const now = Date.now();
    for (const [k, v] of retryBufferCache.entries()) {
      if (v.expiresAt < now) retryBufferCache.delete(k);
    }
  }
}

export function getCachedImportBuffer(importId: number) {
  const entry = retryBufferCache.get(importId);
  if (!entry || entry.expiresAt < Date.now()) {
    retryBufferCache.delete(importId);
    return null;
  }
  return entry;
}

function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function diceSimilarity(aRaw: string, bRaw: string): number {
  const a = normalizeName(aRaw);
  const b = normalizeName(bRaw);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) ?? 0) + 1);
  }
  let matches = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = bigramsA.get(bg) ?? 0;
    if (count > 0) {
      matches++;
      bigramsA.set(bg, count - 1);
    }
  }
  return (2 * matches) / (a.length - 1 + (b.length - 1));
}

function parsePriceValue(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Number(raw.toFixed(2)) : null;
  }
  const str = String(raw ?? '').trim();
  if (!str) return null;
  const cleaned = str.replace(/[₹$€£,\s]/g, '').replace(/^(rs\.?|inr)/i, '');
  const match = /^(\d+(?:\.\d{1,2})?)$/.exec(cleaned);
  if (!match) {
    const embedded = /(\d+(?:\.\d{1,2})?)/.exec(cleaned);
    if (!embedded) return null;
    const val = Number(embedded[1]);
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  const val = Number(match[1]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

function parseDietaryType(raw: unknown): 'veg' | 'non_veg' | 'vegan' {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s.includes('vegan')) return 'vegan';
  if (s.includes('non') || s.includes('chicken') || s.includes('meat') || s.includes('egg') || s.includes('fish') || s.includes('mutton')) {
    return 'non_veg';
  }
  return 'veg';
}

function parseAvailability(raw: unknown): boolean | null {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const s = String(raw).trim().toLowerCase();
  if (['false', '0', 'no', 'unavailable', 'out of stock', 'paused', 'sold out'].includes(s)) {
    return false;
  }
  if (['true', '1', 'yes', 'available', 'in stock', 'active'].includes(s)) {
    return true;
  }
  return null;
}

function parseStructuredList(raw: unknown): Array<{ name: string; price: number }> {
  if (Array.isArray(raw)) {
    return raw
      .map((entry) => {
        if (typeof entry === 'object' && entry && 'name' in entry) {
          return {
            name: String((entry as { name: unknown }).name ?? '').trim(),
            price: Number((entry as { price?: unknown }).price) || 0,
          };
        }
        return null;
      })
      .filter((x): x is { name: string; price: number } => Boolean(x && x.name));
  }
  const str = String(raw ?? '').trim();
  if (!str) return [];
  if (str.startsWith('[')) {
    try {
      return parseStructuredList(JSON.parse(str));
    } catch {
      return [];
    }
  }
  // Parse formats like "Small:120, Large:180" or "Extra Cheese +40 | Jalapeno +30"
  return str
    .split(/[|;,]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const m = /^(.+?)(?:[:+@]|-\s*|\s+)(\d+(?:\.\d{1,2})?)$/.exec(part);
      if (m) {
        return { name: m[1].trim(), price: Number(m[2]) || 0 };
      }
      return { name: part, price: 0 };
    });
}

function parseCustomizations(raw: unknown): Array<{ label: string; options: string[] }> {
  if (Array.isArray(raw)) {
    return raw
      .map((entry) => {
        if (typeof entry === 'object' && entry && 'label' in entry) {
          const opts = Array.isArray((entry as { options?: unknown }).options)
            ? ((entry as { options: unknown[] }).options).map((o) => String(o).trim()).filter(Boolean)
            : [];
          return { label: String((entry as { label: unknown }).label ?? '').trim(), options: opts };
        }
        return null;
      })
      .filter((x): x is { label: string; options: string[] } => Boolean(x && x.label));
  }
  const str = String(raw ?? '').trim();
  if (!str) return [];
  if (str.startsWith('[')) {
    try {
      return parseCustomizations(JSON.parse(str));
    } catch {
      return [];
    }
  }
  return str
    .split(';')
    .map((seg) => seg.trim())
    .filter(Boolean)
    .map((seg) => {
      const [label, optsRaw] = seg.split(':');
      const options = (optsRaw ?? '')
        .split(/[,|/]/)
        .map((o) => o.trim())
        .filter(Boolean);
      return { label: (label || 'Preference').trim(), options };
    });
}

function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.length > 0));
}

function mapSpreadsheetRows(rows: string[][]): ExtractedMenuItem[] {
  if (rows.length === 0) return [];
  const headerRaw = rows[0].map((h) => h.toLowerCase().trim());
  const looksLikeHeader = headerRaw.some((h) =>
    ['name', 'item', 'dish', 'price', 'category', 'rate', 'amount'].some((kw) => h.includes(kw))
  );

  const startIdx = looksLikeHeader ? 1 : 0;
  const colIndex = (keywords: string[], fallback = -1): number => {
    if (!looksLikeHeader) return fallback;
    const found = headerRaw.findIndex((h) => keywords.some((kw) => h === kw || h.includes(kw)));
    return found >= 0 ? found : fallback;
  };

  const idxName = colIndex(['item name', 'dish name', 'name', 'item', 'dish', 'title'], 0);
  const idxDesc = colIndex(['description', 'desc', 'details', 'notes'], 1);
  const idxPrice = colIndex(['price', 'rate', 'amount', 'cost', 'mrp'], 2);
  const idxCat = colIndex(['category', 'section', 'group', 'menu'], 3);
  const idxSubcat = colIndex(['subcategory', 'sub_category', 'sub category', 'subsection']);
  const idxDiet = colIndex(['dietary', 'diet', 'veg', 'type']);
  const idxPortion = colIndex(['portion', 'size', 'serving']);
  const idxVariants = colIndex(['variant']);
  const idxAddons = colIndex(['addon', 'add-on', 'extra', 'topping']);
  const idxCust = colIndex(['customiz', 'option', 'modifier']);
  const idxAllergens = colIndex(['allergen', 'contains']);
  const idxAvail = colIndex(['availab', 'active', 'stock', 'status']);

  const items: ExtractedMenuItem[] = [];
  for (let i = startIdx; i < rows.length; i++) {
    const r = rows[i];
    const name = String(r[idxName] ?? '').trim();
    if (!name) continue;
    const price = idxPrice >= 0 ? parsePriceValue(r[idxPrice]) : null;
    const category =
      idxCat >= 0 && String(r[idxCat] ?? '').trim()
        ? String(r[idxCat]).trim()
        : 'Uncategorized';
    const description = idxDesc >= 0 ? String(r[idxDesc] ?? '').trim() : '';

    items.push({
      rowIndex: i + 1,
      rawText: r.join(' | '),
      name,
      description,
      price,
      category,
      subcategory: idxSubcat >= 0 ? String(r[idxSubcat] ?? '').trim() : '',
      dietaryType: idxDiet >= 0 ? parseDietaryType(r[idxDiet]) : 'veg',
      portionSize: idxPortion >= 0 ? String(r[idxPortion] ?? '').trim() : '',
      variants: idxVariants >= 0 ? parseStructuredList(r[idxVariants]) : [],
      addons: idxAddons >= 0 ? parseStructuredList(r[idxAddons]) : [],
      customizations: idxCust >= 0 ? parseCustomizations(r[idxCust]) : [],
      allergens: idxAllergens >= 0 ? String(r[idxAllergens] ?? '').trim() : '',
      isAvailable: idxAvail >= 0 ? parseAvailability(r[idxAvail]) : null,
    });
  }
  return items;
}

function parsePlainTextMenuLines(text: string): ExtractedMenuItem[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const items: ExtractedMenuItem[] = [];
  let currentCategory = 'General Menu';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Heading check: short uppercase or ends with ':' and has no digits/price
    if (
      !/\d/.test(line) &&
      line.length <= 45 &&
      (line.endsWith(':') || line === line.toUpperCase())
    ) {
      currentCategory = line.replace(/:+$/, '').trim() || currentCategory;
      continue;
    }

    // Match common formats:
    // "Cappuccino (Regular) - 180 | Double shot espresso"
    // "Masala Chai   Rs. 110"
    // "Grilled Veg Sandwich, 240, Snacks"
    let name = line;
    let price: number | null = null;
    let description = '';
    let portionSize = '';
    let category = currentCategory;
    let dietaryType: 'veg' | 'non_veg' | 'vegan' = 'veg';

    const pipeParts = line.split('|').map((p) => p.trim());
    if (pipeParts.length >= 3) {
      name = pipeParts[0];
      const p1Price = parsePriceValue(pipeParts[1]);
      const p2Price = parsePriceValue(pipeParts[2]);
      if (p2Price !== null) {
        // Format: Name | Category | Price | veg/non_veg/vegan | Description | Portion
        category = pipeParts[1] || currentCategory;
        price = p2Price;
        if (pipeParts[3]) dietaryType = parseDietaryType(pipeParts[3]);
        if (pipeParts[4]) description = pipeParts[4];
        if (pipeParts[5]) portionSize = pipeParts[5];
      } else if (p1Price !== null) {
        // Format: Name | Price | Category | Description
        price = p1Price;
        category = pipeParts[2] || currentCategory;
        if (pipeParts[3]) description = pipeParts[3];
        if (pipeParts[4]) portionSize = pipeParts[4];
      } else {
        description = pipeParts[1] || '';
        category = pipeParts[2] || currentCategory;
        if (pipeParts[3]) {
          const p3 = parsePriceValue(pipeParts[3]);
          if (p3 !== null) price = p3;
        }
      }
    } else {
      const mainPart = pipeParts[0];
      if (pipeParts[1]) {
        const p1Price = parsePriceValue(pipeParts[1]);
        if (p1Price !== null && /^\s*(?:rs\.?|inr|₹|\$)?\s*\d/i.test(pipeParts[1])) {
          price = p1Price;
        } else {
          description = pipeParts[1];
        }
      }

      const priceMatch =
        price === null
          ? /(?:-|–|:|\s+(?:rs\.?|inr|₹|\$))\s*(\d+(?:\.\d{1,2})?)\s*$/i.exec(mainPart)
          : null;
      if (priceMatch) {
        price = parsePriceValue(priceMatch[1]);
        name = mainPart.slice(0, priceMatch.index).trim();
      } else if (price === null && mainPart.includes(',')) {
        const csvParts = mainPart.split(',').map((s) => s.trim());
        if (csvParts.length >= 2) {
          name = csvParts[0];
          price = parsePriceValue(csvParts[1]);
          if (csvParts[2]) category = csvParts[2];
          if (csvParts[3]) description = csvParts[3];
        }
      } else {
        name = mainPart;
      }
    }

    const portionMatch = /\(([^)]+)\)\s*$/.exec(name);
    if (portionMatch) {
      portionSize = portionMatch[1].trim();
      name = name.slice(0, portionMatch.index).trim();
    }

    if (/\b(vegan)\b/i.test(line)) dietaryType = 'vegan';
    else if (/\b(chicken|mutton|fish|prawn|egg|non-veg|non veg|bacon|ham)\b/i.test(line)) {
      dietaryType = 'non_veg';
    }

    name = name.replace(/^[-•*\d.)]+\s*/, '').trim();
    if (!name) continue;

    items.push({
      rowIndex: i + 1,
      rawText: line,
      name,
      description,
      price,
      category,
      subcategory: '',
      dietaryType,
      portionSize,
      variants: [],
      addons: [],
      customizations: [],
      allergens: '',
      isAvailable: null,
    });
  }

  return items;
}

const MENU_EXTRACTION_SCHEMA = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      name: { type: Type.STRING, description: 'Exact dish or beverage name.' },
      description: { type: Type.STRING, description: 'Description if explicitly stated, else empty string.' },
      price: { type: Type.NUMBER, nullable: true, description: 'Numeric price ONLY if printed/stated; null if missing.' },
      category: { type: Type.STRING, description: 'Menu section/category name.' },
      subcategory: { type: Type.STRING, description: 'Subcategory if stated, else empty string.' },
      dietaryType: { type: Type.STRING, description: 'One of: veg, non_veg, vegan' },
      portionSize: { type: Type.STRING, description: 'Portion size if stated (e.g. 250ml, Half, Full), else empty string.' },
      variants: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING },
            price: { type: Type.NUMBER },
          },
        },
      },
      addons: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING },
            price: { type: Type.NUMBER },
          },
        },
      },
      allergens: { type: Type.STRING, description: 'Allergens or dietary notes ONLY if explicitly printed.' },
      isAvailable: { type: Type.BOOLEAN, nullable: true, description: 'Null unless availability is explicitly stated.' },
    },
    required: ['name', 'category'],
  },
};

const EXTRACTION_SYSTEM_PROMPT =
  'You are an accurate restaurant menu data extractor. Extract every menu item from the provided restaurant menu content. ' +
  'CRITICAL RULES: Never invent missing prices, descriptions, allergens, or availability. If price is missing or unclear, return null for price. ' +
  'Preserve exact dish names, categories, subcategories, portion sizes, variants, and add-ons when present.';

async function extractWithGeminiMultimodal(params: {
  mimeType: string;
  buffer: Buffer;
}): Promise<ExtractedMenuItem[]> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error(
      'AI OCR extraction requires GEMINI_API_KEY in server environment secrets. Use CSV/Excel/Manual bulk import or configure GEMINI_API_KEY.'
    );
  }

  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType,
            data: params.buffer.toString('base64'),
          },
        },
        {
          text: 'Extract all menu entries from this restaurant menu document/image as structured JSON.',
        },
      ],
    },
    config: {
      systemInstruction: EXTRACTION_SYSTEM_PROMPT,
      responseMimeType: 'application/json',
      responseSchema: MENU_EXTRACTION_SCHEMA,
    },
  });

  const rawJson = (response.text ?? '[]').trim();
  const parsed = JSON.parse(rawJson) as Array<Record<string, unknown>>;
  if (!Array.isArray(parsed)) return [];

  return parsed
    .map((entry, idx) => ({
      rowIndex: idx + 1,
      rawText: JSON.stringify(entry),
      name: String(entry.name ?? '').trim(),
      description: String(entry.description ?? '').trim(),
      price: entry.price !== null && entry.price !== undefined ? parsePriceValue(entry.price) : null,
      category: String(entry.category ?? 'Uncategorized').trim() || 'Uncategorized',
      subcategory: String(entry.subcategory ?? '').trim(),
      dietaryType: parseDietaryType(entry.dietaryType),
      portionSize: String(entry.portionSize ?? '').trim(),
      variants: parseStructuredList(entry.variants),
      addons: parseStructuredList(entry.addons),
      customizations: parseCustomizations(entry.customizations),
      allergens: String(entry.allergens ?? '').trim(),
      isAvailable: typeof entry.isAvailable === 'boolean' ? entry.isAvailable : null,
    }))
    .filter((item) => item.name.length > 0);
}

async function extractTextChunkWithGemini(textChunk: string, offset: number): Promise<ExtractedMenuItem[]> {
  const ai = getGeminiClient();
  if (!ai) {
    return parsePlainTextMenuLines(textChunk).map((item, i) => ({
      ...item,
      rowIndex: offset + i + 1,
    }));
  }

  try {
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: `Extract every menu item from this restaurant menu text batch:\n\n${textChunk}`,
      config: {
        systemInstruction: EXTRACTION_SYSTEM_PROMPT,
        responseMimeType: 'application/json',
        responseSchema: MENU_EXTRACTION_SCHEMA,
      },
    });
    const parsed = JSON.parse((response.text ?? '[]').trim()) as Array<Record<string, unknown>>;
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return parsePlainTextMenuLines(textChunk);
    }
    return parsed
      .map((entry, idx) => ({
        rowIndex: offset + idx + 1,
        rawText: String(entry.name ?? ''),
        name: String(entry.name ?? '').trim(),
        description: String(entry.description ?? '').trim(),
        price: entry.price !== null && entry.price !== undefined ? parsePriceValue(entry.price) : null,
        category: String(entry.category ?? 'Uncategorized').trim() || 'Uncategorized',
        subcategory: String(entry.subcategory ?? '').trim(),
        dietaryType: parseDietaryType(entry.dietaryType),
        portionSize: String(entry.portionSize ?? '').trim(),
        variants: parseStructuredList(entry.variants),
        addons: parseStructuredList(entry.addons),
        customizations: parseCustomizations(entry.customizations),
        allergens: String(entry.allergens ?? '').trim(),
        isAvailable: typeof entry.isAvailable === 'boolean' ? entry.isAvailable : null,
      }))
      .filter((item) => item.name.length > 0);
  } catch {
    return parsePlainTextMenuLines(textChunk);
  }
}

export async function processMenuImportJob(params: {
  importId: number;
  cafeId: number;
  fileType: 'pdf' | 'xlsx' | 'csv' | 'image' | 'manual';
  buffer?: Buffer;
  mimeType?: string;
  manualText?: string;
}): Promise<void> {
  const updateJob = async (patch: Partial<typeof menuImports.$inferInsert>) => {
    await db
      .update(menuImports)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(menuImports.id, params.importId));
  };

  try {
    await updateJob({ status: 'processing', progressPercent: 10, errorMessage: null });

    let extracted: ExtractedMenuItem[] = [];
    let engine: 'gemini' | 'structured_parser' | 'ocr' = 'structured_parser';

    if (params.fileType === 'csv') {
      const text = params.buffer ? params.buffer.toString('utf8') : params.manualText || '';
      const rows = parseCsvRows(text);
      extracted = mapSpreadsheetRows(rows);
      engine = 'structured_parser';
      await updateJob({ progressPercent: 55, extractionEngine: engine });
    } else if (params.fileType === 'xlsx') {
      if (!params.buffer) throw new Error('Missing Excel file payload.');
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(params.buffer as unknown as ArrayBuffer);
      const sheet = workbook.worksheets[0];
      if (!sheet) throw new Error('The Excel workbook contains no sheets.');
      const rows: string[][] = [];
      sheet.eachRow((row) => {
        const values = row.values as unknown[];
        const cells = values.slice(1).map((v) => {
          if (v && typeof v === 'object' && 'text' in v) {
            return String((v as { text: unknown }).text ?? '').trim();
          }
          if (v && typeof v === 'object' && 'result' in v) {
            return String((v as { result: unknown }).result ?? '').trim();
          }
          return String(v ?? '').trim();
        });
        if (cells.some((c) => c.length > 0)) rows.push(cells);
      });
      extracted = mapSpreadsheetRows(rows);
      engine = 'structured_parser';
      await updateJob({ progressPercent: 55, extractionEngine: engine });
    } else if (params.fileType === 'image') {
      if (!params.buffer || !params.mimeType) throw new Error('Missing menu image payload.');
      engine = 'ocr';
      await updateJob({ progressPercent: 30, extractionEngine: engine });
      extracted = await extractWithGeminiMultimodal({
        mimeType: params.mimeType,
        buffer: params.buffer,
      });
      await updateJob({ progressPercent: 70 });
    } else if (params.fileType === 'pdf') {
      if (!params.buffer) throw new Error('Missing PDF payload.');
      const pdf = await getDocumentProxy(new Uint8Array(params.buffer));
      const totalPages = pdf.numPages || 1;
      const { text: pages } = await extractText(pdf, { mergePages: false });
      const pageTexts = Array.isArray(pages) ? pages : [String(pages ?? '')];
      const totalChars = pageTexts.reduce((s, p) => s + p.trim().length, 0);

      if (totalChars < Math.max(40, totalPages * 20)) {
        // Scanned / image-based PDF -> OCR via Gemini
        engine = 'ocr';
        await updateJob({ progressPercent: 35, extractionEngine: engine });
        extracted = await extractWithGeminiMultimodal({
          mimeType: 'application/pdf',
          buffer: params.buffer,
        });
      } else {
        // Process pages in batches of 4 to avoid loading massive PDFs into a single prompt
        const BATCH_SIZE = 4;
        engine = getGeminiClient() ? 'gemini' : 'structured_parser';
        await updateJob({ extractionEngine: engine });

        for (let start = 0; start < pageTexts.length; start += BATCH_SIZE) {
          const chunk = pageTexts.slice(start, start + BATCH_SIZE).join('\n\n--- PAGE BREAK ---\n\n');
          const batchItems = await extractTextChunkWithGemini(chunk, extracted.length);
          extracted.push(...batchItems);
          const pct = Math.min(75, 20 + Math.round(((start + BATCH_SIZE) / pageTexts.length) * 55));
          await updateJob({ progressPercent: pct, extractedCount: extracted.length });
        }
      }
    } else {
      // Manual bulk entry
      const text = params.manualText?.trim() || '';
      if (!text) throw new Error('Please paste menu lines or structured items to import.');
      if (text.startsWith('[')) {
        const parsed = JSON.parse(text) as Array<Record<string, unknown>>;
        extracted = parsed.map((entry, idx) => ({
          rowIndex: idx + 1,
          rawText: JSON.stringify(entry),
          name: String(entry.name ?? '').trim(),
          description: String(entry.description ?? '').trim(),
          price: parsePriceValue(entry.price),
          category: String(entry.category ?? 'General Menu').trim() || 'General Menu',
          subcategory: String(entry.subcategory ?? '').trim(),
          dietaryType: parseDietaryType(entry.dietaryType),
          portionSize: String(entry.portionSize ?? '').trim(),
          variants: parseStructuredList(entry.variants),
          addons: parseStructuredList(entry.addons),
          customizations: parseCustomizations(entry.customizations),
          allergens: String(entry.allergens ?? '').trim(),
          isAvailable: typeof entry.isAvailable === 'boolean' ? entry.isAvailable : null,
        }));
      } else {
        engine = getGeminiClient() ? 'gemini' : 'structured_parser';
        extracted = await extractTextChunkWithGemini(text, 0);
      }
      await updateJob({ progressPercent: 65, extractionEngine: engine });
    }

    if (extracted.length === 0) {
      throw new Error(
        'No menu items could be extracted from this file. Check column headers or formatting and try again.'
      );
    }

    // Duplicate Detection & Validation against existing café menu
    const existingItems = await db
      .select()
      .from(menuItems)
      .where(eq(menuItems.cafeId, params.cafeId));

    let reviewRequiredCount = 0;
    let duplicateCount = 0;
    let failedCount = 0;

    // Clear previous staged rows if retrying
    await db.delete(menuImportItems).where(eq(menuImportItems.importId, params.importId));

    const stagedRows: Array<typeof menuImportItems.$inferInsert> = [];

    for (let idx = 0; idx < extracted.length; idx++) {
      const item = extracted[idx];
      const normName = normalizeName(item.name);

      let matched: typeof menuItems.$inferSelect | undefined;
      let duplicateType: 'none' | 'exact' | 'similar_name' | 'price_diff' | 'portion_diff' | 'variant_diff' = 'none';
      let bestSim = 0;

      for (const ex of existingItems) {
        const exNorm = normalizeName(ex.name);
        if (exNorm === normName && normName.length > 0) {
          matched = ex;
          if (item.price !== null && Math.abs(ex.price - item.price) > 0.01) {
            duplicateType = 'price_diff';
          } else if (
            item.portionSize &&
            ex.portionSize &&
            normalizeName(item.portionSize) !== normalizeName(ex.portionSize)
          ) {
            duplicateType = 'portion_diff';
          } else if (
            item.variants.length > 0 &&
            JSON.stringify(item.variants) !== ex.variantsJson
          ) {
            duplicateType = 'variant_diff';
          } else {
            duplicateType = 'exact';
          }
          break;
        }
        const sim = diceSimilarity(item.name, ex.name);
        if (sim >= 0.72 && sim > bestSim) {
          bestSim = sim;
          matched = ex;
          duplicateType = 'similar_name';
        }
      }

      let validationStatus: 'valid' | 'needs_review' | 'duplicate' | 'failed' = 'valid';
      const notes: string[] = [];
      let resolution: 'publish_new' | 'update_existing' | 'keep_separate' | 'skip' = 'publish_new';
      let isSelected = true;

      if (!item.name) {
        validationStatus = 'failed';
        notes.push('Missing item name');
        isSelected = false;
        failedCount++;
      } else if (item.price === null || !Number.isFinite(item.price) || item.price <= 0) {
        validationStatus = 'needs_review';
        notes.push('Price missing — enter price before publishing');
        isSelected = false;
        reviewRequiredCount++;
      } else if (duplicateType !== 'none' && matched) {
        validationStatus = 'duplicate';
        duplicateCount++;
        if (duplicateType === 'exact') {
          notes.push(`Exact match with existing "${matched.name}"`);
          resolution = 'skip';
          isSelected = false;
        } else if (duplicateType === 'price_diff') {
          notes.push(`Price differs from existing "${matched.name}" (${matched.price})`);
          resolution = 'update_existing';
          isSelected = true;
        } else if (duplicateType === 'portion_diff') {
          notes.push(`Portion differs from "${matched.name}" (${matched.portionSize || 'standard'})`);
          resolution = 'keep_separate';
          isSelected = true;
        } else if (duplicateType === 'variant_diff') {
          notes.push(`Variants differ from existing "${matched.name}"`);
          resolution = 'update_existing';
          isSelected = true;
        } else {
          notes.push(`Similar to existing "${matched.name}"`);
          resolution = 'keep_separate';
          isSelected = true;
        }
      }

      stagedRows.push({
        importId: params.importId,
        cafeId: params.cafeId,
        rowIndex: item.rowIndex || idx + 1,
        rawText: item.rawText.slice(0, 1000),
        name: item.name,
        description: item.description,
        price: item.price,
        category: item.category || 'Uncategorized',
        subcategory: item.subcategory,
        dietaryType: item.dietaryType,
        portionSize: item.portionSize,
        variantsJson: JSON.stringify(item.variants),
        addonsJson: JSON.stringify(item.addons),
        customizationsJson: JSON.stringify(item.customizations),
        allergens: item.allergens,
        isAvailable: item.isAvailable,
        validationStatus,
        validationNotes: notes.join(' · '),
        duplicateType,
        matchedMenuItemId: matched?.id ?? null,
        resolution,
        isSelected,
      });
    }

    // Batch insert staged rows in chunks of 100
    for (let i = 0; i < stagedRows.length; i += 100) {
      await db.insert(menuImportItems).values(stagedRows.slice(i, i + 100));
    }

    await updateJob({
      status: 'ready_for_review',
      progressPercent: 100,
      totalItems: stagedRows.length,
      extractedCount: stagedRows.length,
      reviewRequiredCount,
      duplicateCount,
      failedCount,
      extractionEngine: engine,
    });
  } catch (error) {
    console.error(`Menu import job ${params.importId} failed:`, error);
    await updateJob({
      status: 'failed',
      progressPercent: 100,
      errorMessage: error instanceof Error ? error.message : 'Menu extraction failed.',
    });
  }
}

export async function publishMenuImportTransaction(params: {
  importId: number;
  cafeId: number;
  organizationId: number;
  userId: number;
  actorName: string;
  actorRole: string;
}): Promise<{ publishedCount: number; updatedCount: number; skippedCount: number; menuVersion: number }> {
  const [importJob] = await db
    .select()
    .from(menuImports)
    .where(and(eq(menuImports.id, params.importId), eq(menuImports.cafeId, params.cafeId)))
    .limit(1);

  if (!importJob) {
    throw new Error('Menu import batch not found.');
  }

  const staged = await db
    .select()
    .from(menuImportItems)
    .where(eq(menuImportItems.importId, params.importId));

  const toPublish = staged.filter(
    (r) => r.isSelected && r.resolution !== 'skip' && r.name.trim() && r.price && r.price > 0
  );

  if (toPublish.length === 0) {
    throw new Error('No valid selected items to publish. Ensure selected rows have a dish name and positive price.');
  }

  // Enforce plan menu item limit on net new items
  const entitlements = await getOrganizationEntitlements(params.organizationId, params.cafeId);
  const netNewCount = toPublish.filter((r) => r.resolution !== 'update_existing').length;
  if (
    entitlements.plan.maxMenuItems > 0 &&
    entitlements.usage.menuItemsUsed + netNewCount > entitlements.plan.maxMenuItems
  ) {
    throw new Error(
      `Publishing ${netNewCount} new item(s) exceeds your ${entitlements.plan.name} plan limit of ${entitlements.plan.maxMenuItems} menu items (${entitlements.usage.menuItemsUsed} currently active).`
    );
  }

  const result = await db.transaction(async (tx) => {
    const existingCats = await tx
      .select()
      .from(menuCategories)
      .where(eq(menuCategories.cafeId, params.cafeId));
    const catMap = new Map(existingCats.map((c) => [c.name.trim().toLowerCase(), c.id]));

    const existingMenu = await tx
      .select()
      .from(menuItems)
      .where(eq(menuItems.cafeId, params.cafeId));
    const existingKeySet = new Set(
      existingMenu.map((m) => `${normalizeName(m.name)}::${normalizeName(m.portionSize)}::${m.price}`)
    );

    let publishedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    let categoriesCreated = 0;

    for (const row of staged) {
      if (!row.isSelected || row.resolution === 'skip' || !row.name.trim() || !row.price || row.price <= 0) {
        skippedCount++;
        continue;
      }

      const catKey = (row.category || 'Uncategorized').trim().toLowerCase();
      let categoryId = catMap.get(catKey);
      if (!categoryId) {
        const [newCat] = await tx
          .insert(menuCategories)
          .values({
            cafeId: params.cafeId,
            name: (row.category || 'Uncategorized').trim(),
            sortOrder: catMap.size + 1,
            isActive: true,
          })
          .returning();
        categoryId = newCat.id;
        catMap.set(catKey, categoryId);
        categoriesCreated++;
      }

      if (row.resolution === 'update_existing' && row.matchedMenuItemId) {
        await tx
          .update(menuItems)
          .set({
            categoryId,
            name: row.name.trim(),
            description: row.description,
            price: row.price,
            dietaryType: row.dietaryType,
            subcategory: row.subcategory,
            portionSize: row.portionSize,
            variantsJson: row.variantsJson,
            addonsJson: row.addonsJson,
            customizationsJson: row.customizationsJson,
            allergens: row.allergens,
            isAvailable: row.isAvailable ?? true,
            sourceImportId: params.importId,
            updatedAt: new Date(),
          })
          .where(and(eq(menuItems.id, row.matchedMenuItemId), eq(menuItems.cafeId, params.cafeId)));

        await tx
          .update(menuImportItems)
          .set({ publishedMenuItemId: row.matchedMenuItemId })
          .where(eq(menuImportItems.id, row.id));
        updatedCount++;
      } else {
        const dedupeKey = `${normalizeName(row.name)}::${normalizeName(row.portionSize)}::${row.price}`;
        if (row.resolution !== 'keep_separate' && existingKeySet.has(dedupeKey)) {
          skippedCount++;
          continue;
        }
        existingKeySet.add(dedupeKey);

        const [created] = await tx
          .insert(menuItems)
          .values({
            cafeId: params.cafeId,
            categoryId,
            name: row.name.trim(),
            description: row.description,
            price: row.price,
            dietaryType: row.dietaryType,
            subcategory: row.subcategory,
            portionSize: row.portionSize,
            variantsJson: row.variantsJson,
            addonsJson: row.addonsJson,
            customizationsJson: row.customizationsJson,
            allergens: row.allergens,
            isAvailable: row.isAvailable ?? true,
            sourceImportId: params.importId,
            prepTimeMinutes: 10,
          })
          .returning();

        await tx
          .update(menuImportItems)
          .set({ publishedMenuItemId: created.id })
          .where(eq(menuImportItems.id, row.id));
        publishedCount++;
      }
    }

    const [updatedCafe] = await tx
      .update(cafes)
      .set({
        menuVersion: sql`${cafes.menuVersion} + 1`,
        menuUpdatedAt: new Date(),
      })
      .where(eq(cafes.id, params.cafeId))
      .returning({ menuVersion: cafes.menuVersion, name: cafes.name });

    await tx
      .update(menuImports)
      .set({
        status: 'published',
        publishedCount: publishedCount + updatedCount,
        publishedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(menuImports.id, params.importId));

    await tx.insert(notifications).values({
      organizationId: params.organizationId,
      cafeId: params.cafeId,
      type: 'menu_import',
      severity: 'info',
      title: `Menu Import Published — ${publishedCount + updatedCount} items synced`,
      message: `${publishedCount} new and ${updatedCount} updated dish(es) from "${importJob.fileName}" are now live on ${updatedCafe?.name || 'QR'} menus.`,
      isRead: false,
    });

    await tx.insert(staffActivityLogs).values({
      cafeId: params.cafeId,
      userId: params.userId,
      actorName: params.actorName,
      actorRole: params.actorRole,
      action: 'MENU_IMPORT_PUBLISHED',
      details: `Published ${publishedCount} new & updated ${updatedCount} items from ${importJob.fileName}`,
    });

    return {
      publishedCount,
      updatedCount,
      skippedCount,
      categoriesCreated,
      created: publishedCount,
      updated: updatedCount,
      menuVersion: updatedCafe?.menuVersion ?? 1,
    };
  });

  return result;
}
