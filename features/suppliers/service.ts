import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, type DbClient, type Tx } from "@/db";
import { supplierAliases, supplierReceipts as receipts, suppliers } from "@/db/schema";
import { audit } from "@/lib/audit";
import {
  mergedContacts, similarKeys, supplierKey, supplierKeys,
  type ReceiptSummary, type SupplierRow,
} from "@/lib/suppliers";
import type { SupplierInput } from "@/validators";

const identity = {
  id: suppliers.id, name: suppliers.name,
  aliases: sql<string[]>`coalesce((select json_agg(a.name order by a.name) from supplier_aliases a
    where a.supplier_id = suppliers.id and a.name <> suppliers.name), '[]'::json)`,
};

export function receivingOptions(client: DbClient = db) {
  return client.select(identity).from(suppliers)
    .where(and(isNull(suppliers.mergedIntoId), eq(suppliers.isActive, true))).orderBy(asc(suppliers.name));
}

const directoryFields = {
  ...identity, contactPerson: suppliers.contactPerson, phone: suppliers.phone, email: suppliers.email,
  address: suppliers.address, notes: suppliers.notes, isActive: suppliers.isActive,
  version: sql<string>`suppliers.xmin::text`,
};

export function supplierDirectory(client: DbClient = db) {
  return client.select(directoryFields).from(suppliers)
    .where(isNull(suppliers.mergedIntoId)).orderBy(asc(suppliers.name), asc(suppliers.id));
}

export async function supplierReview(client: DbClient = db) {
  const [rows, history, totals, pending] = await Promise.all([
    supplierDirectory(client),
    client.select({ ...directoryFields, mergedIntoId: suppliers.mergedIntoId, mergedAt: suppliers.updatedAt })
      .from(suppliers).where(sql`${suppliers.mergedIntoId} is not null`).orderBy(asc(suppliers.name)),
    client.select({
      id: sql<string>`coalesce(${receipts.supplierId}, ${receipts.aliasId})`,
      receipts: sql<number>`count(*)`.mapWith(Number),
      units: sql<number>`sum(${receipts.qtyOnHandChange})`.mapWith(Number),
      variants: sql<string[]>`json_agg(distinct ${receipts.variantId})`,
    }).from(receipts).groupBy(sql`coalesce(${receipts.supplierId}, ${receipts.aliasId})`),
    client.select({ id: supplierAliases.id, name: supplierAliases.name }).from(supplierAliases)
      .where(isNull(supplierAliases.supplierId)).orderBy(asc(supplierAliases.name)),
  ]);
  const byId = new Map<string, ReceiptSummary>(totals.map((row) => [row.id, row]));
  const empty = { receipts: 0, units: 0, variants: [] };
  return {
    rows: rows.map((row) => ({ ...row, ...(byId.get(row.id) ?? empty) })),
    pending: pending.map((row) => ({ ...row, ...(byId.get(row.id) ?? empty) })),
    history: history.map((row) => ({ ...row, mergedAt: row.mergedAt.toISOString() })),
  };
}

export type SupplierReview = Awaited<ReturnType<typeof supplierReview>>;

// Serialize infrequent directory changes, including the fuzzy-name recheck.
// Receiving still takes its regular row-level share lock.
async function lockDirectory(tx: Tx) {
  await tx.execute(sql`LOCK TABLE suppliers IN SHARE ROW EXCLUSIVE MODE`);
}

