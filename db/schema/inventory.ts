import {
  pgTable,
  pgView,
  type AnyPgColumn,
  text,
  integer,
  boolean,
  timestamp,
  uuid,
  index,
  uniqueIndex,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { productVariants } from "./catalog";
import { users } from "./auth";

export const suppliers = pgTable(
  "suppliers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    mergedIntoId: uuid("merged_into_id").references((): AnyPgColumn => suppliers.id),
    contactPerson: text("contact_person"),
    phone: text("phone"),
    email: text("email"),
    address: text("address"),
    notes: text("notes"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("suppliers_name_ck", sql`length(trim(${t.name})) > 0`),
    check("suppliers_merge_ck", sql`${t.mergedIntoId} IS NULL OR (${t.mergedIntoId} <> ${t.id} AND NOT ${t.isActive})`),
    index("suppliers_merged_into_idx").on(t.mergedIntoId),
    uniqueIndex("suppliers_name_uidx").on(sql`lower(trim(${t.name}))`).where(sql`${t.mergedIntoId} IS NULL`),
  ]
);

export const supplierAliases = pgTable("supplier_aliases", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  supplierId: uuid("supplier_id").references(() => suppliers.id),
  reservesKey: boolean("reserves_key").notNull().default(true),
}, (t) => [
  uniqueIndex("supplier_alias_exact_uidx").on(sql`lower(supplier_trim(${t.name}))`),
  uniqueIndex("supplier_alias_key_uidx").on(sql`supplier_key(${t.name})`).where(sql`${t.reservesKey}`),
  index("supplier_alias_owner_idx").on(t.supplierId),
]);

// Defined in migration 0018. One row per positive stock receipt, including opening stock.
export const supplierReceipts = pgView("supplier_receipts", {
  id: uuid("id").notNull(),
  variantId: uuid("variant_id").notNull(),
  qtyOnHandChange: integer("qty_on_hand_change").notNull(),
  unitCost: integer("unit_cost"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  reference: text("reference"),
  supplierId: uuid("supplier_id"),
  supplier: text("supplier"),
  aliasId: uuid("alias_id"),
}).existing();

export const inventoryLocations = pgTable(
  "inventory_locations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(), // e.g. WH-QC, STORE-MAKATI
    name: text("name").notNull().unique(), // e.g. Main Warehouse, Makati Store
    type: text("type").notNull().default("warehouse"), // warehouse | store
    address: text("address"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    check(
      "inventory_locations_type_ck",
      sql`${t.type} IN ('warehouse','store')`
    ),
  ]
);

// Renamed from inventory_levels (v1). available = on_hand - reserved (derived, never stored).
export const inventoryBalances = pgTable(
  "inventory_balances",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "cascade" }),
    locationId: uuid("location_id")
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: "cascade" }),
    onHand: integer("on_hand").notNull().default(0),
    reserved: integer("reserved").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("inventory_balances_variant_location_uidx").on(t.variantId, t.locationId),
    index("inventory_balances_location_idx").on(t.locationId),
    check("inventory_balances_on_hand_ck", sql`${t.onHand} >= 0`),
    check("inventory_balances_reserved_ck", sql`${t.reserved} >= 0`),
    check("inventory_balances_available_ck", sql`${t.reserved} <= ${t.onHand}`),
  ]
);

// Ledger: every balance change MUST insert a row here in the same transaction.
// Rows are append-only: application code MUST never UPDATE or DELETE them;
// corrections are recorded as new compensating movements.
export const MOVEMENT_TYPES = [
  "OPENING_STOCK",
  "STOCK_RECEIVED",
  "SALE",
  "CUSTOMER_RETURN",
  "SUPPLIER_RETURN",
  "DAMAGE",
  "LOSS",
  "ADJUSTMENT_IN",
  "ADJUSTMENT_OUT",
  "TRANSFER_IN",
  "TRANSFER_OUT",
  "RESERVATION",
  "RESERVATION_RELEASE",
  "ORDER_CANCELLATION",
  "REFUND_RESTOCK",
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const ADJUSTMENT_REASONS = [
  "physical_count",
  "damaged",
  "lost",
  "expired",
  "data_correction",
  "other",
] as const;
export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number];

export const inventoryMovements = pgTable(
  "inventory_movements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id),
    fromLocationId: uuid("from_location_id").references(() => inventoryLocations.id),
    toLocationId: uuid("to_location_id").references(() => inventoryLocations.id),
    qtyOnHandChange: integer("qty_on_hand_change").notNull().default(0), // signed
    qtyReservedChange: integer("qty_reserved_change").notNull().default(0), // signed
    balanceAfter: integer("balance_after"), // on_hand at the affected location after change
    reservedAfter: integer("reserved_after"), // reserved at the affected location after change
    // Receiving / provenance context (nullable; set on STOCK_RECEIVED / OPENING_STOCK)
    unitCost: integer("unit_cost"), // centavos
    supplierId: uuid("supplier_id").references(() => suppliers.id),
    supplier: text("supplier"), // Name at receipt time, including legacy free-text entries.
    reference: text("reference"),
    reason: text("reason").notNull(), // MovementType
    refType: text("ref_type"), // order|transfer|adjustment|return|receiving|product_create
    refId: text("ref_id"),
    note: text("note"),
    createdBy: text("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("inventory_movements_variant_idx").on(t.variantId, t.createdAt),
    index("inventory_movements_ref_idx").on(t.refType, t.refId),
    index("inventory_movements_ref_reason_idx").on(t.refType, t.refId, t.reason),
    index("inventory_movements_reason_idx").on(t.reason),
    check(
      "inventory_movements_reason_ck",
      sql`${t.reason} IN ('OPENING_STOCK','STOCK_RECEIVED','SALE','CUSTOMER_RETURN','SUPPLIER_RETURN','DAMAGE','LOSS','ADJUSTMENT_IN','ADJUSTMENT_OUT','TRANSFER_IN','TRANSFER_OUT','RESERVATION','RESERVATION_RELEASE','ORDER_CANCELLATION','REFUND_RESTOCK')`
    ),
    check("inventory_movements_unit_cost_ck", sql`${t.unitCost} IS NULL OR ${t.unitCost} >= 0`),
  ]
);
