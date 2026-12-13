import {
  real, sqliteTable, integer, text, real, unique } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id:           integer('id').primaryKey({ autoIncrement: true }),
  email:        text('email').notNull().unique(),
  name:         text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role:         text('role', { enum: ['user', 'admin'] }).notNull().default('user'),
  createdAt:    integer('created_at').notNull(),                // unix ms; use Date.now() on insert
});

export type User    = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

// ── Inventory module ────────────────────────────────────────────────

export const userModules = sqliteTable('user_modules', {
  id:     integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  module: text('module', { enum: ['inventory', 'dwh', 'pricing_view', 'pricing_edit', 'geo', 'recipes', 'statements', 'production'] }).notNull(),
});

export type UserModule    = typeof userModules.$inferSelect;
export type NewUserModule = typeof userModules.$inferInsert;

export const inventoryWarehouses = sqliteTable('inventory_warehouses', {
  id:     integer('id').primaryKey({ autoIncrement: true }),
  coAlma: text('co_alma').notNull().unique(),   // matches Profit Plus saAlmacen.co_alma (char(6), untrimmed)
  label:  text('label').notNull(),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
});

export type InventoryWarehouse    = typeof inventoryWarehouses.$inferSelect;
export type NewInventoryWarehouse = typeof inventoryWarehouses.$inferInsert;

export const inventorySettings = sqliteTable('inventory_settings', {
  id:                   integer('id').primaryKey({ autoIncrement: true }),
  rollingWindowDays:    integer('rolling_window_days').notNull().default(60),
  daysOfStockThreshold: integer('days_of_stock_threshold').notNull().default(7),
});

export type InventorySettings    = typeof inventorySettings.$inferSelect;
export type NewInventorySettings = typeof inventorySettings.$inferInsert;

// ── Invoice reminders ───────────────────────────────────────────────

export const invoiceReminderSettings = sqliteTable('invoice_reminder_settings', {
  id:            integer('id').primaryKey({ autoIncrement: true }),
  thresholdDays: integer('threshold_days').notNull().default(3),
});

export type InvoiceReminderSettings    = typeof invoiceReminderSettings.$inferSelect;
export type NewInvoiceReminderSettings = typeof invoiceReminderSettings.$inferInsert;

export const invoiceReminderLog = sqliteTable('invoice_reminder_log', {
  id:           integer('id').primaryKey({ autoIncrement: true }),
  runDate:      text('run_date').notNull(),
  coCli:        text('co_cli').notNull(),
  email:        text('email').notNull(),
  invoiceCount: integer('invoice_count').notNull(),
  status:       text('status', { enum: ['sent', 'failed'] }).notNull(),
  errorMessage: text('error_message'),
  sentAt:       integer('sent_at').notNull(),
});

export type InvoiceReminderLog    = typeof invoiceReminderLog.$inferSelect;
export type NewInvoiceReminderLog = typeof invoiceReminderLog.$inferInsert;

// ── Visit cadence targets (DEPRECATED, unused) ──────────────────────
// Were the manual per-customer/segment expected purchase-gap targets of the Cadencia tab, which was
// removed (docs/superpowers/specs/2026-10-11-sales-tabs-refactor-design.md): visit compliance now comes from
// saCliente.frecu_vist (Dim_Customer.VisitIntervalDays). The table is kept ON PURPOSE: it holds manually
// entered data and dropping it would be irreversible. Nothing reads or writes it; to retire it, export the
// rows first and add a Drizzle migration that drops `visit_cadence_targets`.

export const visitCadenceTargets = sqliteTable('visit_cadence_targets', {
  id:             integer('id').primaryKey({ autoIncrement: true }),
  legalEntityKey: integer('legal_entity_key'),                             // null = segment-level default
  segmentCode:    text('segment_code', { enum: ['CADENA', 'INDEPENDIENTES'] }),
  targetGapDays:  integer('target_gap_days').notNull(),
});

export type VisitCadenceTarget    = typeof visitCadenceTargets.$inferSelect;
export type NewVisitCadenceTarget = typeof visitCadenceTargets.$inferInsert;

