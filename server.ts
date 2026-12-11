import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import session from 'express-session';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import QRCode from 'qrcode';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';

import './src/types.ts';
import { db } from './src/db/index.ts';
import {
  cafes,
  cafeTables,
  menuCategories,
  menuItems,
  notifications,
  orderItems,
  orders,
  organizations,
  staffActivityLogs,
  users,
} from './src/db/schema.ts';
import { ensureSeedData } from './src/db/seed.ts';
import { apiRouter } from './src/routes/api.ts';
import { menuImportRouter } from './src/routes/menuImport.ts';
import { paymentsRouter } from './src/routes/payments.ts';
import { founderRouter } from './src/routes/founder.ts';
import { getOrganizationEntitlements, resolvePublicBaseUrl } from './src/services/entitlements.ts';

function parseJsonArray<T = Record<string, unknown>>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const HOST = '0.0.0.0';
const SECRET_KEY = process.env['SECRET_KEY'] || crypto.randomBytes(32).toString('hex');
const IS_PROD = process.env['NODE_ENV'] === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));

  app.use('/static', express.static(path.join(__dirname, 'static')));
  app.use('/assets/images', express.static(path.join(__dirname, 'src/assets/images')));
  app.use(express.urlencoded({ extended: true }));
  app.use(
    express.json({
      limit: '10mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  app.use(
    session({
      secret: SECRET_KEY,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        maxAge: 1000 * 60 * 60 * 8,
      },
    })
  );

  app.use((req: Request, _res: Response, next: NextFunction) => {
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    if (req.session) {
      req.session.cookie.sameSite = isHttps ? 'none' : 'lax';
      req.session.cookie.secure = isHttps;
    }
    next();
  });

  // Legacy single-cafe HTML routes disabled cleanly as in original repo
  app.use((req: Request, res: Response, next: NextFunction) => {
    const reqPath = req.path;
    const legacyExact = new Set(['/menu', '/login', '/logout', '/kitchen', '/admin']);
    const legacyPrefixes = ['/qr/'];
    if (legacyExact.has(reqPath) || legacyPrefixes.some((p) => reqPath.startsWith(p))) {
      res.redirect('/owner/login');
      return;
    }
    next();
  });

  // Mount full SaaS API routers
  app.use(apiRouter);
  app.use(menuImportRouter);
  app.use(paymentsRouter);
  app.use(founderRouter);

  // =========================================================================
  // Multi-Cafe Staff Login / Logout & Live Kitchen Display (EJS + Cloud SQL)
  // =========================================================================
  async function cafeStaffRequired(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      await ensureSeedData();
      const cafeSlug = String(req.params.cafe_slug ?? '');
      const staffId = req.session.staff_user_id ?? req.session.user_id;
      const sessionCafeId = req.session.staff_cafe_id ?? req.session.cafe_id;
      const sessionCafeSlug = req.session.staff_cafe_slug ?? req.session.cafe_slug;

      if (!staffId || !sessionCafeId || !sessionCafeSlug) {
        if (req.path.startsWith('/api/')) {
          res.status(401).json({ error: 'Staff login required' });
          return;
        }
        res.redirect(`/cafe/${encodeURIComponent(cafeSlug)}/staff/login`);
        return;
      }

      if (sessionCafeSlug !== cafeSlug) {
        if (req.path.startsWith('/api/')) {
          res.status(403).json({ error: 'Access denied: wrong café.' });
          return;
        }
        res.status(403).send('Access denied: wrong café.');
        return;
      }

      const [staff] = await db.select().from(users).where(eq(users.id, staffId)).limit(1);
      const [cafe] = await db.select().from(cafes).where(eq(cafes.id, sessionCafeId)).limit(1);

      if (!staff || !cafe || !staff.isActive || !cafe.isActive || cafe.slug !== cafeSlug) {
        if (req.path.startsWith('/api/')) {
          res.status(401).json({ error: 'Staff login required' });
          return;
        }
        res.redirect(`/cafe/${encodeURIComponent(cafeSlug)}/staff/login`);
        return;
      }

      next();
    } catch (error) {
      console.error('Staff guard error:', error);
      res.status(500).send('Unable to verify staff session.');
    }
  }

  app.get('/cafe/:cafe_slug/staff/logout', (req: Request, res: Response) => {
    const cafeSlug = String(req.params.cafe_slug ?? '');
    if (req.session.staff_cafe_slug === cafeSlug) {
      delete req.session.staff_user_id;
      delete req.session.staff_cafe_id;
      delete req.session.staff_cafe_slug;
      delete req.session.staff_name;
      delete req.session.staff_role;
    }
    res.redirect(`/cafe/${encodeURIComponent(cafeSlug)}/staff/login`);
  });

  app.get('/cafe/:cafe_slug/staff/login', async (req: Request, res: Response) => {
    try {
      await ensureSeedData();
      const cafeSlug = String(req.params.cafe_slug ?? '');
      const [cafe] = await db
        .select()
        .from(cafes)
        .where(and(eq(cafes.slug, cafeSlug), eq(cafes.isActive, true)))
        .limit(1);
      if (!cafe) {
        res.status(404).send('Café not found or inactive.');
        return;
      }
      res.render('southway_staff_login', {
        cafe_slug: cafeSlug,
        cafe_name: cafe.name,
        error: null,
      });
    } catch (error) {
      console.error('Staff login page error:', error);
      res.status(500).send('Unable to load staff login.');
    }
  });

  app.post('/cafe/:cafe_slug/staff/login', async (req: Request, res: Response) => {
    try {
      await ensureSeedData();
      const cafeSlug = String(req.params.cafe_slug ?? '');
      const email = String(req.body.email ?? '').trim().toLowerCase();
      const password = String(req.body.password ?? '');

      const [cafe] = await db
        .select()
        .from(cafes)
        .where(and(eq(cafes.slug, cafeSlug), eq(cafes.isActive, true)))
        .limit(1);
      if (!cafe) {
        res.status(404).send('Café not found or inactive.');
        return;
      }

      const [staff] = await db
        .select()
        .from(users)
        .where(and(eq(users.cafeId, cafe.id), eq(users.email, email)))
        .limit(1);

      if (staff && staff.isActive && staff.passwordHash && bcrypt.compareSync(password, staff.passwordHash)) {
        req.session.staff_user_id = staff.id;
        req.session.staff_cafe_id = cafe.id;
        req.session.staff_cafe_slug = cafe.slug;
        req.session.staff_name = staff.name;
        req.session.staff_role = staff.role;

        await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, staff.id));
        res.redirect(`/cafe/${encodeURIComponent(cafeSlug)}/kitchen`);
        return;
      }

      res.render('southway_staff_login', {
        cafe_slug: cafeSlug,
        cafe_name: cafe.name,
        error: 'Invalid email or password, or account is inactive.',
      });
    } catch (error) {
      console.error('Staff login submit error:', error);
      res.status(500).send('Unable to process login.');
    }
  });

  app.get('/cafe/:cafe_slug/kitchen', cafeStaffRequired, async (req: Request, res: Response) => {
    try {
      const cafeSlug = String(req.params.cafe_slug ?? '');
      const [cafe] = await db
        .select()
        .from(cafes)
        .where(and(eq(cafes.slug, cafeSlug), eq(cafes.isActive, true)))
        .limit(1);
      if (!cafe) {
        res.status(404).send('Café not found or inactive.');
        return;
      }
      res.render('kitchen', {
        cafe: cafe.name,
        currency: cafe.currency,
        cafe_slug: cafe.slug,
      });
    } catch (error) {
      console.error('Kitchen render error:', error);
      res.status(500).send('Unable to load kitchen display.');
    }
  });

  app.get(
    '/api/cafe/:cafe_slug/kitchen/orders',
    cafeStaffRequired,
    async (req: Request, res: Response) => {
      try {
        const cafeSlug = String(req.params.cafe_slug ?? '');
        const [cafe] = await db
          .select()
          .from(cafes)
          .where(and(eq(cafes.slug, cafeSlug), eq(cafes.isActive, true)))
          .limit(1);
        if (!cafe) {
          res.status(404).json({ error: 'Café not found' });
          return;
        }

        const [cafeOrders, tables] = await Promise.all([
          db
            .select()
            .from(orders)
            .where(
              and(
                eq(orders.cafeId, cafe.id),
                inArray(orders.status, ['new', 'preparing', 'ready'])
              )
            )
            .orderBy(asc(orders.createdAt)),
          db.select().from(cafeTables).where(eq(cafeTables.cafeId, cafe.id)),
        ]);

        const tableMap = new Map(tables.map((t) => [t.id, t]));
        const orderIds = cafeOrders.map((o) => o.id);
        const lines =
          orderIds.length > 0
            ? await db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds))
            : [];

        const result = cafeOrders.map((order) => {
          const table = order.tableId ? tableMap.get(order.tableId) : null;
          return {
            id: order.id,
            order_number: order.orderNumber,
            table: table ? table.tableNumber : 'Takeaway',
            customer_name: order.customerName || '',
            phone: order.customerPhone || '',
            note: order.notes || '',
            total: order.total,
            status: order.status,
            created_at: order.createdAt.toISOString(),
            items: lines
              .filter((l) => l.orderId === order.id)
              .map((l) => ({
                name: l.itemName,
                qty: l.quantity,
                note: l.itemNotes,
                unit_price: l.unitPrice,
                subtotal: l.subtotal,
              })),
          };
        });

        res.json(result);
      } catch (error) {
        console.error('Kitchen orders API error:', error);
        res.status(500).json({ error: 'Failed to load kitchen orders' });
      }
    }
  );

  app.post(
    '/api/cafe/:cafe_slug/kitchen/orders/:order_id/status',
    cafeStaffRequired,
    async (req: Request, res: Response) => {
      try {
        const orderId = Number(req.params.order_id);
        const newStatus = String(req.body?.status ?? '').trim().toLowerCase();
        const allowed = ['new', 'preparing', 'ready', 'served', 'cancelled'];
        if (!allowed.includes(newStatus)) {
          res.status(400).json({ success: false, error: 'Invalid order status' });
          return;
        }

        const cafeId = req.session.staff_cafe_id ?? req.session.cafe_id;
        const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
        if (!order || order.cafeId !== cafeId) {
          res.status(404).json({ success: false, error: 'Order not found' });
          return;
        }

        const updates: Partial<typeof orders.$inferInsert> = { status: newStatus };
        const now = new Date();
        if (newStatus === 'preparing' && !order.acceptedAt) updates.acceptedAt = now;
        if (newStatus === 'ready' && !order.readyAt) updates.readyAt = now;
        if (newStatus === 'served' && !order.servedAt) updates.servedAt = now;

        await db.update(orders).set(updates).where(eq(orders.id, orderId));

        await db.insert(staffActivityLogs).values({
          cafeId: order.cafeId,
          userId: req.session.staff_user_id ?? req.session.user_id ?? null,
          actorName: req.session.staff_name ?? req.session.user_name ?? 'Kitchen Staff',
          actorRole: req.session.staff_role ?? req.session.role ?? 'kitchen',
          action: `ORDER_${newStatus.toUpperCase()}`,
          details: `Kitchen display updated ${order.orderNumber} to ${newStatus}`,
        });

        res.json({
          success: true,
          message: 'Order status updated successfully',
          order_id: orderId,
          status: newStatus,
        });
      } catch (error) {
        console.error('Kitchen status error:', error);
        res.status(500).json({ success: false, error: 'Failed to update status' });
      }
    }
  );

  // =========================================================================
  // QR Code PNG Generation (Preserved URL pattern + Dynamic Production BASE_URL)
  // =========================================================================
  app.get('/cafe/:cafe_slug/owner/tables/qr/:table_id.png', async (req: Request, res: Response) => {
    try {
      await ensureSeedData();
      const cafeSlug = String(req.params.cafe_slug ?? '');
      const tableId = Number(req.params.table_id);

      const [cafe] = await db
        .select()
        .from(cafes)
        .where(and(eq(cafes.slug, cafeSlug), eq(cafes.isActive, true)))
        .limit(1);
      const [table] = await db
        .select()
        .from(cafeTables)
        .where(eq(cafeTables.id, tableId))
        .limit(1);

      if (!cafe || !table || table.cafeId !== cafe.id) {
        res.status(404).send('Table not found.');
        return;
      }

      const baseUrlInfo = await resolvePublicBaseUrl(req);
      const requestedSize = Number(req.query.size);
      const width =
        Number.isFinite(requestedSize) && requestedSize >= 200 && requestedSize <= 1400
          ? Math.round(requestedSize)
          : 480;

      const menuUrl = `${baseUrlInfo.baseUrl}/cafe/${encodeURIComponent(cafe.slug)}/menu?table=${encodeURIComponent(table.qrToken)}`;
      const pngBuffer = await QRCode.toBuffer(menuUrl, {
        type: 'png',
        width,
        margin: 2,
        color: { dark: '#241610', light: '#FAF6F0' },
      });

      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader(
        'Content-Disposition',
        `${req.query.download ? 'attachment' : 'inline'}; filename="${cafeSlug}-table-${table.tableNumber}-qr.png"`
      );
      res.send(pngBuffer);
    } catch (error) {
      console.error('QR generation error:', error);
      res.status(500).send('Unable to generate QR code.');
    }
  });

  // =========================================================================
  // Live QR Menu Synchronization Endpoint (Polled by Public QR Menu)
  // =========================================================================
  app.get('/api/cafe/:cafe_slug/menu-live', async (req: Request, res: Response) => {
    try {
      await ensureSeedData();
      const cafeSlug = String(req.params.cafe_slug ?? '');
      const [cafe] = await db
        .select()
        .from(cafes)
        .where(and(eq(cafes.slug, cafeSlug), eq(cafes.isActive, true)))
        .limit(1);

      if (!cafe) {
        res.status(404).json({ error: 'Café not found or inactive.' });
        return;
      }

      const [categories, items] = await Promise.all([
        db
          .select()
          .from(menuCategories)
          .where(and(eq(menuCategories.cafeId, cafe.id), eq(menuCategories.isActive, true)))
          .orderBy(asc(menuCategories.sortOrder), asc(menuCategories.name)),
        db
          .select()
          .from(menuItems)
          .where(and(eq(menuItems.cafeId, cafe.id), eq(menuItems.isAvailable, true)))
          .orderBy(desc(menuItems.isFeatured), desc(menuItems.isBestseller), asc(menuItems.name)),
      ]);

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        menuVersion: cafe.menuVersion,
        menuUpdatedAt: cafe.menuUpdatedAt.toISOString(),
        categories,
        items: items.map((i) => ({
          id: i.id,
          category_id: i.categoryId,
          subcategory: i.subcategory,
          name: i.name,
          description: i.description,
          price: i.price,
          portion_size: i.portionSize,
          variants: parseJsonArray<{ name: string; price?: number }>(i.variantsJson),
          addons: parseJsonArray<{ name: string; price?: number }>(i.addonsJson),
          customizations: parseJsonArray<string>(i.customizationsJson),
          allergens: i.allergens,
          image_url: i.imageUrl,
          dietary_type: i.dietaryType,
          prep_time_minutes: i.prepTimeMinutes,
          is_bestseller: i.isBestseller,
          is_featured: i.isFeatured,
        })),
      });
    } catch (error) {
      console.error('Live menu sync error:', error);
      res.status(500).json({ error: 'Unable to sync live menu.' });
    }
  });

  // =========================================================================
  // Public Customer QR Menu & Ordering (Preserved URL + Cloud SQL)
  // =========================================================================
  app.get('/cafe/:cafe_slug/menu', async (req: Request, res: Response) => {
    try {
      await ensureSeedData();
      const cafeSlug = String(req.params.cafe_slug ?? '');
      const [cafe] = await db
        .select()
        .from(cafes)
        .where(and(eq(cafes.slug, cafeSlug), eq(cafes.isActive, true)))
        .limit(1);

      if (!cafe) {
        res.status(404).send('Café not found or inactive.');
        return;
      }

      const tableToken = String(req.query.table ?? '').trim();
      if (!tableToken) {
        res.status(400).send('Please scan the QR code assigned to your table.');
        return;
      }

      const [table] = await db
        .select()
        .from(cafeTables)
        .where(
          and(
            eq(cafeTables.cafeId, cafe.id),
            eq(cafeTables.qrToken, tableToken),
            eq(cafeTables.isActive, true)
          )
        )
        .limit(1);

      if (!table) {
        res.status(404).send('Invalid or inactive table QR code.');
        return;
      }

      const [categories, items] = await Promise.all([
        db
          .select()
          .from(menuCategories)
          .where(and(eq(menuCategories.cafeId, cafe.id), eq(menuCategories.isActive, true)))
          .orderBy(asc(menuCategories.sortOrder), asc(menuCategories.name)),
        db
          .select()
          .from(menuItems)
          .where(and(eq(menuItems.cafeId, cafe.id), eq(menuItems.isAvailable, true)))
          .orderBy(desc(menuItems.isFeatured), desc(menuItems.isBestseller), asc(menuItems.name)),
      ]);

      res.setHeader('Cache-Control', 'no-store');
      res.render('customer_cafe_menu', {
        cafe,
        table: { ...table, table_number: table.tableNumber },
        categories,
        items: items.map((i) => ({
          ...i,
          category_id: i.categoryId,
          subcategory: i.subcategory,
          portion_size: i.portionSize,
          variants: parseJsonArray<{ name: string; price?: number }>(i.variantsJson),
          addons: parseJsonArray<{ name: string; price?: number }>(i.addonsJson),
          customizations: parseJsonArray<string>(i.customizationsJson),
          allergens: i.allergens,
          image_url: i.imageUrl,
          dietary_type: i.dietaryType,
          prep_time_minutes: i.prepTimeMinutes,
          is_bestseller: i.isBestseller,
          is_featured: i.isFeatured,
        })),
        menu_version: cafe.menuVersion,
        table_token: tableToken,
      });
    } catch (error) {
      console.error('Customer menu render error:', error);
      res.status(500).send('Unable to load café menu.');
    }
  });

  app.post('/api/cafe/:cafe_slug/orders', async (req: Request, res: Response) => {
    try {
      await ensureSeedData();
      const cafeSlug = String(req.params.cafe_slug ?? '');
      const data = req.body ?? {};
      const tableToken = String(data.table_token ?? '').trim();
      const customerName = String(data.customer_name ?? '').trim();
      const customerPhone = String(data.customer_phone || data.phone || '').trim();
      const notes = String(data.notes ?? '').trim();
      const cartItems = data.items;

      if (!tableToken) {
        res.status(400).json({ error: 'Missing table token' });
        return;
      }
      if (!Array.isArray(cartItems) || cartItems.length === 0 || cartItems.length > 50) {
        res.status(400).json({ error: 'Your cart is empty or exceeds item limit' });
        return;
      }

      const [cafe] = await db
        .select()
        .from(cafes)
        .where(and(eq(cafes.slug, cafeSlug), eq(cafes.isActive, true)))
        .limit(1);
      if (!cafe) {
        res.status(404).json({ error: 'Café not found' });
        return;
      }

      const [org] = await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, cafe.organizationId))
        .limit(1);
      const entitlements = await getOrganizationEntitlements(cafe.organizationId, cafe.id);
      if (org?.isSuspended || !entitlements.isAllowedOperational) {
        res.status(403).json({
          error: 'This café is temporarily offline while its Dineli subscription is pending renewal.',
        });
        return;
      }

      const [table] = await db
        .select()
        .from(cafeTables)
        .where(
          and(
            eq(cafeTables.cafeId, cafe.id),
            eq(cafeTables.qrToken, tableToken),
            eq(cafeTables.isActive, true)
          )
        )
        .limit(1);
      if (!table) {
        res.status(404).json({ error: 'Invalid or inactive table QR code' });
        return;
      }

      const availableItems = await db
        .select()
        .from(menuItems)
        .where(and(eq(menuItems.cafeId, cafe.id), eq(menuItems.isAvailable, true)));
      const itemMap = new Map(availableItems.map((i) => [i.id, i]));

      const validatedLines: Array<{
        menuItemId: number;
        itemName: string;
        quantity: number;
        unitPrice: number;
        subtotal: number;
        itemNotes: string;
      }> = [];
      let total = 0;

      for (const c of cartItems) {
        const itemId = Number.parseInt(String(c?.item_id), 10);
        const quantity = Number.parseInt(String(c?.quantity), 10);
        if (!Number.isFinite(itemId) || !Number.isFinite(quantity) || quantity < 1 || quantity > 50) {
          res.status(400).json({ error: 'Invalid item or quantity' });
          return;
        }
        const mi = itemMap.get(itemId);
        if (!mi) {
          res.status(400).json({ error: 'One or more menu items are unavailable' });
          return;
        }

        // Compute verified price strictly from database variant / add-on definitions
        let unitPrice = mi.price;
        const lineNotes: string[] = [];
        const variants = parseJsonArray<{ name?: string; price?: number }>(mi.variantsJson);
        const addons = parseJsonArray<{ name?: string; price?: number }>(mi.addonsJson);

        const reqVariant = typeof c?.variant === 'string' ? c.variant.trim() : '';
        if (reqVariant) {
          const matchedVariant = variants.find(
            (v) => String(v.name ?? '').trim().toLowerCase() === reqVariant.toLowerCase()
          );
          if (matchedVariant) {
            if (typeof matchedVariant.price === 'number' && matchedVariant.price > 0) {
              unitPrice = matchedVariant.price;
            }
            lineNotes.push(String(matchedVariant.name).trim());
          }
        }

        if (Array.isArray(c?.addons)) {
          for (const rawAddon of c.addons) {
            const addonName = String(rawAddon ?? '').trim();
            if (!addonName) continue;
            const matchedAddon = addons.find(
              (a) => String(a.name ?? '').trim().toLowerCase() === addonName.toLowerCase()
            );
            if (matchedAddon) {
              const addonPrice =
                typeof matchedAddon.price === 'number' && matchedAddon.price > 0
                  ? matchedAddon.price
                  : 0;
              unitPrice += addonPrice;
              lineNotes.push(`+${String(matchedAddon.name).trim()}`);
            }
          }
        }

        const subtotal = unitPrice * quantity;
        total += subtotal;
        validatedLines.push({
          menuItemId: mi.id,
          itemName: mi.name,
          quantity,
          unitPrice,
          subtotal,
          itemNotes: lineNotes.join(' · '),
        });
      }

      const orderNumber = 'ORD-' + crypto.randomBytes(3).toString('hex').toUpperCase();
      const [order] = await db
        .insert(orders)
        .values({
          cafeId: cafe.id,
          tableId: table.id,
          orderNumber,
          customerName,
          customerPhone,
          notes,
          total,
          status: 'new',
        })
        .returning();

      await db.insert(orderItems).values(
        validatedLines.map((l) => ({
          orderId: order.id,
          cafeId: cafe.id,
          menuItemId: l.menuItemId,
          itemName: l.itemName,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          subtotal: l.subtotal,
          itemNotes: l.itemNotes,
        }))
      );

      await db.insert(notifications).values({
        organizationId: cafe.organizationId,
        cafeId: cafe.id,
        type: 'new_order',
        severity: 'info',
        title: `New QR Order — Table ${table.tableNumber}`,
        message: `${orderNumber} (${cafe.currency}${total.toFixed(0)}) placed by ${customerName || 'Guest'}.`,
        isRead: false,
      });

      res.status(201).json({
        success: true,
        message: 'Order placed successfully!',
        order_id: order.id,
        order_number: order.orderNumber,
        table_number: table.tableNumber,
        total,
      });
    } catch (error) {
      console.error('Place order error:', error);
      res.status(500).json({ error: 'Failed to place order.' });
    }
  });

  app.get('/api/cafe/:cafe_slug/orders/:order_id', async (req: Request, res: Response) => {
    try {
      await ensureSeedData();
      const cafeSlug = String(req.params.cafe_slug ?? '');
      const orderId = Number(req.params.order_id);

      const [cafe] = await db
        .select()
        .from(cafes)
        .where(and(eq(cafes.slug, cafeSlug), eq(cafes.isActive, true)))
        .limit(1);
      if (!cafe) {
        res.status(404).json({ error: 'Café not found' });
        return;
      }

      const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
      if (!order || order.cafeId !== cafe.id) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      res.json({
        id: order.id,
        order_number: order.orderNumber,
        status: order.status,
        total: order.total,
        created_at: order.createdAt.toISOString(),
        cafe_name: cafe.name,
      });
    } catch (error) {
      console.error('Order status fetch error:', error);
      res.status(500).json({ error: 'Failed to fetch order status' });
    }
  });

  // =========================================================================
  // React + Vite SaaS Frontend (Dev Middleware or Production Static)
  // =========================================================================
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });
    app.use(vite.middlewares);

    app.use(async (req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path.startsWith('/cafe/')) {
        next();
        return;
      }
      try {
        const template = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf-8');
        const html = await vite.transformIndexHtml(req.originalUrl, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`Dineli server running on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
