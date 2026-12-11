import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { count, eq, or } from 'drizzle-orm';
import { db } from './index.ts';
import {
  billingHistory,
  cafes,
  cafeTables,
  customerFeedback,
  menuCategories,
  menuItems,
  notifications,
  orderItems,
  orders,
  organizations,
  platformAdmins,
  platformSettings,
  staffActivityLogs,
  subscriptionAuditLogs,
  subscriptionPlans,
  subscriptions,
  users,
} from './schema.ts';

let seedPromise: Promise<void> | null = null;
let seededConfirmed = false;

export function makeSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'cafe';
}

export async function generateUniqueCafeSlug(name: string): Promise<string> {
  const baseSlug = makeSlug(name);
  let candidate = baseSlug;
  let suffix = 2;

  while (true) {
    const existing = await db
      .select({ id: cafes.id })
      .from(cafes)
      .where(eq(cafes.slug, candidate))
      .limit(1);
    if (existing.length === 0) {
      return candidate;
    }
    candidate = `${baseSlug}-${suffix}`;
    suffix += 1;
  }
}

export async function generateUniqueOrgSlug(name: string): Promise<string> {
  const baseSlug = makeSlug(name);
  let candidate = baseSlug;
  let suffix = 2;

  while (true) {
    const existing = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, candidate))
      .limit(1);
    if (existing.length === 0) {
      return candidate;
    }
    candidate = `${baseSlug}-${suffix}`;
    suffix += 1;
  }
}

export const GENERATED_IMAGES = {
  hero: '/assets/images/cafe_hero_banner_1796992971844.jpg',
  cappuccino: '/assets/images/artisan_cappuccino_1796992971780.jpg',
  coldCoffee: '/assets/images/iced_cold_coffee_1796992972781.jpg',
  masalaChai: '/assets/images/masala_chai_cup_1796992972690.jpg',
  sandwich: '/assets/images/gourmet_veg_sandwich_1796992973634.jpg',
  brownie: '/assets/images/chocolate_fudge_brownie_1796992974274.jpg',
};

export async function ensurePlatformSeedData(): Promise<void> {
  const [{ total: planCount }] = await db
    .select({ total: count() })
    .from(subscriptionPlans);

  if (Number(planCount) === 0) {
    await db.insert(subscriptionPlans).values([
      {
        code: 'starter',
        name: 'STARTER',
        tagline: 'For single-branch cafés launching contactless QR ordering',
        monthlyPrice: 999,
        yearlyPrice: 9990,
        currency: 'INR',
        maxBranches: 1,
        maxStaff: 5,
        maxMenuItems: 150,
        maxMonthlyOrders: 1500,
        featuresJson: JSON.stringify([
          'QR table ordering & live sync',
          'Smart menu management',
          'Live kitchen display & order status',
          'CSV & manual menu bulk entry',
        ]),
        hasAnalytics: false,
        hasAiFeatures: false,
        hasPdfImport: false,
        hasReports: false,
        hasStaffManagement: false,
        supportLevel: 'Standard email support',
        trialDays: 7,
        isTrialAvailable: true,
        isActive: true,
        sortOrder: 1,
      },
      {
        code: 'professional',
        name: 'PROFESSIONAL',
        tagline: 'For growing cafés & kitchens needing analytics, staff RBAC & bulk PDF import',
        monthlyPrice: 2499,
        yearlyPrice: 24990,
        currency: 'INR',
        maxBranches: 3,
        maxStaff: 15,
        maxMenuItems: 600,
        maxMonthlyOrders: 8000,
        featuresJson: JSON.stringify([
          'Everything in Starter',
          'Large-scale PDF, Excel & OCR menu import',
          'Advanced business & menu analytics',
          'Staff management & role permissions',
          'Customer feedback alerts & CSV/PDF reports',
        ]),
        hasAnalytics: true,
        hasAiFeatures: false,
        hasPdfImport: true,
        hasReports: true,
        hasStaffManagement: true,
        supportLevel: 'Priority onboarding & chat support',
        trialDays: 7,
        isTrialAvailable: true,
        isActive: true,
        sortOrder: 2,
      },
      {
        code: 'business',
        name: 'BUSINESS',
        tagline: 'For multi-branch brands & hospitality groups with AI advisor',
        monthlyPrice: 4999,
        yearlyPrice: 49990,
        currency: 'INR',
        maxBranches: 15,
        maxStaff: 75,
        maxMenuItems: 5000,
        maxMonthlyOrders: 0,
        featuresJson: JSON.stringify([
          'Everything in Professional',
          'Dineli Intelligence AI advisor & AI menu extraction',
          'Unlimited monthly QR orders',
          'Multi-branch comparison & central control',
          'Dedicated hospitality account support',
        ]),
        hasAnalytics: true,
        hasAiFeatures: true,
        hasPdfImport: true,
        hasReports: true,
        hasStaffManagement: true,
        supportLevel: 'Dedicated account manager',
        trialDays: 7,
        isTrialAvailable: true,
        isActive: true,
        sortOrder: 3,
      },
    ]);
  }

  const existingSettings = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.key, 'default'))
    .limit(1);

  if (existingSettings.length === 0) {
    await db.insert(platformSettings).values({
      key: 'default',
      businessName: 'DINELI',
      upiId: '9359283004@axl',
      upiQrDataUrl: null,
      paymentInstructions:
        'Scan the dynamic UPI QR or send the exact subscription amount to our business UPI ID, then submit your 12-digit UTR reference number for founder verification.',
      supportEmail: 'support@dineli.in',
      supportPhone: '',
      productionBaseUrl: process.env['BASE_URL']?.trim() || '',
      razorpayMode: 'test',
      trialEnabled: true,
      trialDurationDays: 7,
      defaultTrialPlanCode: 'professional',
      trialMaxBranches: 3,
      trialMaxStaff: 15,
      trialMaxMenuItems: 600,
      trialMaxMonthlyOrders: 8000,
      trialHasAnalytics: true,
      trialHasAiFeatures: false,
      trialHasPdfImport: true,
      trialHasReports: true,
      trialHasStaffManagement: true,
    });
  } else if (
    !existingSettings[0].upiId?.trim() &&
    !existingSettings[0].updatedByAdminEmail?.trim()
  ) {
    await db
      .update(platformSettings)
      .set({ upiId: '9359283004@axl', updatedAt: new Date() })
      .where(eq(platformSettings.id, existingSettings[0].id));
  }

  const founderEmail = (process.env['FOUNDER_EMAIL'] || 'gouriade376@gmail.com')
    .trim()
    .toLowerCase();
  const existingFounder = await db
    .select({ id: platformAdmins.id })
    .from(platformAdmins)
    .where(eq(platformAdmins.email, founderEmail))
    .limit(1);

  if (existingFounder.length === 0) {
    await db.insert(platformAdmins).values({
      email: founderEmail,
      name: 'Dineli Founder',
      passwordHash: null,
      role: 'founder',
      isActive: true,
    });
  }

  // Ensure every existing organization has a matching row in subscriptions table
  const allOrgs = await db.select().from(organizations);
  const allPlans = await db.select().from(subscriptionPlans);
  const allSubs = await db.select().from(subscriptions);
  const subOrgIds = new Set(allSubs.map((s) => s.organizationId));

  for (const org of allOrgs) {
    if (!subOrgIds.has(org.id)) {
      const normCode =
        org.subscriptionPlan === 'pro'
          ? 'business'
          : org.subscriptionPlan === 'growth'
            ? 'professional'
            : org.subscriptionPlan || 'starter';
      const matchedPlan =
        allPlans.find((p) => p.code === normCode) ?? allPlans[0] ?? null;
      const amount = matchedPlan
        ? org.billingCycle === 'yearly'
          ? matchedPlan.yearlyPrice
          : matchedPlan.monthlyPrice
        : 0;
      await db.insert(subscriptions).values({
        organizationId: org.id,
        planId: matchedPlan?.id ?? null,
        planCode: matchedPlan?.code ?? normCode,
        status: org.subscriptionStatus || 'active',
        billingCycle: org.billingCycle || 'monthly',
        amount,
        currency: 'INR',
        startsAt: org.createdAt,
        renewalDate: org.renewalDate,
        expiryDate: org.expiryDate ?? org.renewalDate,
        trialEndsAt: org.trialEndsAt ?? null,
      });
    }
  }
}