// ── Seller 360° targets ─────────────────────────────────────────────
// Manual per-seller monthly quotas (sales, weekly visit reach, new
// customers), used by the Seller 360° profile drill-down (reached from the
// Seguimiento tab). One row per seller per month; all three quota columns
// are independently nullable — a seller can have a sales quota set without
// a visit quota yet defined. No segment-level default/fallback row (unlike
// visitCadenceTargets) — the seller list is small and known (Dim_SalesRep),
// so a missing row for a given month means "no quota set," full stop. See
// docs/superpowers/specs/2026-09-27-seller-360-dashboard-design.md.

export const sellerTargets = sqliteTable('seller_targets', {
  id:               integer('id').primaryKey({ autoIncrement: true }),
  salesRepKey:      text('sales_rep_key').notNull(),
  periodMonth:      text('period_month').notNull(), // 'YYYY-MM'
  salesQuotaUsd:    real('sales_quota_usd'),
  weeklyVisitQuota: integer('weekly_visit_quota'),
  newCustomerQuota: integer('new_customer_quota'),
  unitsQuota:       real('units_quota'),
}, (t) => ({
  uniq: unique('seller_targets_rep_month_unique').on(t.salesRepKey, t.periodMonth),
}));

export type SellerTarget    = typeof sellerTargets.$inferSelect;
export type NewSellerTarget = typeof sellerTargets.$inferInsert;

export const qrCodes = sqliteTable('qr_codes', {
  id:        integer('id').primaryKey({ autoIncrement: true }),
  userId:    integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name:      text('name').notNull(),
  content:   text('content').notNull(),
  logoMode:  text('logo_mode', { enum: ['default', 'custom', 'none'] }).notNull().default('default'),
  logoPath:  text('logo_path'),                       // filename inside data/qr-logos/; set only when logoMode = 'custom'
  fgColor:   text('fg_color').notNull().default('#000000'),
  createdAt: integer('created_at').notNull(),         // unix ms
  updatedAt: integer('updated_at').notNull(),         // unix ms
});

export type QrCode    = typeof qrCodes.$inferSelect;
export type NewQrCode = typeof qrCodes.$inferInsert;

export const routes = sqliteTable('routes', {
  id:         integer('id').primaryKey({ autoIncrement: true }),
  name:       text('name').notNull(),
  sellerCode: text('seller_code').notNull(),          // saVendedor.co_ven, trimmed
  createdAt:  integer('created_at').notNull(),        // unix ms
}, (t) => ({
  uniq: unique('routes_seller_name_unique').on(t.sellerCode, t.name),
}));

export type Route    = typeof routes.$inferSelect;
export type NewRoute = typeof routes.$inferInsert;

export const routeCustomers = sqliteTable('route_customers', {
  id:           integer('id').primaryKey({ autoIncrement: true }),
  routeId:      integer('route_id').notNull().references(() => routes.id, { onDelete: 'cascade' }),
  customerCode: text('customer_code').notNull(),      // saCliente.co_cli, trimmed
}, (t) => ({
  uniq: unique('route_customers_route_customer_unique').on(t.routeId, t.customerCode),
}));

export type RouteCustomer    = typeof routeCustomers.$inferSelect;
export type NewRouteCustomer = typeof routeCustomers.$inferInsert;

export const salesAreas = sqliteTable('sales_areas', {
  id:        integer('id').primaryKey({ autoIncrement: true }),
  name:      text('name').notNull().unique(),
  color:     text('color').notNull(),                  // '#RRGGBB'
  polygon:   text('polygon').notNull(),                // GeoJSON Polygon text, [lng, lat], closed ring
  createdAt: integer('created_at').notNull(),          // unix ms
});

export type SalesArea    = typeof salesAreas.$inferSelect;
export type NewSalesArea = typeof salesAreas.$inferInsert;

export const salesAreaSellers = sqliteTable('sales_area_sellers', {
  id:         integer('id').primaryKey({ autoIncrement: true }),
  areaId:     integer('area_id').notNull().references(() => salesAreas.id, { onDelete: 'cascade' }),
  sellerCode: text('seller_code').notNull(),           // saVendedor.co_ven, trimmed
}, (t) => ({
  uniq: unique('sales_area_sellers_area_seller_unique').on(t.areaId, t.sellerCode),
}));

