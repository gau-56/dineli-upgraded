import express from 'express';
import type { Response } from 'express';
import multer from 'multer';
import path from 'node:path';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { menuImportItems, menuImports, menuItems } from '../db/schema.ts';
import {
  requireApiAuth,
  requireRoles,
  resolveTargetCafeId,
  type AuthedRequest,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { getOrganizationEntitlements } from '../services/entitlements.ts';
import {
  cacheImportBuffer,
  getCachedImportBuffer,
  processMenuImportJob,
  publishMenuImportTransaction,
} from '../services/menuImport.ts';

const maxImportMb = Math.max(5, Math.min(50, Number(process.env['MAX_MENU_IMPORT_MB']) || 15));

const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxImportMb * 1024 * 1024 },
});

const importLimiter = createRateLimiter({
  name: 'menu-import',
  windowMs: 60 * 1000,
  maxRequests: 25,
});

function detectImportFileType(
  originalname: string,
  mimetype: string,
  buf: Buffer
): { fileType: 'pdf' | 'xlsx' | 'csv' | 'image'; cleanMime: string } | null {
  const ext = path.extname(originalname).toLowerCase();

  // Magic-byte verified PDF
  if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === '%PDF') {
    return { fileType: 'pdf', cleanMime: 'application/pdf' };
  }
  // Magic-byte verified PNG/JPG/WEBP
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { fileType: 'image', cleanMime: 'image/png' };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { fileType: 'image', cleanMime: 'image/jpeg' };
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { fileType: 'image', cleanMime: 'image/webp' };
  }
  // XLSX is a ZIP archive starting with PK\x03\x04
  if (ext === '.xlsx' && buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b) {
    return {
      fileType: 'xlsx',
      cleanMime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }
  // CSV text
  if (
    ext === '.csv' ||
    mimetype === 'text/csv' ||
    mimetype === 'application/csv' ||
    (ext === '.txt' && mimetype.startsWith('text/'))
  ) {
    return { fileType: 'csv', cleanMime: 'text/csv' };
  }

  return null;
}

function serializeImportJob(job: typeof menuImports.$inferSelect) {
  return {
    ...job,
    validItems: Math.max(0, job.extractedCount - job.reviewRequiredCount - job.failedCount),
    reviewItems: job.reviewRequiredCount,
    duplicateItems: job.duplicateCount,
    failedItems: job.failedCount,
    publishedItems: job.publishedCount,
    skippedItems: Math.max(0, job.totalItems - job.publishedCount),
  };
}

export const menuImportRouter = express.Router();

menuImportRouter.get(
  '/api/menu-imports',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.query.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }

      const history = await db
        .select()
        .from(menuImports)
        .where(eq(menuImports.cafeId, target.cafe.id))
        .orderBy(desc(menuImports.createdAt))
        .limit(30);

      res.json({
        maxFileSizeMb: maxImportMb,
        imports: history.map(serializeImportJob),
      });
    } catch (error) {
      console.error('Menu imports list error:', error);
      res.status(500).json({ error: 'Failed to load import history.' });
    }
  }
);

menuImportRouter.get(
  '/api/menu-imports/:id',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const importId = Number(req.params.id);
      const [job] = await db
        .select()
        .from(menuImports)
        .where(eq(menuImports.id, importId))
        .limit(1);

      if (!job) {
        res.status(404).json({ error: 'Import batch not found.' });
        return;
      }

      const target = await resolveTargetCafeId(req.authUser!, job.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }

      const items = await db
        .select()
        .from(menuImportItems)
        .where(eq(menuImportItems.importId, importId))
        .orderBy(asc(menuImportItems.rowIndex), asc(menuImportItems.id));

      const matchedIds = Array.from(
        new Set(
          items
            .map((r) => r.matchedMenuItemId)
            .filter((id): id is number => typeof id === 'number' && id > 0)
        )
      );
      const matchedRows =
        matchedIds.length > 0
          ? await db
              .select({ id: menuItems.id, name: menuItems.name, price: menuItems.price })
              .from(menuItems)
              .where(inArray(menuItems.id, matchedIds))
          : [];
      const matchedMap = new Map(matchedRows.map((m) => [m.id, m]));

      res.json({
        import: serializeImportJob(job),
        items: items.map((r) => {
          const matched = r.matchedMenuItemId ? matchedMap.get(r.matchedMenuItemId) : undefined;
          return {
            ...r,
            validationMessage: r.validationNotes || null,
            duplicateStatus: r.duplicateType,
            matchedItemName: matched?.name ?? null,
            matchedItemPrice: matched?.price ?? null,
            variants: (() => {
              try {
                return JSON.parse(r.variantsJson);
              } catch {
                return [];
              }
            })(),
            addons: (() => {
              try {
                return JSON.parse(r.addonsJson);
              } catch {
                return [];
              }
            })(),
            customizations: (() => {
              try {
                return JSON.parse(r.customizationsJson);
              } catch {
                return [];
              }
            })(),
          };
        }),
      });
    } catch (error) {
      console.error('Menu import detail error:', error);
      res.status(500).json({ error: 'Failed to load import batch.' });
    }
  }
);