export async function ensureSeedData(): Promise<void> {
  if (seededConfirmed) return;
  if (seedPromise) return seedPromise;

  seedPromise = (async () => {
    try {
      await ensurePlatformSeedData();
      const [{ total }] = await db.select({ total: count() }).from(organizations);
      if (Number(total) > 0) {
        await ensurePlatformSeedData();
        seededConfirmed = true;
        return;
      }

      const renewalDate = new Date(Date.now() + 24 * 86400000);
      const [org] = await db
        .insert(organizations)
        .values({
          name: 'Southway Hospitality',
          slug: 'southway-hospitality',
          subscriptionPlan: 'pro',
          subscriptionStatus: 'active',
          billingCycle: 'monthly',
          renewalDate,
        })
        .returning();

      const [branch1, branch2] = await db
        .insert(cafes)
        .values([
          {
            organizationId: org.id,
            name: 'Southway Coffee',
            slug: 'southway-coffee',
            branchCode: 'IND-01',
            address: '100 Feet Road, Indiranagar',
            city: 'Bengaluru',
            phone: '+91 80 4123 9012',
            email: 'owner@southway.in',
            currency: '₹',
            timezone: 'Asia/Kolkata',
            isActive: true,
          },
          {
            organizationId: org.id,
            name: 'Southway Roastery',
            slug: 'southway-roastery',
            branchCode: 'KRM-02',
            address: '80 Feet Road, 4th Block Koramangala',
            city: 'Bengaluru',
            phone: '+91 80 4198 7731',
            email: 'roastery@southway.in',
            currency: '₹',
            timezone: 'Asia/Kolkata',
            isActive: true,
          },
        ])
        .returning();

      const defaultPassHash = bcrypt.hashSync('password123', 10);

      const [ownerUser, managerUser, kitchenUser, waiterUser] = await db
        .insert(users)
        .values([
          {
            organizationId: org.id,
            cafeId: branch1.id,
            name: 'Aarav Mehta',
            email: 'owner@southway.in',
            passwordHash: defaultPassHash,
            role: 'owner',
            isActive: true,
          },
          {
            organizationId: org.id,
            cafeId: branch1.id,
            name: 'Neha Kapoor',
            email: 'manager@southway.in',
            passwordHash: defaultPassHash,
            role: 'manager',
            isActive: true,
          },
          {
            organizationId: org.id,
            cafeId: branch1.id,
            name: 'Vikram Nair',
            email: 'staff@southway.in',
            passwordHash: defaultPassHash,
            role: 'kitchen',
            isActive: true,
          },
          {
            organizationId: org.id,
            cafeId: branch1.id,
            name: 'Riya Sharma',
            email: 'waiter@southway.in',
            passwordHash: defaultPassHash,
            role: 'waiter',
            isActive: true,
          },
          {
            organizationId: org.id,
            cafeId: branch2.id,
            name: 'Kabir Rao',
            email: 'roastery@southway.in',
            passwordHash: defaultPassHash,
            role: 'manager',
            isActive: true,
          },
        ])
        .returning();

      const b1Tables = await db
        .insert(cafeTables)
        .values([
          { cafeId: branch1.id, tableNumber: 1, label: 'Window Booth', seats: 2, qrToken: 'southway-table-1-token', isActive: true },
          { cafeId: branch1.id, tableNumber: 2, label: 'Espresso Counter', seats: 2, qrToken: 'southway-table-2-token', isActive: true },
          { cafeId: branch1.id, tableNumber: 3, label: 'Center Lounge', seats: 4, qrToken: 'southway-table-3-token', isActive: true },
          { cafeId: branch1.id, tableNumber: 4, label: 'Courtyard Patio', seats: 4, qrToken: 'southway-table-4-token', isActive: true },
          { cafeId: branch1.id, tableNumber: 5, label: 'Roaster Alcove', seats: 6, qrToken: 'southway-table-5-token', isActive: true },
          { cafeId: branch1.id, tableNumber: 6, label: 'Quiet Study', seats: 2, qrToken: 'southway-table-6-token', isActive: true },
        ])
        .returning();

      const b2Tables = await db
        .insert(cafeTables)
        .values([
          { cafeId: branch2.id, tableNumber: 1, label: 'Brew Bar 1', seats: 2, qrToken: 'roastery-table-1-token', isActive: true },
          { cafeId: branch2.id, tableNumber: 2, label: 'Garden Deck', seats: 4, qrToken: 'roastery-table-2-token', isActive: true },
          { cafeId: branch2.id, tableNumber: 3, label: 'Library Table', seats: 6, qrToken: 'roastery-table-3-token', isActive: true },
        ])
        .returning();

      const [catCoffee, catTea, catSnacks, catDesserts] = await db
        .insert(menuCategories)
        .values([
          { cafeId: branch1.id, name: 'Coffee', sortOrder: 1, isActive: true },
          { cafeId: branch1.id, name: 'Tea & Chai', sortOrder: 2, isActive: true },
          { cafeId: branch1.id, name: 'Snacks', sortOrder: 3, isActive: true },
          { cafeId: branch1.id, name: 'Desserts', sortOrder: 4, isActive: true },
        ])
        .returning();

      const [b2CatCoffee, b2CatBakery] = await db
        .insert(menuCategories)
        .values([
          { cafeId: branch2.id, name: 'Specialty Coffee', sortOrder: 1, isActive: true },
          { cafeId: branch2.id, name: 'Artisan Bakery', sortOrder: 2, isActive: true },
        ])
        .returning();

      const b1Items = await db
        .insert(menuItems)
        .values([
          {
            cafeId: branch1.id,
            categoryId: catCoffee.id,
            name: 'Cappuccino',
            description: 'Double-shot estate espresso topped with velvety steamed microfoam.',
            price: 180,
            imageUrl: GENERATED_IMAGES.cappuccino,
            dietaryType: 'veg',
            prepTimeMinutes: 5,
            isBestseller: true,
            isFeatured: true,
            isAvailable: true,
          },
          {
            cafeId: branch1.id,
            categoryId: catCoffee.id,
            name: 'Cold Coffee',
            description: 'Slow-steeped Chikmagalur cold brew swirled with chilled cream over crystal ice.',
            price: 210,
            imageUrl: GENERATED_IMAGES.coldCoffee,
            dietaryType: 'veg',
            prepTimeMinutes: 4,
            isBestseller: true,
            isFeatured: true,
            isAvailable: true,
          },
          {
            cafeId: branch1.id,
            categoryId: catCoffee.id,
            name: 'Cafe Latte',
            description: 'Smooth single-origin espresso folded into silky textured milk.',
            price: 190,
            imageUrl: GENERATED_IMAGES.cappuccino,
            dietaryType: 'veg',
            prepTimeMinutes: 5,
            isBestseller: false,
            isFeatured: false,
            isAvailable: true,
          },
          {
            cafeId: branch1.id,
            categoryId: catCoffee.id,
            name: 'Americano',
            description: 'Clean double ristretto lengthened with hot filtered spring water.',
            price: 150,
            imageUrl: null,
            dietaryType: 'vegan',
            prepTimeMinutes: 3,
            isBestseller: false,
            isFeatured: false,
            isAvailable: true,
          },
          {
            cafeId: branch1.id,
            categoryId: catTea.id,
            name: 'Masala Chai',
            description: 'Assam orthodox leaf simmered with crushed green cardamom, ginger, and clove.',
            price: 110,
            imageUrl: GENERATED_IMAGES.masalaChai,
            dietaryType: 'veg',
            prepTimeMinutes: 6,
            isBestseller: true,
            isFeatured: true,
            isAvailable: true,
          },
          {
            cafeId: branch1.id,
            categoryId: catTea.id,
            name: 'Kesar Chai',
            description: 'Slow-brewed saffron cardamom milk tea finished with pistachio dust.',
            price: 140,
            imageUrl: GENERATED_IMAGES.masalaChai,
            dietaryType: 'veg',
            prepTimeMinutes: 7,
            isBestseller: false,
            isFeatured: false,
            isAvailable: true,
          },
          {
            cafeId: branch1.id,
            categoryId: catTea.id,
            name: 'Ginger Lemon Infusion',
            description: 'Caffeine-free herbal infusion of raw ginger root and wildflower honey.',
            price: 120,
            imageUrl: null,
            dietaryType: 'vegan',
            prepTimeMinutes: 5,
            isBestseller: false,
            isFeatured: false,
            isAvailable: true,
          },
          {
            cafeId: branch1.id,
            categoryId: catSnacks.id,
            name: 'Grilled Veg Sourdough',
            description: 'Charred bell peppers, baby spinach, and aged cheddar on house sourdough.',
            price: 240,
            imageUrl: GENERATED_IMAGES.sandwich,
            dietaryType: 'veg',
            prepTimeMinutes: 12,
            isBestseller: true,
            isFeatured: true,
            isAvailable: true,
          },
          {
            cafeId: branch1.id,
            categoryId: catSnacks.id,
            name: 'Smoked Chicken Panini',
            description: 'Herb-roasted chicken breast, caramelized onion jam, and gouda on ciabatta.',
            price: 290,
            imageUrl: GENERATED_IMAGES.sandwich,
            dietaryType: 'non_veg',
            prepTimeMinutes: 14,
            isBestseller: false,
            isFeatured: true,
            isAvailable: true,
          },
          {
            cafeId: branch1.id,
            categoryId: catSnacks.id,
            name: 'Artisanal Bun Maska',
            description: 'Warm cardamom brioche bun whipped with cultured sea-salt butter.',
            price: 95,
            imageUrl: null,
            dietaryType: 'veg',
            prepTimeMinutes: 4,
            isBestseller: false,
            isFeatured: false,
            isAvailable: true,
          },
          {
            cafeId: branch1.id,
            categoryId: catDesserts.id,
            name: 'Espresso Fudge Brownie',
            description: '70% single-estate dark chocolate brownie with espresso ganache and Maldon salt.',
            price: 175,
            imageUrl: GENERATED_IMAGES.brownie,
            dietaryType: 'veg',
            prepTimeMinutes: 4,
            isBestseller: true,
            isFeatured: true,
            isAvailable: true,
          },
          {
            cafeId: branch1.id,
            categoryId: catDesserts.id,
            name: 'Dark Chocolate Muffin',
            description: 'Moist cacao crumb studded with bittersweet roasted nibs.',
            price: 135,
            imageUrl: null,
            dietaryType: 'veg',
            prepTimeMinutes: 3,
            isBestseller: false,
            isFeatured: false,
            isAvailable: true,
          },
        ])
        .returning();

      const b2Items = await db
        .insert(menuItems)
        .values([
          {
            cafeId: branch2.id,
            categoryId: b2CatCoffee.id,
            name: 'Pour Over V60',
            description: 'Hand-poured washed Arabica highlighting jasmine and bergamot notes.',
            price: 220,
            imageUrl: GENERATED_IMAGES.cappuccino,
            dietaryType: 'vegan',
            prepTimeMinutes: 6,
            isBestseller: true,
            isFeatured: true,
            isAvailable: true,
          },
          {
            cafeId: branch2.id,
            categoryId: b2CatCoffee.id,
            name: 'Nitro Cold Brew',
            description: 'Velvety nitrogen-infused dark roast cold brew on tap.',
            price: 240,
            imageUrl: GENERATED_IMAGES.coldCoffee,
            dietaryType: 'vegan',
            prepTimeMinutes: 3,
            isBestseller: true,
            isFeatured: true,
            isAvailable: true,
          },
          {
            cafeId: branch2.id,
            categoryId: b2CatBakery.id,
            name: 'Almond Frangipane Tart',
            description: 'Toasted almond cream baked in crisp butter pastry.',
            price: 210,
            imageUrl: GENERATED_IMAGES.brownie,
            dietaryType: 'veg',
            prepTimeMinutes: 4,
            isBestseller: false,
            isFeatured: true,
            isAvailable: true,
          },
        ])
        .returning();

      // Seed 28 days of realistic order history across Southway Coffee & Roastery
      const now = Date.now();
      const customerNames = ['Ananya', 'Rohan', 'Meera', 'Dev', 'Ishita', 'Karan', 'Sana', 'Siddharth', 'Priya', 'Arjun'];
      const customerPhones = ['+919845011101', '+919845011102', '+919845011103', '+919845011104', '+919845011105'];

      const sampleSchedules: Array<{
        daysAgo: number;
        hour: number;
        items: Array<[number, number]>; // [itemIndex in b1Items, qty]
        status: 'new' | 'preparing' | 'ready' | 'served' | 'cancelled';
        tableIdx: number;
        custIdx: number;
        phoneIdx: number | null;
        notes: string;
      }> = [
        // Today live orders + completed today orders
        { daysAgo: 0, hour: 9, items: [[0, 2], [7, 1]], status: 'served', tableIdx: 0, custIdx: 0, phoneIdx: 0, notes: 'Extra hot' },
        { daysAgo: 0, hour: 10, items: [[4, 2], [9, 2]], status: 'served', tableIdx: 2, custIdx: 1, phoneIdx: 1, notes: '' },
        { daysAgo: 0, hour: 11, items: [[1, 1], [10, 1]], status: 'ready', tableIdx: 1, custIdx: 2, phoneIdx: 2, notes: 'Less ice' },
        { daysAgo: 0, hour: 11, items: [[2, 1], [8, 1]], status: 'preparing', tableIdx: 3, custIdx: 3, phoneIdx: 0, notes: 'Oat milk if available' },
        { daysAgo: 0, hour: 12, items: [[0, 1], [4, 1], [10, 1]], status: 'new', tableIdx: 4, custIdx: 4, phoneIdx: 3, notes: 'Serve brownie warm' },
        // Yesterday
        { daysAgo: 1, hour: 9, items: [[0, 2], [10, 1]], status: 'served', tableIdx: 0, custIdx: 5, phoneIdx: 0, notes: '' },
        { daysAgo: 1, hour: 11, items: [[1, 2], [7, 1]], status: 'served', tableIdx: 2, custIdx: 6, phoneIdx: 1, notes: '' },
        { daysAgo: 1, hour: 16, items: [[4, 3], [9, 2]], status: 'served', tableIdx: 3, custIdx: 7, phoneIdx: 4, notes: 'Ginger extra' },
        { daysAgo: 1, hour: 18, items: [[8, 1], [1, 1]], status: 'cancelled', tableIdx: 1, custIdx: 8, phoneIdx: null, notes: 'Customer left early' },
        // 2-6 days ago
        { daysAgo: 2, hour: 10, items: [[0, 3], [7, 2]], status: 'served', tableIdx: 4, custIdx: 0, phoneIdx: 0, notes: '' },
        { daysAgo: 2, hour: 17, items: [[4, 2], [10, 2]], status: 'served', tableIdx: 2, custIdx: 9, phoneIdx: 2, notes: '' },
        { daysAgo: 3, hour: 10, items: [[1, 2], [8, 2]], status: 'served', tableIdx: 3, custIdx: 1, phoneIdx: 1, notes: '' },
        { daysAgo: 3, hour: 18, items: [[0, 2], [5, 1], [10, 1]], status: 'served', tableIdx: 0, custIdx: 2, phoneIdx: 2, notes: '' },
        { daysAgo: 4, hour: 9, items: [[0, 2], [9, 2]], status: 'served', tableIdx: 1, custIdx: 3, phoneIdx: null, notes: '' },
        { daysAgo: 4, hour: 16, items: [[1, 2], [7, 1], [10, 1]], status: 'served', tableIdx: 5, custIdx: 4, phoneIdx: 3, notes: '' },
        { daysAgo: 5, hour: 11, items: [[2, 2], [8, 1]], status: 'served', tableIdx: 2, custIdx: 5, phoneIdx: 0, notes: '' },
        { daysAgo: 6, hour: 17, items: [[0, 3], [4, 2], [10, 2]], status: 'served', tableIdx: 4, custIdx: 6, phoneIdx: 4, notes: '' },
        // 8-25 days ago (comparison baseline)
        { daysAgo: 9, hour: 10, items: [[0, 2], [7, 1]], status: 'served', tableIdx: 0, custIdx: 0, phoneIdx: 0, notes: '' },
        { daysAgo: 11, hour: 17, items: [[1, 2], [10, 1]], status: 'served', tableIdx: 1, custIdx: 1, phoneIdx: 1, notes: '' },
        { daysAgo: 13, hour: 11, items: [[4, 2], [9, 1]], status: 'served', tableIdx: 2, custIdx: 7, phoneIdx: null, notes: '' },
        { daysAgo: 15, hour: 18, items: [[0, 1], [8, 1], [10, 1]], status: 'served', tableIdx: 3, custIdx: 8, phoneIdx: 2, notes: '' },
        { daysAgo: 18, hour: 10, items: [[2, 2], [7, 1]], status: 'served', tableIdx: 4, custIdx: 9, phoneIdx: 3, notes: '' },
        { daysAgo: 21, hour: 16, items: [[1, 2], [5, 1]], status: 'served', tableIdx: 0, custIdx: 3, phoneIdx: null, notes: '' },
        { daysAgo: 24, hour: 11, items: [[0, 2], [11, 1]], status: 'served', tableIdx: 2, custIdx: 4, phoneIdx: 0, notes: '' },
      ];

      const insertedOrders: Array<{ id: number; cafeId: number; tableNumber: number; customerName: string }> = [];

      for (let i = 0; i < sampleSchedules.length; i++) {
        const s = sampleSchedules[i];
        const dt = new Date(now - s.daysAgo * 86400000);
        if (s.daysAgo > 0) {
          dt.setHours(s.hour, (i * 13) % 55, 0, 0);
        } else {
          // Keep today's live orders recent relative to current time
          dt.setTime(now - (4 - Math.min(i, 4)) * 18 * 60000);
        }

        let orderTotal = 0;
        const lines = s.items.map(([idx, qty]) => {
          const item = b1Items[idx];
          const subtotal = item.price * qty;
          orderTotal += subtotal;
          return {
            menuItemId: item.id,
            itemName: item.name,
            quantity: qty,
            unitPrice: item.price,
            subtotal,
          };
        });

        const tbl = b1Tables[s.tableIdx];
        const [ord] = await db
          .insert(orders)
          .values({
            cafeId: branch1.id,
            tableId: tbl.id,
            orderNumber: `ORD-${(1040 + i).toString(16).toUpperCase()}`,
            customerName: customerNames[s.custIdx],
            customerPhone: s.phoneIdx !== null ? customerPhones[s.phoneIdx] : '',
            notes: s.notes,
            total: orderTotal,
            status: s.status,
            acceptedAt: s.status !== 'new' ? new Date(dt.getTime() + 2 * 60000) : null,
            readyAt: s.status === 'ready' || s.status === 'served' ? new Date(dt.getTime() + 9 * 60000) : null,
            servedAt: s.status === 'served' ? new Date(dt.getTime() + 12 * 60000) : null,
            createdAt: dt,
          })
          .returning();

        await db.insert(orderItems).values(
          lines.map((l) => ({
            orderId: ord.id,
            cafeId: branch1.id,
            menuItemId: l.menuItemId,
            itemName: l.itemName,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            subtotal: l.subtotal,
            itemNotes: '',
          }))
        );

        insertedOrders.push({
          id: ord.id,
          cafeId: branch1.id,
          tableNumber: tbl.tableNumber,
          customerName: customerNames[s.custIdx],
        });
      }

      // Seed orders for Branch 2 (Southway Roastery)
      const b2Schedules: Array<{ daysAgo: number; items: Array<[number, number]>; status: 'served' | 'preparing' }> = [
        { daysAgo: 0, items: [[0, 2], [2, 1]], status: 'preparing' },
        { daysAgo: 0, items: [[1, 2], [2, 2]], status: 'served' },
        { daysAgo: 1, items: [[0, 3], [1, 1]], status: 'served' },
        { daysAgo: 3, items: [[1, 2], [2, 1]], status: 'served' },
        { daysAgo: 5, items: [[0, 2], [1, 2]], status: 'served' },
      ];

      for (let i = 0; i < b2Schedules.length; i++) {
        const s = b2Schedules[i];
        const dt = new Date(now - s.daysAgo * 86400000 - i * 1800000);
        let totalAmt = 0;
        const lines = s.items.map(([idx, qty]) => {
          const item = b2Items[idx];
          const subtotal = item.price * qty;
          totalAmt += subtotal;
          return { menuItemId: item.id, itemName: item.name, quantity: qty, unitPrice: item.price, subtotal };
        });

        const [ord] = await db
          .insert(orders)
          .values({
            cafeId: branch2.id,
            tableId: b2Tables[i % b2Tables.length].id,
            orderNumber: `RSTR-${201 + i}`,
            customerName: customerNames[i],
            customerPhone: customerPhones[i % customerPhones.length],
            notes: '',
            total: totalAmt,
            status: s.status,
            servedAt: s.status === 'served' ? new Date(dt.getTime() + 10 * 60000) : null,
            createdAt: dt,
          })
          .returning();

        await db.insert(orderItems).values(
          lines.map((l) => ({
            orderId: ord.id,
            cafeId: branch2.id,
            menuItemId: l.menuItemId,
            itemName: l.itemName,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            subtotal: l.subtotal,
            itemNotes: '',
          }))
        );
      }

      // Customer Feedback
      await db.insert(customerFeedback).values([
        {
          cafeId: branch1.id,
          orderId: insertedOrders[0]?.id ?? null,
          tableNumber: 1,
          customerName: 'Ananya',
          overallRating: 5,
          foodQuality: 5,
          serviceQuality: 5,
          comment: 'The Cappuccino microfoam and sourdough toast were phenomenal. QR ordering took 20 seconds.',
          isResolved: true,
          createdAt: new Date(now - 2 * 3600000),
        },
        {
          cafeId: branch1.id,
          orderId: insertedOrders[5]?.id ?? null,
          tableNumber: 3,
          customerName: 'Karan',
          overallRating: 5,
          foodQuality: 5,
          serviceQuality: 4,
          comment: 'Espresso Fudge Brownie with Cold Coffee is my weekend ritual here.',
          isResolved: true,
          createdAt: new Date(now - 1 * 86400000),
        },
        {
          cafeId: branch1.id,
          orderId: insertedOrders[7]?.id ?? null,
          tableNumber: 4,
          customerName: 'Siddharth',
          overallRating: 2,
          foodQuality: 4,
          serviceQuality: 2,
          comment: 'Chai tasted wonderful, though our table waited nearly 20 minutes during the evening rush.',
          isResolved: false,
          createdAt: new Date(now - 20 * 3600000),
        },
        {
          cafeId: branch1.id,
          orderId: insertedOrders[9]?.id ?? null,
          tableNumber: 5,
          customerName: 'Arjun',
          overallRating: 5,
          foodQuality: 5,
          serviceQuality: 5,
          comment: 'Seamless contactless ordering and attentive floor team.',
          isResolved: true,
          createdAt: new Date(now - 3 * 86400000),
        },
        {
          cafeId: branch2.id,
          orderId: null,
          tableNumber: 2,
          customerName: 'Maya',
          overallRating: 5,
          foodQuality: 5,
          serviceQuality: 5,
          comment: 'Best V60 pour-over in Koramangala.',
          isResolved: true,
          createdAt: new Date(now - 2 * 86400000),
        },
      ]);

      // Notifications
      await db.insert(notifications).values([
        {
          organizationId: org.id,
          cafeId: branch1.id,
          type: 'new_order',
          severity: 'info',
          title: 'New QR Order — Table 5',
          message: 'Order #ORD-414 for Sana (Cappuccino, Masala Chai, Espresso Fudge Brownie) is waiting in kitchen.',
          isRead: false,
          createdAt: new Date(now - 18 * 60000),
        },
        {
          organizationId: org.id,
          cafeId: branch1.id,
          type: 'feedback_alert',
          severity: 'urgent',
          title: 'Low Service Rating Alert (2/5)',
          message: 'Siddharth at Table 4 flagged a 20-minute wait during evening rush. Review & follow up.',
          isRead: false,
          createdAt: new Date(now - 20 * 3600000),
        },
        {
          organizationId: org.id,
          cafeId: branch1.id,
          type: 'performance',
          severity: 'info',
          title: 'Weekly Revenue Up vs Prior Period',
          message: 'Coffee & Desserts drove peak morning and late-afternoon margins across Southway Coffee.',
          isRead: true,
          createdAt: new Date(now - 2 * 86400000),
        },
        {
          organizationId: org.id,
          cafeId: null,
          type: 'subscription',
          severity: 'warning',
          title: 'Pro Plan Renewal Reminder',
          message: 'Southway Hospitality Pro subscription renews in 24 days.',
          isRead: false,
          createdAt: new Date(now - 3 * 86400000),
        },
      ]);

      // Staff Activity Logs
      await db.insert(staffActivityLogs).values([
        {
          cafeId: branch1.id,
          userId: kitchenUser.id,
          actorName: kitchenUser.name,
          actorRole: kitchenUser.role,
          action: 'ORDER_READY',
          details: 'Marked Table 2 order ready for service',
          createdAt: new Date(now - 25 * 60000),
        },
        {
          cafeId: branch1.id,
          userId: waiterUser.id,
          actorName: waiterUser.name,
          actorRole: waiterUser.role,
          action: 'ORDER_SERVED',
          details: 'Served Table 1 & Table 3 morning orders',
          createdAt: new Date(now - 75 * 60000),
        },
        {
          cafeId: branch1.id,
          userId: managerUser.id,
          actorName: managerUser.name,
          actorRole: managerUser.role,
          action: 'MENU_UPDATE',
          details: 'Marked Smoked Chicken Panini as Featured',
          createdAt: new Date(now - 18 * 3600000),
        },
        {
          cafeId: branch1.id,
          userId: ownerUser.id,
          actorName: ownerUser.name,
          actorRole: ownerUser.role,
          action: 'QR_GENERATED',
          details: 'Generated Table 6 QR code for Quiet Study zone',
          createdAt: new Date(now - 2 * 86400000),
        },
      ]);

      // Billing History
      await db.insert(billingHistory).values([
        {
          organizationId: org.id,
          invoiceNumber: 'INV-DIN-2026-04',
          plan: 'pro',
          amount: 4999,
          currency: '₹',
          status: 'paid',
          description: 'Dineli Pro — Multi-Branch & Intelligence Suite (Monthly)',
          createdAt: new Date(now - 6 * 86400000),
        },
        {
          organizationId: org.id,
          invoiceNumber: 'INV-DIN-2026-03',
          plan: 'pro',
          amount: 4999,
          currency: '₹',
          status: 'paid',
          description: 'Dineli Pro — Multi-Branch & Intelligence Suite (Monthly)',
          createdAt: new Date(now - 36 * 86400000),
        },
      ]);

      await ensurePlatformSeedData();
      seededConfirmed = true;
    } catch (error) {
      seedPromise = null;
      console.error('Database seed failed:', error);
      throw new Error('Failed to initialize workspace data.', { cause: error });
    }
  })();

  return seedPromise;
}