export type SalesAreaSeller    = typeof salesAreaSellers.$inferSelect;
export type NewSalesAreaSeller = typeof salesAreaSellers.$inferInsert;

// ── Pricing workspace ─────────────────────────────────────────────────────
// `action` is a TypeScript-only enum (no CHECK constraint): later pricing
// plans add values without a migration.
export const PRICING_AUDIT_ACTIONS = [
  'segment_create', 'segment_repoint', 'segment_rename', 'customer_move',
  'list_create', 'list_clone', 'rates_apply',
  'promotion_create', 'promotion_cancel', 'promotion_extend', 'sweep_revert',
] as const;
export type PricingAuditAction = typeof PRICING_AUDIT_ACTIONS[number];

export const pricingSegmentMeta = sqliteTable('pricing_segment_meta', {
  tipCli:         text('tip_cli').primaryKey(),                 // saTipoCliente.tip_cli, trimmed
  kind:           text('kind', { enum: ['group', 'special'] }).notNull(),
  customerCoCli:  text('customer_co_cli'),                      // special only
  reason:         text('reason'),
  expiresAt:      text('expires_at'),                           // YYYY-MM-DD
  fallbackTipCli: text('fallback_tip_cli'),
  previousTipCli: text('previous_tip_cli'),
  createdBy:      text('created_by').notNull(),                 // session.sub
  createdAt:      integer('created_at').notNull(),              // unix ms
});

export type SegmentMeta    = typeof pricingSegmentMeta.$inferSelect;
export type NewSegmentMeta = typeof pricingSegmentMeta.$inferInsert;

export const pricingAuditLog = sqliteTable('pricing_audit_log', {
  id:         integer('id').primaryKey({ autoIncrement: true }),
  at:         integer('at').notNull(),                          // unix ms
  userId:     text('user_id').notNull(),
  action:     text('action', { enum: PRICING_AUDIT_ACTIONS }).notNull(),
  target:     text('target').notNull(),                         // tip_cli, co_cli, co_precio or promotion id
  beforeJson: text('before_json'),
  afterJson:  text('after_json'),
});

export type PricingAuditRow = typeof pricingAuditLog.$inferSelect;

export const pricingListMeta = sqliteTable('pricing_list_meta', {
  coPrecio:  text('co_precio').primaryKey(),     // saTipoPrecio.co_precio, trimmed
  coMone:    text('co_mone').notNull(),          // currency chosen at creation (used until the list has rate rows)
  createdBy: text('created_by').notNull(),
  createdAt: integer('created_at').notNull(),    // unix ms
});
export type ListMeta = typeof pricingListMeta.$inferSelect;

// ── Pricing promotions ──────────────────────────────────────────────────
export const pricingPromotions = sqliteTable('pricing_promotions', {
  id:          integer('id').primaryKey({ autoIncrement: true }),
  name:        text('name').notNull(),
  reason:      text('reason'),
  kind:        text('kind', { enum: ['overlay', 'segment'] }).notNull(),
  coPrecio:    text('co_precio').notNull(),       // overlay: target list; segment: the promo list
  baseCoPrecio: text('base_co_precio'),           // segment only
  tipCli:      text('tip_cli'),                   // segment only: the special segment
  startsOn:    text('starts_on').notNull(),
  endsOn:      text('ends_on').notNull(),
  cancelledAt: integer('cancelled_at'),           // unix ms; null = not cancelled
  createdBy:   text('created_by').notNull(),
  createdAt:   integer('created_at').notNull(),
});
export type Promotion = typeof pricingPromotions.$inferSelect;