export async function saveDirectoryEntry(tx: Tx, actor: string, id: string | null, data: SupplierInput, confirmation?: string) {
  await lockDirectory(tx);
  const rows = await supplierDirectory(tx);
  const current = rows.find((r) => r.id === id);
  if (id && !current) return { error: "Supplier is no longer available. Refresh the directory." };
  const key = supplierKey(data.name);
  if (!current || current.name !== data.name) {
    const others = rows.filter((r) => r.id !== id);
    const existing = others.find((r) => supplierKeys(r).includes(key));
    if (existing) return { error: `Name already belongs to ${existing.name}${existing.isActive ? "" : " (inactive)"}.` };
    const [unassigned] = await tx.select({ id: supplierAliases.id }).from(supplierAliases)
      .where(and(isNull(supplierAliases.supplierId), sql`supplier_key(${supplierAliases.name}) = supplier_key(${data.name})`)).limit(1);
    if (unassigned) return { error: "This name has unassigned receipts. Review duplicates first." };
    const close = others.filter((r) => supplierKeys(r).some((other) => similarKeys(key, other)));
    const token = JSON.stringify([id, data.name, close.map((r) => [r.id, r.version])]);
    if (close.length && token !== confirmation) {
      return { error: "Similar suppliers found. Confirm only if this is a different supplier.",
        warning: { token, names: close.map((r) => r.name + (r.isActive ? "" : " (inactive)")) } };
    }
  }
  const [row] = id
    ? await tx.update(suppliers).set({ ...data, updatedAt: new Date() }).where(eq(suppliers.id, id)).returning({ id: suppliers.id })
    : await tx.insert(suppliers).values(data).returning({ id: suppliers.id });
  await audit(actor, id ? "inventory.supplier_update" : "inventory.supplier_create", "suppliers", row.id,
    { name: data.name, previousName: current?.name }, tx);
  return { error: null };
}

const stale = { error: "Supplier details changed. Refresh and review the selection again." };

export async function mergeDirectoryEntries(tx: Tx, actor: string, keepId: string, selected: (Pick<SupplierRow, "id" | "version"> & { receipts: number })[]) {
  const ids = selected.map((s) => s.id);
  if (!ids.includes(keepId) || ids.length < 2 || new Set(ids).size !== ids.length) return stale;
  await lockDirectory(tx);
  const rows = await tx.select(directoryFields).from(suppliers)
    .where(and(inArray(suppliers.id, ids), isNull(suppliers.mergedIntoId))).orderBy(asc(suppliers.id)).for("update");
  const keep = rows.find((r) => r.id === keepId);
  if (!keep || rows.length !== ids.length || rows.some((r) => !selected.some((s) => s.id === r.id && s.version === r.version))) return stale;
  // After the row locks, in-flight receiving transactions have committed or
  // rolled back. A new receipt must be included in the admin's preview.
  const counts = await tx.select({ id: receipts.supplierId, count: sql<number>`count(*)`.mapWith(Number) })
    .from(receipts).where(inArray(receipts.supplierId, ids)).groupBy(receipts.supplierId);
  const byId = new Map(counts.map((r) => [r.id, r.count]));
  if (selected.some((s) => s.receipts !== (byId.get(s.id) ?? 0))) {
    return { error: "Receipts changed. Refresh and review the updated totals before merging." };
  }
  const sources = ids.filter((id) => id !== keepId);
  const fields = mergedContacts(keep, rows);
  const updatedAt = new Date();
  // Flatten all earlier redirects. Preserve archived contact details and merge dates.
  const redirected = await tx.update(suppliers).set({ mergedIntoId: keepId })
    .where(inArray(suppliers.mergedIntoId, sources)).returning({ id: suppliers.id });
  await tx.update(suppliers).set({ mergedIntoId: keepId, isActive: false, updatedAt })
    .where(inArray(suppliers.id, sources));
  await tx.update(supplierAliases).set({ supplierId: keepId }).where(inArray(supplierAliases.supplierId, sources));
  await tx.update(suppliers).set({ ...fields, updatedAt }).where(eq(suppliers.id, keepId));
  await audit(actor, "inventory.supplier_merge", "suppliers", keepId, { before: rows, redirected, fields, counts }, tx);
  return { error: null };
}

export async function assignSupplierAlias(tx: Tx, actor: string, aliasId: string, target: Pick<SupplierRow, "id" | "version">) {
  await lockDirectory(tx);
  const [row] = await tx.select(directoryFields).from(suppliers)
    .where(and(eq(suppliers.id, target.id), isNull(suppliers.mergedIntoId))).for("update");
  if (!row || row.version !== target.version) return stale;
  const [alias] = await tx.update(supplierAliases).set({ supplierId: row.id })
    .where(and(eq(supplierAliases.id, aliasId), isNull(supplierAliases.supplierId))).returning();
  if (!alias) return stale;
  await tx.update(suppliers).set({ updatedAt: new Date() }).where(eq(suppliers.id, row.id));
  await audit(actor, "inventory.supplier_assign", "suppliers", row.id, { aliasId, name: alias.name }, tx);
  return { error: null };
}