export class TrialPolicyError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 403) {
    super(message);
    this.statusCode = statusCode;
  }
}

export async function checkTrialEligibility(params: {
  email?: string | null;
  uid?: string | null;
  organizationId?: number | null;
}): Promise<{
  eligible: boolean;
  reason: string | null;
  settings: typeof platformSettings.$inferSelect | null;
}> {
  const [settings] = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.key, 'default'))
    .limit(1);

  if (!settings?.trialEnabled) {
    return {
      eligible: false,
      reason: 'Free trials are currently disabled by the Dineli platform administrator.',
      settings: settings ?? null,
    };
  }

  if (params.organizationId) {
    const [org] = await db
      .select({ id: organizations.id, hasUsedTrial: organizations.hasUsedTrial })
      .from(organizations)
      .where(eq(organizations.id, params.organizationId))
      .limit(1);
    const existingSub = await db
      .select({ id: subscriptions.id, isTrial: subscriptions.isTrial, trialEndsAt: subscriptions.trialEndsAt })
      .from(subscriptions)
      .where(eq(subscriptions.organizationId, params.organizationId));
    if (org?.hasUsedTrial || existingSub.some((s) => s.isTrial || s.trialEndsAt !== null)) {
      return {
        eligible: false,
        reason: 'This café workspace has already used its one-time free trial.',
        settings,
      };
    }
  }

  const email = (params.email ?? '').trim().toLowerCase();
  const uid = (params.uid ?? '').trim();
  if (email || uid) {
    const conds = [];
    if (email) conds.push(eq(users.email, email));
    if (uid) conds.push(eq(users.uid, uid));
    const matchedUsers = await db
      .select({ organizationId: users.organizationId })
      .from(users)
      .where(conds.length === 2 ? or(conds[0], conds[1]) : conds[0]);

    for (const u of matchedUsers) {
      const [org] = await db
        .select({ hasUsedTrial: organizations.hasUsedTrial })
        .from(organizations)
        .where(eq(organizations.id, u.organizationId))
        .limit(1);
      if (org?.hasUsedTrial) {
        return {
          eligible: false,
          reason: 'This account has already used its one-time free trial. Duplicate trials are not permitted.',
          settings,
        };
      }
    }
  }

  return { eligible: true, reason: null, settings };
}

