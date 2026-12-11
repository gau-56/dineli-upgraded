import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const organizations = pgTable('organizations', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  subscriptionPlan: text('subscription_plan').notNull().default('starter'), // 'starter' | 'professional' | 'business' | legacy 'growth' | 'pro'
  subscriptionStatus: text('subscription_status').notNull().default('active'), // 'pending_payment' | 'trialing' | 'active' | 'past_due' | 'expired' | 'cancelled' | 'cancellation_requested'
  billingCycle: text('billing_cycle').notNull().default('monthly'), // 'monthly' | 'yearly'
  renewalDate: timestamp('renewal_date').notNull().defaultNow(),
  expiryDate: timestamp('expiry_date'),
  trialEndsAt: timestamp('trial_ends_at'),
  hasUsedTrial: boolean('has_used_trial').notNull().default(false),
  trialStartedAt: timestamp('trial_started_at'),
  trialPlanCode: text('trial_plan_code'),
  trialConvertedAt: timestamp('trial_converted_at'),
  isSuspended: boolean('is_suspended').notNull().default(false),
  suspensionReason: text('suspension_reason'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const cafes = pgTable('cafes', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  branchCode: text('branch_code').notNull().default('MAIN'),
  address: text('address'),
  city: text('city'),
  phone: text('phone'),
  email: text('email'),
  currency: text('currency').notNull().default('₹'),
  timezone: text('timezone').notNull().default('Asia/Kolkata'),
  isActive: boolean('is_active').notNull().default(true),
  menuVersion: integer('menu_version').notNull().default(1),
  menuUpdatedAt: timestamp('menu_updated_at').notNull().defaultNow(),
  qrLastRegeneratedAt: timestamp('qr_last_regenerated_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').unique(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  cafeId: integer('cafe_id')
    .references(() => cafes.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash'),
  role: text('role').notNull().default('owner'), // 'owner' | 'manager' | 'kitchen' | 'waiter'
  isActive: boolean('is_active').notNull().default(true),
  lastLoginAt: timestamp('last_login_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const staffActivityLogs = pgTable('staff_activity_logs', {
  id: serial('id').primaryKey(),
  cafeId: integer('cafe_id')
    .references(() => cafes.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  actorName: text('actor_name').notNull(),
  actorRole: text('actor_role').notNull(),
  action: text('action').notNull(),
  details: text('details').notNull().default(''),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const cafeTables = pgTable('cafe_tables', {
  id: serial('id').primaryKey(),
  cafeId: integer('cafe_id')
    .references(() => cafes.id, { onDelete: 'cascade' })
    .notNull(),
  tableNumber: integer('table_number').notNull(),
  label: text('label').notNull().default(''),
  seats: integer('seats').notNull().default(4),
  qrToken: text('qr_token').notNull().unique(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const menuCategories = pgTable('menu_categories', {
  id: serial('id').primaryKey(),
  cafeId: integer('cafe_id')
    .references(() => cafes.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
});

export const menuItems = pgTable('menu_items', {
  id: serial('id').primaryKey(),
  cafeId: integer('cafe_id')
    .references(() => cafes.id, { onDelete: 'cascade' })
    .notNull(),
  categoryId: integer('category_id').references(() => menuCategories.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  price: doublePrecision('price').notNull(),
  imageUrl: text('image_url'),
  dietaryType: text('dietary_type').notNull().default('veg'), // 'veg' | 'non_veg' | 'vegan'
  subcategory: text('subcategory').notNull().default(''),
  portionSize: text('portion_size').notNull().default(''),
  variantsJson: text('variants_json').notNull().default('[]'),
  addonsJson: text('addons_json').notNull().default('[]'),
  customizationsJson: text('customizations_json').notNull().default('[]'),
  allergens: text('allergens').notNull().default(''),
  sourceImportId: integer('source_import_id'),
  prepTimeMinutes: integer('prep_time_minutes').notNull().default(10),
  isBestseller: boolean('is_bestseller').notNull().default(false),
  isFeatured: boolean('is_featured').notNull().default(false),
  isAvailable: boolean('is_available').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const menuImports = pgTable('menu_imports', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  cafeId: integer('cafe_id')
    .references(() => cafes.id, { onDelete: 'cascade' })
    .notNull(),
  uploadedByUserId: integer('uploaded_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  fileName: text('file_name').notNull(),
  fileType: text('file_type').notNull(), // 'pdf' | 'xlsx' | 'csv' | 'image' | 'manual'
  fileSizeBytes: integer('file_size_bytes').notNull().default(0),
  status: text('status').notNull().default('queued'), // 'queued' | 'processing' | 'ready_for_review' | 'publishing' | 'published' | 'failed'
  progressPercent: integer('progress_percent').notNull().default(0),
  totalItems: integer('total_items').notNull().default(0),
  extractedCount: integer('extracted_count').notNull().default(0),
  reviewRequiredCount: integer('review_required_count').notNull().default(0),
  duplicateCount: integer('duplicate_count').notNull().default(0),
  failedCount: integer('failed_count').notNull().default(0),
  publishedCount: integer('published_count').notNull().default(0),
  extractionEngine: text('extraction_engine').notNull().default('structured_parser'),
  errorMessage: text('error_message'),
  rawPayloadText: text('raw_payload_text'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
  publishedAt: timestamp('published_at'),
});

export const menuImportItems = pgTable('menu_import_items', {
  id: serial('id').primaryKey(),
  importId: integer('import_id')
    .references(() => menuImports.id, { onDelete: 'cascade' })
    .notNull(),
  cafeId: integer('cafe_id')
    .references(() => cafes.id, { onDelete: 'cascade' })
    .notNull(),
  rowIndex: integer('row_index').notNull().default(0),
  rawText: text('raw_text').notNull().default(''),
  name: text('name').notNull().default(''),
  description: text('description').notNull().default(''),
  price: doublePrecision('price'), // nullable so missing prices are NEVER invented
  category: text('category').notNull().default('Uncategorized'),
  subcategory: text('subcategory').notNull().default(''),
  dietaryType: text('dietary_type').notNull().default('veg'),
  portionSize: text('portion_size').notNull().default(''),
  variantsJson: text('variants_json').notNull().default('[]'),
  addonsJson: text('addons_json').notNull().default('[]'),
  customizationsJson: text('customizations_json').notNull().default('[]'),
  allergens: text('allergens').notNull().default(''),
  isAvailable: boolean('is_available'),
  validationStatus: text('validation_status').notNull().default('valid'), // 'valid' | 'needs_review' | 'duplicate' | 'failed'
  validationNotes: text('validation_notes').notNull().default(''),
  duplicateType: text('duplicate_type').notNull().default('none'), // 'none' | 'exact' | 'similar_name' | 'price_diff' | 'portion_diff' | 'variant_diff'
  matchedMenuItemId: integer('matched_menu_item_id').references(() => menuItems.id, {
    onDelete: 'set null',
  }),
  resolution: text('resolution').notNull().default('publish_new'), // 'publish_new' | 'update_existing' | 'keep_separate' | 'skip'
  isSelected: boolean('is_selected').notNull().default(true),
  publishedMenuItemId: integer('published_menu_item_id').references(() => menuItems.id, {
    onDelete: 'set null',
  }),
});

export const orders = pgTable('orders', {
  id: serial('id').primaryKey(),
  cafeId: integer('cafe_id')
    .references(() => cafes.id, { onDelete: 'cascade' })
    .notNull(),
  tableId: integer('table_id').references(() => cafeTables.id, { onDelete: 'set null' }),
  orderNumber: text('order_number').notNull(),
  customerName: text('customer_name').notNull().default(''),
  customerPhone: text('customer_phone').notNull().default(''),
  notes: text('notes').notNull().default(''),
  total: doublePrecision('total').notNull(),
  status: text('status').notNull().default('new'), // 'new' | 'preparing' | 'ready' | 'served' | 'cancelled'
  acceptedAt: timestamp('accepted_at'),
  readyAt: timestamp('ready_at'),
  servedAt: timestamp('served_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const orderItems = pgTable('order_items', {
  id: serial('id').primaryKey(),
  orderId: integer('order_id')
    .references(() => orders.id, { onDelete: 'cascade' })
    .notNull(),
  cafeId: integer('cafe_id')
    .references(() => cafes.id, { onDelete: 'cascade' })
    .notNull(),
  menuItemId: integer('menu_item_id').references(() => menuItems.id, { onDelete: 'set null' }),
  itemName: text('item_name').notNull(),
  quantity: integer('quantity').notNull(),
  unitPrice: doublePrecision('unit_price').notNull(),
  subtotal: doublePrecision('subtotal').notNull(),
  itemNotes: text('item_notes').notNull().default(''),
});

export const customerFeedback = pgTable('customer_feedback', {
  id: serial('id').primaryKey(),
  cafeId: integer('cafe_id')
    .references(() => cafes.id, { onDelete: 'cascade' })
    .notNull(),
  orderId: integer('order_id').references(() => orders.id, { onDelete: 'set null' }),
  tableNumber: integer('table_number'),
  customerName: text('customer_name').notNull().default('Guest'),
  overallRating: integer('overall_rating').notNull(),
  foodQuality: integer('food_quality').notNull(),
  serviceQuality: integer('service_quality').notNull(),
  comment: text('comment').notNull().default(''),
  isResolved: boolean('is_resolved').notNull().default(false),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  cafeId: integer('cafe_id').references(() => cafes.id, { onDelete: 'cascade' }),
  type: text('type').notNull(), // 'new_order' | 'order_status' | 'feedback_alert' | 'performance' | 'subscription' | 'menu_import'
  severity: text('severity').notNull().default('info'), // 'info' | 'warning' | 'urgent'
  title: text('title').notNull(),
  message: text('message').notNull(),
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const billingHistory = pgTable('billing_history', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  invoiceNumber: text('invoice_number').notNull(),
  plan: text('plan').notNull(),
  amount: doublePrecision('amount').notNull(),
  currency: text('currency').notNull().default('₹'),
  status: text('status').notNull().default('paid'),
  description: text('description').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const subscriptionPlans = pgTable('subscription_plans', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(), // 'starter' | 'professional' | 'business'
  name: text('name').notNull(),
  tagline: text('tagline').notNull().default(''),
  monthlyPrice: doublePrecision('monthly_price').notNull().default(0),
  yearlyPrice: doublePrecision('yearly_price').notNull().default(0),
  currency: text('currency').notNull().default('INR'),
  maxBranches: integer('max_branches').notNull().default(1),
  maxStaff: integer('max_staff').notNull().default(5),
  maxMenuItems: integer('max_menu_items').notNull().default(150),
  maxMonthlyOrders: integer('max_monthly_orders').notNull().default(0), // 0 = unlimited
  featuresJson: text('features_json').notNull().default('[]'),
  hasAnalytics: boolean('has_analytics').notNull().default(false),
  hasAiFeatures: boolean('has_ai_features').notNull().default(false),
  hasPdfImport: boolean('has_pdf_import').notNull().default(false),
  hasReports: boolean('has_reports').notNull().default(false),
  hasStaffManagement: boolean('has_staff_management').notNull().default(false),
  supportLevel: text('support_level').notNull().default('Standard email support'),
  trialDays: integer('trial_days').notNull().default(0),
  isTrialAvailable: boolean('is_trial_available').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const subscriptions = pgTable('subscriptions', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  planId: integer('plan_id').references(() => subscriptionPlans.id, { onDelete: 'set null' }),
  planCode: text('plan_code').notNull(),
  status: text('status').notNull().default('pending_payment'),
  billingCycle: text('billing_cycle').notNull().default('monthly'),
  amount: doublePrecision('amount').notNull().default(0),
  currency: text('currency').notNull().default('INR'),
  startsAt: timestamp('starts_at').notNull().defaultNow(),
  renewalDate: timestamp('renewal_date').notNull().defaultNow(),
  expiryDate: timestamp('expiry_date').notNull().defaultNow(),
  isTrial: boolean('is_trial').notNull().default(false),
  trialStartedAt: timestamp('trial_started_at'),
  trialEndsAt: timestamp('trial_ends_at'),
  trialConvertedAt: timestamp('trial_converted_at'),
  cancelledAt: timestamp('cancelled_at'),
  cancellationReason: text('cancellation_reason'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const paymentRequests = pgTable('payment_requests', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  cafeId: integer('cafe_id').references(() => cafes.id, { onDelete: 'set null' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  subscriptionId: integer('subscription_id').references(() => subscriptions.id, {
    onDelete: 'set null',
  }),
  planCode: text('plan_code').notNull(),
  billingCycle: text('billing_cycle').notNull().default('monthly'),
  amount: doublePrecision('amount').notNull(),
  currency: text('currency').notNull().default('INR'),
  paymentMethod: text('payment_method').notNull(), // 'razorpay' | 'upi_direct'
  status: text('status').notNull().default('pending'), // 'pending' | 'submitted' | 'approved' | 'rejected' | 'paid' | 'failed' | 'refunded'
  razorpayOrderId: text('razorpay_order_id'),
  utrReference: text('utr_reference').unique(),
  upiIdSnapshot: text('upi_id_snapshot'),
  payerUpiId: text('payer_upi_id'),
  paymentProofDataUrl: text('payment_proof_data_url'),
  notes: text('notes').notNull().default(''),
  reviewedByAdminId: integer('reviewed_by_admin_id'),
  reviewedAt: timestamp('reviewed_at'),
  rejectionReason: text('rejection_reason'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const paymentTransactions = pgTable('payment_transactions', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  cafeId: integer('cafe_id').references(() => cafes.id, { onDelete: 'set null' }),
  paymentRequestId: integer('payment_request_id').references(() => paymentRequests.id, {
    onDelete: 'set null',
  }),
  subscriptionId: integer('subscription_id').references(() => subscriptions.id, {
    onDelete: 'set null',
  }),
  gateway: text('gateway').notNull(), // 'razorpay' | 'upi_direct' | 'manual_admin'
  gatewayOrderId: text('gateway_order_id'),
  gatewayPaymentId: text('gateway_payment_id'),
  gatewaySignature: text('gateway_signature'),
  utrReference: text('utr_reference'),
  amount: doublePrecision('amount').notNull(),
  currency: text('currency').notNull().default('INR'),
  status: text('status').notNull().default('created'), // 'created' | 'pending' | 'captured' | 'verified' | 'failed' | 'rejected' | 'refunded'
  refundId: text('refund_id'),
  refundStatus: text('refund_status'),
  failureReason: text('failure_reason'),
  rawMetadataJson: text('raw_metadata_json').notNull().default('{}'),
  verifiedAt: timestamp('verified_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const platformSettings = pgTable('platform_settings', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  businessName: text('business_name').notNull().default('DINELI'),
  upiId: text('upi_id').notNull().default('9359283004@axl'),
  upiQrDataUrl: text('upi_qr_data_url'),
  paymentInstructions: text('payment_instructions')
    .notNull()
    .default(
      'Scan the UPI QR or pay to the configured business UPI ID with the exact amount, then submit your 12-digit UTR / transaction reference for verification.'
    ),
  supportEmail: text('support_email').notNull().default('support@dineli.in'),
  supportPhone: text('support_phone').notNull().default(''),
  productionBaseUrl: text('production_base_url').notNull().default(''),
  razorpayMode: text('razorpay_mode').notNull().default('test'), // 'test' | 'live'
  trialEnabled: boolean('trial_enabled').notNull().default(true),
  trialDurationDays: integer('trial_duration_days').notNull().default(7),
  defaultTrialPlanCode: text('default_trial_plan_code').notNull().default('professional'),
  trialMaxBranches: integer('trial_max_branches').notNull().default(3),
  trialMaxStaff: integer('trial_max_staff').notNull().default(15),
  trialMaxMenuItems: integer('trial_max_menu_items').notNull().default(600),
  trialMaxMonthlyOrders: integer('trial_max_monthly_orders').notNull().default(8000),
  trialHasAnalytics: boolean('trial_has_analytics').notNull().default(true),
  trialHasAiFeatures: boolean('trial_has_ai_features').notNull().default(false),
  trialHasPdfImport: boolean('trial_has_pdf_import').notNull().default(true),
  trialHasReports: boolean('trial_has_reports').notNull().default(true),
  trialHasStaffManagement: boolean('trial_has_staff_management').notNull().default(true),
  updatedByAdminEmail: text('updated_by_admin_email'),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const platformAdmins = pgTable('platform_admins', {
  id: serial('id').primaryKey(),
  uid: text('uid').unique(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash'),
  role: text('role').notNull().default('founder'), // 'founder' | 'platform_admin' | 'finance_reviewer'
  isActive: boolean('is_active').notNull().default(true),
  lastLoginAt: timestamp('last_login_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const subscriptionAuditLogs = pgTable('subscription_audit_logs', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id').references(() => organizations.id, {
    onDelete: 'cascade',
  }),
  cafeId: integer('cafe_id').references(() => cafes.id, { onDelete: 'set null' }),
  actorType: text('actor_type').notNull(), // 'owner' | 'founder_admin' | 'webhook' | 'system'
  actorEmail: text('actor_email').notNull().default('system'),
  action: text('action').notNull(),
  details: text('details').notNull().default(''),
  previousState: text('previous_state'),
  newState: text('new_state'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const organizationsRelations = relations(organizations, ({ many }) => ({
  cafes: many(cafes),
  users: many(users),
  notifications: many(notifications),
  billingHistory: many(billingHistory),
  subscriptions: many(subscriptions),
  paymentRequests: many(paymentRequests),
  paymentTransactions: many(paymentTransactions),
}));

export const cafesRelations = relations(cafes, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [cafes.organizationId],
    references: [organizations.id],
  }),
  users: many(users),
  tables: many(cafeTables),
  categories: many(menuCategories),
  menuItems: many(menuItems),
  menuImports: many(menuImports),
  orders: many(orders),
  feedback: many(customerFeedback),
}));

export const usersRelations = relations(users, ({ one }) => ({
  organization: one(organizations, {
    fields: [users.organizationId],
    references: [organizations.id],
  }),
  cafe: one(cafes, {
    fields: [users.cafeId],
    references: [cafes.id],
  }),
}));

export const menuItemsRelations = relations(menuItems, ({ one }) => ({
  cafe: one(cafes, {
    fields: [menuItems.cafeId],
    references: [cafes.id],
  }),
  category: one(menuCategories, {
    fields: [menuItems.categoryId],
    references: [menuCategories.id],
  }),
}));

export const menuImportsRelations = relations(menuImports, ({ one, many }) => ({
  cafe: one(cafes, {
    fields: [menuImports.cafeId],
    references: [cafes.id],
  }),
  items: many(menuImportItems),
}));

export const menuImportItemsRelations = relations(menuImportItems, ({ one }) => ({
  menuImport: one(menuImports, {
    fields: [menuImportItems.importId],
    references: [menuImports.id],
  }),
}));

export const ordersRelations = relations(orders, ({ one, many }) => ({
  cafe: one(cafes, {
    fields: [orders.cafeId],
    references: [cafes.id],
  }),
  table: one(cafeTables, {
    fields: [orders.tableId],
    references: [cafeTables.id],
  }),
  items: many(orderItems),
}));

export const orderItemsRelations = relations(orderItems, ({ one }) => ({
  order: one(orders, {
    fields: [orderItems.orderId],
    references: [orders.id],
  }),
  menuItem: one(menuItems, {
    fields: [orderItems.menuItemId],
    references: [menuItems.id],
  }),
}));
