import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { cafes, organizations, platformAdmins, users } from '../db/schema.ts';
import { ensureSeedData } from '../db/seed.ts';

export type StaffRole = 'owner' | 'manager' | 'kitchen' | 'waiter';
export type FounderRole = 'founder' | 'platform_admin' | 'finance_reviewer';

export interface AuthUserContext {
  id: number;
  uid: string | null;
  organizationId: number;
  cafeId: number;
  cafeSlug: string;
  cafeName: string;
  currency: string;
  name: string;
  email: string;
  role: StaffRole;
  isSuspended: boolean;
  suspensionReason: string | null;
  authSource: 'bearer' | 'session';
}

export interface FounderAdminContext {
  id: number;
  uid: string | null;
  email: string;
  name: string;
  role: FounderRole;
  authSource: 'bearer' | 'session';
}

export interface AuthedRequest extends Request {
  authUser?: AuthUserContext;
  founderAdmin?: FounderAdminContext;
  firebaseDecoded?: {
    uid: string;
    email?: string;
    name?: string;
  };
}

function isMutatingMethod(method: string): boolean {
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase());
}

export function verifySameOriginForCookieSession(req: Request): boolean {
  const host = req.get('host');
  if (!host) return false;
  const origin = req.get('origin');
  const referer = req.get('referer');

  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  if (referer) {
    try {
      return new URL(referer).host === host;
    } catch {
      return false;
    }
  }
  return true;
}

async function resolveUserContext(
  userRow: typeof users.$inferSelect,
  authSource: 'bearer' | 'session'
): Promise<AuthUserContext | null> {
  if (!userRow.isActive) return null;

  const [cafe] = await db
    .select()
    .from(cafes)
    .where(eq(cafes.id, userRow.cafeId))
    .limit(1);

  if (!cafe) return null;

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, userRow.organizationId))
    .limit(1);

  if (!org) return null;

  return {
    id: userRow.id,
    uid: userRow.uid,
    organizationId: userRow.organizationId,
    cafeId: cafe.id,
    cafeSlug: cafe.slug,
    cafeName: cafe.name,
    currency: cafe.currency,
    name: userRow.name,
    email: userRow.email,
    role: userRow.role as StaffRole,
    isSuspended: org.isSuspended,
    suspensionReason: org.suspensionReason ?? null,
    authSource,
  };
}

export async function requireApiAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await ensureSeedData();

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      if (!token) {
        res.status(401).json({ error: 'Unauthorized: Empty token' });
        return;
      }

      const decoded = await adminAuth.verifyIdToken(token);
      req.firebaseDecoded = {
        uid: decoded.uid,
        email: decoded.email,
        name: typeof decoded.name === 'string' ? decoded.name : undefined,
      };

      let [userRow] = await db
        .select()
        .from(users)
        .where(eq(users.uid, decoded.uid))
        .limit(1);

      if (!userRow && decoded.email) {
        const normalizedEmail = decoded.email.trim().toLowerCase();
        const [byEmail] = await db
          .select()
          .from(users)
          .where(eq(users.email, normalizedEmail))
          .limit(1);
        if (byEmail) {
          const [updated] = await db
            .update(users)
            .set({ uid: decoded.uid, lastLoginAt: new Date() })
            .where(eq(users.id, byEmail.id))
            .returning();
          userRow = updated;
        }
      }

      if (!userRow) {
        res.status(403).json({
          error: 'Workspace onboarding required',
          needsOnboarding: true,
          email: decoded.email ?? '',
          name: decoded.name ?? '',
        });
        return;
      }

      const ctx = await resolveUserContext(userRow, 'bearer');
      if (!ctx) {
        res.status(403).json({ error: 'Account or café workspace is inactive.' });
        return;
      }

      req.authUser = ctx;
      next();
      return;
    }

    if (isMutatingMethod(req.method) && !verifySameOriginForCookieSession(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }

    const sessionUserId = req.session.user_id ?? req.session.staff_user_id;
    if (!sessionUserId) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const [userRow] = await db
      .select()
      .from(users)
      .where(eq(users.id, sessionUserId))
      .limit(1);

    if (!userRow) {
      res.status(401).json({ error: 'Session expired. Please sign in again.' });
      return;
    }

    const ctx = await resolveUserContext(userRow, 'session');
    if (!ctx) {
      res.status(403).json({ error: 'Account is deactivated.' });
      return;
    }

    req.authUser = ctx;
    next();
  } catch (error) {
    console.error('Auth verification failed:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid credentials' });
  }
}