menuImportRouter.post(
  '/api/menu-imports/upload',
  importLimiter,
  requireApiAuth,
  requireRoles('owner', 'manager'),
  importUpload.single('file'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.body?.cafeId || req.query.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }

      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please select a PDF, Excel (.xlsx), CSV, or menu image file.' });
        return;
      }

      const detected = detectImportFileType(file.originalname, file.mimetype, file.buffer);
      if (!detected) {
        res.status(400).json({
          error: 'Unsupported or corrupted file format. Allowed: PDF, Excel (.xlsx), CSV, PNG, JPG, WEBP.',
        });
        return;
      }

      const entitlements = await getOrganizationEntitlements(target.org.id, target.cafe.id);
      if (!entitlements.isAllowedOperational) {
        res.status(403).json({
          error: 'An active or trialing subscription is required to import menus.',
        });
        return;
      }
      if ((detected.fileType === 'pdf' || detected.fileType === 'image') && !entitlements.plan.hasPdfImport) {
        res.status(403).json({
          error: `PDF and OCR menu extraction requires the Professional or Business plan (current: ${entitlements.plan.name}). CSV & manual bulk entry remain available.`,
          upgradeRequired: true,
        });
        return;
      }

      const [created] = await db
        .insert(menuImports)
        .values({
          organizationId: target.org.id,
          cafeId: target.cafe.id,
          uploadedByUserId: req.authUser!.id,
          fileName: file.originalname.slice(0, 180),
          fileType: detected.fileType,
          fileSizeBytes: file.size,
          status: 'queued',
          progressPercent: 5,
          rawPayloadText:
            detected.fileType === 'csv' ? file.buffer.toString('utf8').slice(0, 200000) : null,
        })
        .returning();

      cacheImportBuffer(created.id, file.buffer, detected.cleanMime);

      setImmediate(() => {
        processMenuImportJob({
          importId: created.id,
          cafeId: target.cafe.id,
          fileType: detected.fileType,
          buffer: file.buffer,
          mimeType: detected.cleanMime,
        }).catch((err) => console.error('Background menu import error:', err));
      });

      res.status(202).json({ import: serializeImportJob(created) });
    } catch (error) {
      console.error('Upload menu import error:', error);
      res.status(500).json({ error: 'Failed to queue menu import.' });
    }
  }
);