export async function provisionNewWorkspace(params: {
  uid?: string | null;
  ownerName: string;
  email: string;
  passwordHash?: string | null;
  cafeName: string;
  currency?: string;
  city?: string;
  planCode?: string;
  billingCycle?: 'monthly' | 'yearly';
  startWithTrial?: boolean;
}) {
  await ensurePlatformSeedData();
  const orgSlug = await generateUniqueOrgSlug(params.cafeName);
  const cafeSlug = await generateUniqueCafeSlug(params.cafeName);

  const requestedCode = (params.planCode || 'professional').trim().toLowerCase();
  const normalizedCode =
    requestedCode === 'pro'
      ? 'business'
      : requestedCode === 'growth'
        ? 'professional'
        : requestedCode;
  const allPlans = await db.select().from(subscriptionPlans);
  const billingCycle: 'monthly' | 'yearly' =
    params.billingCycle === 'yearly' ? 'yearly' : 'monthly';

  const wantTrial = Boolean(params.startWithTrial);
  let useTrial = false;
  let trialDurationDays = 7;
  let trialPlanCode = 'professional';

  if (wantTrial) {
    const eligibility = await checkTrialEligibility({
      email: params.email,
      uid: params.uid,
    });
    if (!eligibility.eligible) {
      throw new TrialPolicyError(
        eligibility.reason || 'Free trial is unavailable for this account.',
        eligibility.settings?.trialEnabled ? 409 : 403
      );
    }
    useTrial = true;
    trialDurationDays = Math.max(1, eligibility.settings?.trialDurationDays || 7);
    trialPlanCode = (eligibility.settings?.defaultTrialPlanCode || 'professional').toLowerCase();
  }

  const effectivePlanLookupCode = useTrial ? trialPlanCode : normalizedCode;
  const selectedPlan =
    allPlans.find((p) => p.code === effectivePlanLookupCode && p.isActive) ??
    allPlans.find((p) => p.code === 'professional') ??
    allPlans.find((p) => p.code === 'starter') ??
    allPlans[0];

  const nowMs = Date.now();
  const nowDate = new Date(nowMs);
  const durationDays = useTrial
    ? trialDurationDays
    : billingCycle === 'yearly'
      ? 365
      : 30;
  const renewalDate = new Date(nowMs + durationDays * 86400000);
  const trialEndsAt = useTrial ? renewalDate : null;
  const initialStatus = useTrial ? 'trialing' : 'pending_payment';
  const planAmount = selectedPlan
    ? billingCycle === 'yearly'
      ? selectedPlan.yearlyPrice
      : selectedPlan.monthlyPrice
    : 0;

  const [org] = await db
    .insert(organizations)
    .values({
      name: params.cafeName,
      slug: orgSlug,
      subscriptionPlan: selectedPlan?.code ?? 'professional',
      subscriptionStatus: initialStatus,
      billingCycle,
      renewalDate,
      expiryDate: renewalDate,
      trialEndsAt,
      hasUsedTrial: useTrial,
      trialStartedAt: useTrial ? nowDate : null,
      trialPlanCode: useTrial ? selectedPlan?.code ?? 'professional' : null,
    })
    .returning();

  const [sub] = await db
    .insert(subscriptions)
    .values({
      organizationId: org.id,
      planId: selectedPlan?.id ?? null,
      planCode: selectedPlan?.code ?? 'professional',
      status: initialStatus,
      billingCycle,
      amount: useTrial ? 0 : planAmount,
      currency: selectedPlan?.currency ?? 'INR',
      startsAt: nowDate,
      renewalDate,
      expiryDate: renewalDate,
      isTrial: useTrial,
      trialStartedAt: useTrial ? nowDate : null,
      trialEndsAt,
    })
    .returning();

  if (useTrial) {
    await db.insert(subscriptionAuditLogs).values({
      organizationId: org.id,
      actorType: 'owner',
      actorEmail: params.email.trim().toLowerCase(),
      action: 'TRIAL_STARTED',
      details: `Started ${trialDurationDays}-day free trial on ${selectedPlan?.name ?? 'PROFESSIONAL'} plan (no payment details required)`,
      newState: JSON.stringify({
        planCode: selectedPlan?.code ?? 'professional',
        trialEndsAt: renewalDate.toISOString(),
        durationDays: trialDurationDays,
      }),
    });
  }

  const [cafe] = await db
    .insert(cafes)
    .values({
      organizationId: org.id,
      name: params.cafeName,
      slug: cafeSlug,
      branchCode: 'MAIN',
      city: params.city ?? '',
      email: params.email,
      currency: params.currency ?? '₹',
      timezone: 'Asia/Kolkata',
      isActive: true,
    })
    .returning();

  const [user] = await db
    .insert(users)
    .values({
      uid: params.uid ?? null,
      organizationId: org.id,
      cafeId: cafe.id,
      name: params.ownerName,
      email: params.email.trim().toLowerCase(),
      passwordHash: params.passwordHash ?? null,
      role: 'owner',
      isActive: true,
      lastLoginAt: new Date(),
    })
    .returning();

  // Provision 4 ready-to-scan QR tables + 2 starter categories
  await db.insert(cafeTables).values([
    { cafeId: cafe.id, tableNumber: 1, label: 'Table 1', seats: 2, qrToken: crypto.randomBytes(12).toString('hex'), isActive: true },
    { cafeId: cafe.id, tableNumber: 2, label: 'Table 2', seats: 4, qrToken: crypto.randomBytes(12).toString('hex'), isActive: true },
    { cafeId: cafe.id, tableNumber: 3, label: 'Table 3', seats: 4, qrToken: crypto.randomBytes(12).toString('hex'), isActive: true },
    { cafeId: cafe.id, tableNumber: 4, label: 'Table 4', seats: 6, qrToken: crypto.randomBytes(12).toString('hex'), isActive: true },
  ]);

  const [catCoffee, catFood] = await db
    .insert(menuCategories)
    .values([
      { cafeId: cafe.id, name: 'Coffee & Beverages', sortOrder: 1, isActive: true },
      { cafeId: cafe.id, name: 'Kitchen Specials', sortOrder: 2, isActive: true },
    ])
    .returning();

  await db.insert(menuItems).values([
    {
      cafeId: cafe.id,
      categoryId: catCoffee.id,
      name: 'Signature Cappuccino',
      description: 'Double-shot espresso topped with velvety steamed milk.',
      price: 180,
      imageUrl: GENERATED_IMAGES.cappuccino,
      dietaryType: 'veg',
      prepTimeMinutes: 5,
      isBestseller: true,
      isFeatured: true,
      isAvailable: true,
    },
    {
      cafeId: cafe.id,
      categoryId: catFood.id,
      name: 'Grilled Veg Sourdough',
      description: 'Artisanal sourdough toasted with roasted vegetables and cheddar.',
      price: 240,
      imageUrl: GENERATED_IMAGES.sandwich,
      dietaryType: 'veg',
      prepTimeMinutes: 10,
      isBestseller: false,
      isFeatured: true,
      isAvailable: true,
    },
  ]);

  await db.insert(notifications).values({
    organizationId: org.id,
    cafeId: cafe.id,
    type: 'subscription',
    severity: 'info',
    title: `Welcome to Dineli, ${params.ownerName}`,
    message: `${cafe.name} is live with 4 QR tables ready for service.`,
    isRead: false,
  });

  return { org, sub, cafe, user, selectedPlan };
}