export const pricingPromotionItems = sqliteTable('pricing_promotion_items', {
  id:           integer('id').primaryKey({ autoIncrement: true }),
  promotionId:  integer('promotion_id').notNull().references(() => pricingPromotions.id, { onDelete: 'cascade' }),
  coArt:        text('co_art').notNull(),
  coAlma:       text('co_alma'),                  // warehouse used (null until applied)
  promoMonto:   real('promo_monto').notNull(),
  regularMonto: real('regular_monto'),            // regular price at creation (null if unknown/rejected)
  applied:      integer('applied').notNull().default(0), // 0/1
  message:      text('message'),                  // failure/skip reason
  appliedFrom:  text('applied_from'),             // ISO: start of the promo row actually written in the ERP (null until applied)
  appliedTo:    text('applied_to'),               // ISO: end of that row
  cancelledOn:  text('cancelled_on'),             // ISO: day the item's cancellation was completed
}, t => ({ uniq: unique('pricing_promotion_items_uniq').on(t.promotionId, t.coArt) }));
export type PromotionItem = typeof pricingPromotionItems.$inferSelect;

export const pricingPromotionCustomers = sqliteTable('pricing_promotion_customers', {
  id:             integer('id').primaryKey({ autoIncrement: true }),
  promotionId:    integer('promotion_id').notNull().references(() => pricingPromotions.id, { onDelete: 'cascade' }),
  coCli:          text('co_cli').notNull(),
  previousTipCli: text('previous_tip_cli').notNull(),
  moved:          integer('moved').notNull().default(0),
}, t => ({ uniq: unique('pricing_promotion_customers_uniq').on(t.promotionId, t.coCli) }));
export type PromotionCustomer = typeof pricingPromotionCustomers.$inferSelect;

// ── Pricing expiry tracking ─────────────────────────────────────────────
export const pricingSweepRuns = sqliteTable('pricing_sweep_runs', {
  id:     integer('id').primaryKey({ autoIncrement: true }),
  runAt:  integer('run_at').notNull(),             // unix ms
  ok:     integer('ok').notNull(),                 // 0/1
  moved:  integer('moved').notNull().default(0),
  failed: integer('failed').notNull().default(0),
  error:  text('error'),
});
export type PricingSweepRun = typeof pricingSweepRuns.$inferSelect;

export const pricingAlertLog = sqliteTable('pricing_alert_log', {
  id:          integer('id').primaryKey({ autoIncrement: true }),
  promotionId: integer('promotion_id').notNull(),
  kind:        text('kind', { enum: ['ending_first', 'ending_last'] }).notNull(),
  sentOn:      text('sent_on').notNull(),          // YYYY-MM-DD
}, t => ({ uniq: unique('pricing_alert_log_uniq').on(t.promotionId, t.kind) }));
export type PricingAlertKind = typeof pricingAlertLog.$inferInsert['kind'];

export const pricingAlertSettings = sqliteTable('pricing_alert_settings', {
  id:         integer('id').primaryKey(),          // always 1
  enabled:    integer('enabled').notNull().default(1),
  daysAhead:  integer('days_ahead').notNull().default(7),
  recipients: text('recipients'),                  // JSON string[] or null
});

// ── Recipes / product costing module ───────────────────────────────