menuImportRouter.post(
  '/api/menu-imports/manual',
  importLimiter,
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const target = await resolveTargetCafeId(req.authUser!, req.body?.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Branch access denied.' });
        return;
      }

      const entitlements = await getOrganizationEntitlements(target.org.id, target.cafe.id);
      if (!entitlements.isAllowedOperational) {
        res.status(402).json({
          error: entitlements.trialInfo.isTrialExpired
            ? 'Your free trial has expired. Upgrade via Razorpay or Direct UPI to import menus.'
            : 'An active or trialing subscription is required to import menus.',
          subscriptionRequired: true,
          trialExpired: entitlements.trialInfo.isTrialExpired,
        });
        return;
      }

      const rawText = String(req.body?.rawText ?? '').trim();
      const batchName = String(req.body?.batchName ?? 'Manual Bulk Menu Entry').trim();
      if (!rawText) {
        res.status(400).json({ error: 'Please paste or enter menu items to extract.' });
        return;
      }

      const [created] = await db
        .insert(menuImports)
        .values({
          organizationId: target.org.id,
          cafeId: target.cafe.id,
          uploadedByUserId: req.authUser!.id,
          fileName: batchName.slice(0, 140),
          fileType: 'manual',
          fileSizeBytes: Buffer.byteLength(rawText, 'utf8'),
          status: 'queued',
          progressPercent: 5,
          rawPayloadText: rawText.slice(0, 200000),
        })
        .returning();

      setImmediate(() => {
        processMenuImportJob({
          importId: created.id,
          cafeId: target.cafe.id,
          fileType: 'manual',
          manualText: rawText,
        }).catch((err) => console.error('Manual bulk import error:', err));
      });

      res.status(202).json({ import: serializeImportJob(created) });
    } catch (error) {
      console.error('Manual import error:', error);
      res.status(500).json({ error: 'Failed to process bulk manual entry.' });
    }
  }
);

menuImportRouter.post(
  '/api/menu-imports/:id/retry',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const importId = Number(req.params.id);
      const [job] = await db
        .select()
        .from(menuImports)
        .where(eq(menuImports.id, importId))
        .limit(1);

      if (!job) {
        res.status(404).json({ error: 'Import batch not found.' });
        return;
      }

      const target = await resolveTargetCafeId(req.authUser!, job.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }

      const entitlements = await getOrganizationEntitlements(target.org.id, target.cafe.id);
      if (!entitlements.isAllowedOperational) {
        res.status(402).json({
          error: 'Your free trial or subscription has expired. Upgrade via Razorpay or Direct UPI.',
          subscriptionRequired: true,
        });
        return;
      }

      const cached = getCachedImportBuffer(importId);
      if (!cached && !job.rawPayloadText) {
        res.status(400).json({
          error: 'Original binary file expired from memory. Please re-upload the file to retry.',
        });
        return;
      }

      await db
        .update(menuImports)
        .set({ status: 'queued', progressPercent: 5, errorMessage: null, updatedAt: new Date() })
        .where(eq(menuImports.id, importId));

      setImmediate(() => {
        processMenuImportJob({
          importId,
          cafeId: target.cafe.id,
          fileType: job.fileType as 'pdf' | 'xlsx' | 'csv' | 'image' | 'manual',
          buffer: cached?.buffer,
          mimeType: cached?.mimeType,
          manualText: job.rawPayloadText ?? undefined,
        }).catch((err) => console.error('Retry menu import error:', err));
      });

      res.json({ success: true, status: 'queued' });
    } catch (error) {
      console.error('Retry menu import error:', error);
      res.status(500).json({ error: 'Failed to retry import.' });
    }
  }
);