export function requireRoles(...allowed: StaffRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (req.authUser.isSuspended && !req.path.startsWith('/api/subscription') && !req.path.startsWith('/api/payments')) {
      res.status(403).json({
        error: req.authUser.suspensionReason
          ? `Workspace suspended: ${req.authUser.suspensionReason}`
          : 'This café workspace is currently suspended. Contact Dineli support.',
      });
      return;
    }
    if (!allowed.includes(req.authUser.role)) {
      res.status(403).json({
        error: `Access denied for role "${req.authUser.role}". Required: ${allowed.join(' or ')}.`,
      });
      return;
    }
    next();
  };
}

export async function requireFounderAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await ensureSeedData();

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      if (!token) {
        res.status(401).json({ error: 'Unauthorized: Empty token' });
        return;
      }

      const decoded = await adminAuth.verifyIdToken(token);
      const email = (decoded.email ?? '').trim().toLowerCase();
      if (!email) {
        res.status(403).json({ error: 'Founder admin verification requires an email claim.' });
        return;
      }

      let [admin] = await db
        .select()
        .from(platformAdmins)
        .where(eq(platformAdmins.uid, decoded.uid))
        .limit(1);

      if (!admin) {
        const [byEmail] = await db
          .select()
          .from(platformAdmins)
          .where(eq(platformAdmins.email, email))
          .limit(1);
        if (byEmail) {
          const [updated] = await db
            .update(platformAdmins)
            .set({ uid: decoded.uid, lastLoginAt: new Date() })
            .where(eq(platformAdmins.id, byEmail.id))
            .returning();
          admin = updated;
        }
      }

      if (!admin || !admin.isActive) {
        res.status(403).json({ error: 'Access restricted to authorized Dineli platform administrators.' });
        return;
      }

      req.founderAdmin = {
        id: admin.id,
        uid: admin.uid,
        email: admin.email,
        name: admin.name,
        role: admin.role as FounderRole,
        authSource: 'bearer',
      };
      next();
      return;
    }

    if (isMutatingMethod(req.method) && !verifySameOriginForCookieSession(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }

    const founderId = req.session.founder_admin_id;
    if (!founderId) {
      res.status(401).json({ error: 'Founder authentication required.' });
      return;
    }

    const [admin] = await db
      .select()
      .from(platformAdmins)
      .where(eq(platformAdmins.id, founderId))
      .limit(1);

    if (!admin || !admin.isActive) {
      res.status(403).json({ error: 'Founder admin account is inactive.' });
      return;
    }

    req.founderAdmin = {
      id: admin.id,
      uid: admin.uid,
      email: admin.email,
      name: admin.name,
      role: admin.role as FounderRole,
      authSource: 'session',
    };
    next();
  } catch (error) {
    console.error('Founder auth verification failed:', error);
    res.status(401).json({ error: 'Unauthorized: Founder credentials invalid.' });
  }
}

export async function resolveTargetCafeId(
  authUser: AuthUserContext,
  requestedCafeIdRaw?: unknown
): Promise<{ cafe: typeof cafes.$inferSelect; org: typeof organizations.$inferSelect } | null> {
  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, authUser.organizationId))
    .limit(1);

  if (!org) return null;

  const requestedId = Number(requestedCafeIdRaw);
  const targetId =
    authUser.role === 'owner' && Number.isFinite(requestedId) && requestedId > 0
      ? requestedId
      : authUser.cafeId;

  const [cafe] = await db
    .select()
    .from(cafes)
    .where(eq(cafes.id, targetId))
    .limit(1);

  if (!cafe || cafe.organizationId !== authUser.organizationId) {
    return null;
  }

  return { cafe, org };
}