export const recipes = sqliteTable('recipes', {
  id:        integer('id').primaryKey({ autoIncrement: true }),
  coArt:     text('co_art').notNull().unique(),   // finished-good article this recipe produces (Profit Plus saArticulo.co_art)
  label:     text('label').notNull(),              // denormalized art_des snapshot, avoids a live ERP join on every list render
  active:    integer('active', { mode: 'boolean' }).notNull().default(true),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export type Recipe    = typeof recipes.$inferSelect;
export type NewRecipe = typeof recipes.$inferInsert;

export const recipeLines = sqliteTable('recipe_lines', {
  id:                integer('id').primaryKey({ autoIncrement: true }),
  recipeId:          integer('recipe_id').notNull().references(() => recipes.id, { onDelete: 'cascade' }),
  lineType:          text('line_type', { enum: ['erp_article', 'manual'] }).notNull(),
  coArt:             text('co_art'),                // set iff lineType === 'erp_article'
  manualLabel:       text('manual_label'),           // set iff lineType === 'manual', e.g. "Agua"
  quantity:          real('quantity').notNull(),     // amount of this ingredient per 1 unit of the recipe's finished good
  unit:              text('unit').notNull(),         // free-text display label (KG, LTS, UNID, ...) — no conversion engine in v1
  manualUnitCostUsd: real('manual_unit_cost_usd'),    // set iff lineType === 'manual'; USD cost per `unit`, defaults to 0 until the user sets a real figure
  sortOrder:         integer('sort_order').notNull().default(0),
});

export type RecipeLine    = typeof recipeLines.$inferSelect;
export type NewRecipeLine = typeof recipeLines.$inferInsert;

// ── Customer mapping fix ────────────────────────────────────────────

export const mappingApplyRuns = sqliteTable('mapping_apply_runs', {
  id:          text('id').primaryKey(),
  createdAt:   integer('created_at').notNull(),            // unix ms
  mappingFile: text('mapping_file').notNull(),
  target:      text('target').notNull().default(''),       // `${DB_SERVER}/${DB_NAME}` the run was applied to
  status:      text('status', { enum: ['pending', 'applied', 'failed', 'rolled_back'] }).notNull(),
  snapshot:    text('snapshot').notNull(),                 // JSON RunSnapshot: values BEFORE the run
});

// Production planning (spec 2026-12-13): a plan is a snapshot of suggestions taken from the DWH.
export const productionSkus = sqliteTable('production_skus', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
});

export const productionPlans = sqliteTable('production_plans', {
  id:            integer('id').primaryKey({ autoIncrement: true }),
  bakeDate:      text('bake_date').notNull().unique(),
  deliveryDates: text('delivery_dates').notNull(),   // JSON IsoDate[]
  skus:          text('skus').notNull(),             // JSON {code,name}[]
  errors:        text('errors').notNull(),           // JSON Record<sku, number | null>
  chains:        text('chains').notNull(),           // JSON {code,name}[]
  dataThrough:   text('data_through').notNull(),
  status:        text('status', { enum: ['draft', 'approved'] }).notNull().default('draft'),
  orderNumber:   integer('order_number').unique(),
  createdBy:     text('created_by').notNull(),
  createdAt:     integer('created_at').notNull(),
  approvedBy:    text('approved_by'),
  approvedAt:    integer('approved_at'),
});

export const productionPlanLines = sqliteTable('production_plan_lines', {
  id:           integer('id').primaryKey({ autoIncrement: true }),
  planId:       integer('plan_id').notNull().references(() => productionPlans.id, { onDelete: 'cascade' }),
  lineType:     text('line_type', { enum: ['regular', 'otros', 'consignacion'] }).notNull(),
  customerCode: text('customer_code').notNull(),     // '' for 'otros'
  sku:          text('sku').notNull(),
  deliveryDate: text('delivery_date').notNull(),
  suggested:    integer('suggested').notNull(),
  final:        integer('final').notNull(),
  average:      real('average'),                      // regular lines only; null on older plans
  median:       real('median'),
}, (t) => ({
  uniq: unique('production_plan_lines_unique').on(t.planId, t.lineType, t.customerCode, t.sku, t.deliveryDate),
}));

export const productionPlanCustomers = sqliteTable('production_plan_customers', {
  id:         integer('id').primaryKey({ autoIncrement: true }),
  planId:     integer('plan_id').notNull().references(() => productionPlans.id, { onDelete: 'cascade' }),
  code:       text('code').notNull(),
  name:       text('name').notNull(),
  sellerName: text('seller_name').notNull(),
  context:    text('context').notNull(),             // JSON SkuContext[]
  reviewed:   integer('reviewed', { mode: 'boolean' }).notNull().default(false),
}, (t) => ({
  uniq: unique('production_plan_customers_unique').on(t.planId, t.code),
}));

export const productionPlanFlags = sqliteTable('production_plan_flags', {
  id:           integer('id').primaryKey({ autoIncrement: true }),
  planId:       integer('plan_id').notNull().references(() => productionPlans.id, { onDelete: 'cascade' }),
  customerCode: text('customer_code').notNull(),
  sku:          text('sku').notNull(),
}, (t) => ({
  uniq: unique('production_plan_flags_unique').on(t.planId, t.customerCode, t.sku),
}));