menuImportRouter.patch(
  '/api/menu-imports/:id/items',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const importId = Number(req.params.id);
      const [job] = await db
        .select()
        .from(menuImports)
        .where(eq(menuImports.id, importId))
        .limit(1);

      if (!job) {
        res.status(404).json({ error: 'Import batch not found.' });
        return;
      }

      const target = await resolveTargetCafeId(req.authUser!, job.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }

      // Single item edit OR bulk action
      if (Array.isArray(req.body?.deleteIds) && req.body.deleteIds.length > 0) {
        const ids = req.body.deleteIds.map((x: unknown) => Number(x)).filter(Number.isFinite);
        if (ids.length > 0) {
          await db
            .delete(menuImportItems)
            .where(and(eq(menuImportItems.importId, importId), inArray(menuImportItems.id, ids)));
        }
      }

      if (Array.isArray(req.body?.updates)) {
        for (const u of req.body.updates) {
          const rowId = Number(u?.id);
          if (!Number.isFinite(rowId)) continue;
          const patch: Partial<typeof menuImportItems.$inferInsert> = {};
          if (u.name !== undefined) patch.name = String(u.name).trim();
          if (u.description !== undefined) patch.description = String(u.description).trim();
          if (u.category !== undefined) patch.category = String(u.category).trim() || 'Uncategorized';
          if (u.subcategory !== undefined) patch.subcategory = String(u.subcategory).trim();
          if (u.dietaryType !== undefined && ['veg', 'non_veg', 'vegan'].includes(u.dietaryType)) {
            patch.dietaryType = u.dietaryType;
          }
          if (u.portionSize !== undefined) patch.portionSize = String(u.portionSize).trim();
          if (u.allergens !== undefined) patch.allergens = String(u.allergens).trim();
          if (u.price !== undefined) {
            const p = u.price === null || u.price === '' ? null : Number(u.price);
            patch.price = p !== null && Number.isFinite(p) && p > 0 ? p : null;
          }
          if (u.isAvailable !== undefined) {
            patch.isAvailable = u.isAvailable === null ? null : Boolean(u.isAvailable);
          }
          if (
            u.resolution !== undefined &&
            ['publish_new', 'update_existing', 'keep_separate', 'skip'].includes(u.resolution)
          ) {
            patch.resolution = u.resolution;
          }
          if (u.isSelected !== undefined) patch.isSelected = Boolean(u.isSelected);
          if (u.variants !== undefined) patch.variantsJson = JSON.stringify(u.variants);

          if (patch.price && patch.price > 0 && (patch.name === undefined || patch.name.length > 0)) {
            patch.validationStatus = 'valid';
          }

          await db
            .update(menuImportItems)
            .set(patch)
            .where(and(eq(menuImportItems.id, rowId), eq(menuImportItems.importId, importId)));
        }
      }

      if (req.body?.bulkCategory && Array.isArray(req.body?.itemIds)) {
        const ids = req.body.itemIds.map((x: unknown) => Number(x)).filter(Number.isFinite);
        if (ids.length > 0) {
          await db
            .update(menuImportItems)
            .set({ category: String(req.body.bulkCategory).trim() || 'Uncategorized' })
            .where(and(eq(menuImportItems.importId, importId), inArray(menuImportItems.id, ids)));
        }
      }

      if (
        req.body?.bulkResolution &&
        ['publish_new', 'update_existing', 'keep_separate', 'skip'].includes(req.body.bulkResolution) &&
        Array.isArray(req.body?.itemIds)
      ) {
        const ids = req.body.itemIds.map((x: unknown) => Number(x)).filter(Number.isFinite);
        if (ids.length > 0) {
          await db
            .update(menuImportItems)
            .set({
              resolution: req.body.bulkResolution,
              isSelected: req.body.bulkResolution !== 'skip',
            })
            .where(and(eq(menuImportItems.importId, importId), inArray(menuImportItems.id, ids)));
        }
      }

      res.json({ success: true });
    } catch (error) {
      console.error('Menu import staged update error:', error);
      res.status(500).json({ error: 'Failed to update import preview items.' });
    }
  }
);

menuImportRouter.post(
  '/api/menu-imports/:id/publish',
  requireApiAuth,
  requireRoles('owner', 'manager'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const importId = Number(req.params.id);
      const [job] = await db
        .select()
        .from(menuImports)
        .where(eq(menuImports.id, importId))
        .limit(1);

      if (!job) {
        res.status(404).json({ error: 'Import batch not found.' });
        return;
      }

      const target = await resolveTargetCafeId(req.authUser!, job.cafeId);
      if (!target) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }

      const entitlements = await getOrganizationEntitlements(target.org.id, target.cafe.id);
      if (!entitlements.isAllowedOperational) {
        res.status(402).json({
          error: entitlements.trialInfo.isTrialExpired
            ? 'Your free trial has expired. Upgrade via Razorpay or Direct UPI to publish menu updates.'
            : 'An active or trialing subscription is required to publish imported menus.',
          subscriptionRequired: true,
          trialExpired: entitlements.trialInfo.isTrialExpired,
        });
        return;
      }

      const summary = await publishMenuImportTransaction({
        importId,
        cafeId: target.cafe.id,
        organizationId: target.org.id,
        userId: req.authUser!.id,
        actorName: req.authUser!.name,
        actorRole: req.authUser!.role,
      });

      res.json({ success: true, ...summary });
    } catch (error) {
      console.error('Publish menu import error:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to publish imported menu.',
      });
    }
  }
);