export async function populateSampleDataForCafe(cafeId: number, organizationId: number): Promise<void> {
  const existingOrders = await db
    .select({ id: orders.id })
    .from(orders)
    .where(eq(orders.cafeId, cafeId))
    .limit(1);

  if (existingOrders.length > 0) return;

  const existingTables = await db
    .select()
    .from(cafeTables)
    .where(eq(cafeTables.cafeId, cafeId));

  let tables = existingTables;
  if (tables.length === 0) {
    tables = await db
      .insert(cafeTables)
      .values([
        { cafeId, tableNumber: 1, label: 'Window Booth', seats: 2, qrToken: crypto.randomBytes(12).toString('hex'), isActive: true },
        { cafeId, tableNumber: 2, label: 'Center Lounge', seats: 4, qrToken: crypto.randomBytes(12).toString('hex'), isActive: true },
      ])
      .returning();
  }

  let items = await db.select().from(menuItems).where(eq(menuItems.cafeId, cafeId));
  if (items.length < 4) {
    const [cat] = await db
      .insert(menuCategories)
      .values({ cafeId, name: 'Signature Craft', sortOrder: 3, isActive: true })
      .returning();
    const added = await db
      .insert(menuItems)
      .values([
        {
          cafeId,
          categoryId: cat.id,
          name: 'Iced Cold Brew',
          description: 'Slow-steeped cold brew over crystal ice with cream ribbon.',
          price: 210,
          imageUrl: GENERATED_IMAGES.coldCoffee,
          dietaryType: 'veg',
          prepTimeMinutes: 4,
          isBestseller: true,
          isFeatured: true,
          isAvailable: true,
        },
        {
          cafeId,
          categoryId: cat.id,
          name: 'Spiced Masala Chai',
          description: 'Cardamom and ginger tea brewed fresh to order.',
          price: 120,
          imageUrl: GENERATED_IMAGES.masalaChai,
          dietaryType: 'veg',
          prepTimeMinutes: 6,
          isBestseller: true,
          isFeatured: false,
          isAvailable: true,
        },
        {
          cafeId,
          categoryId: cat.id,
          name: 'Espresso Fudge Brownie',
          description: '70% dark chocolate brownie with sea salt.',
          price: 175,
          imageUrl: GENERATED_IMAGES.brownie,
          dietaryType: 'veg',
          prepTimeMinutes: 4,
          isBestseller: false,
          isFeatured: true,
          isAvailable: true,
        },
      ])
      .returning();
    items = [...items, ...added];
  }

  const now = Date.now();
  const days = [0, 0, 1, 2, 3, 5, 8, 12];
  for (let i = 0; i < days.length; i++) {
    const dt = new Date(now - days[i] * 86400000 - i * 900000);
    const chosenA = items[i % items.length];
    const chosenB = items[(i + 1) % items.length];
    const total = chosenA.price + chosenB.price;
    const status = i === 0 ? 'new' : i === 1 ? 'preparing' : 'served';

    const [ord] = await db
      .insert(orders)
      .values({
        cafeId,
        tableId: tables[i % tables.length].id,
        orderNumber: `ORD-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
        customerName: ['Ananya', 'Rohan', 'Meera', 'Dev'][i % 4],
        customerPhone: `+91980000000${i % 3}`,
        notes: i === 0 ? 'Less sugar please' : '',
        total,
        status,
        createdAt: dt,
      })
      .returning();

    await db.insert(orderItems).values([
      {
        orderId: ord.id,
        cafeId,
        menuItemId: chosenA.id,
        itemName: chosenA.name,
        quantity: 1,
        unitPrice: chosenA.price,
        subtotal: chosenA.price,
      },
      {
        orderId: ord.id,
        cafeId,
        menuItemId: chosenB.id,
        itemName: chosenB.name,
        quantity: 1,
        unitPrice: chosenB.price,
        subtotal: chosenB.price,
      },
    ]);
  }

  await db.insert(customerFeedback).values([
    {
      cafeId,
      tableNumber: 1,
      customerName: 'Ananya',
      overallRating: 5,
      foodQuality: 5,
      serviceQuality: 5,
      comment: 'Wonderful coffee and instant QR menu ordering.',
      isResolved: true,
    },
    {
      cafeId,
      tableNumber: 2,
      customerName: 'Rohan',
      overallRating: 3,
      foodQuality: 4,
      serviceQuality: 2,
      comment: 'Great sandwich, slightly slow delivery during lunch peak.',
      isResolved: false,
    },
  ]);

  await db.insert(notifications).values({
    organizationId,
    cafeId,
    type: 'performance',
    severity: 'info',
    title: 'Sample Café History Populated',
    message: 'Added 8 orders and guest reviews for analytics and Dineli Intelligence.',
    isRead: false,
  });
}
