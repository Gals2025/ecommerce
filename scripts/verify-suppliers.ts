// Isolated PostgreSQL. Never connects to DATABASE_URL. Run npm run test:suppliers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import type { Db } from "@/db";
import journal from "@/db/migrations/meta/_journal.json";
import { getInventorySnapshot } from "@/features/reports/service";
import {
  assignSupplierAlias, mergeDirectoryEntries, receivingOptions, saveDirectoryEntry, supplierDirectory, supplierReview,
} from "@/features/suppliers/service";
import { duplicatePairs, matchesSupplier, mergedContacts, similarKeys, supplierKey } from "@/lib/suppliers";
import { supplierSchema } from "@/validators";

const input = (name: string) => supplierSchema.parse({ name });
assert.equal(input("  Court \t Supply  ").name, "Court Supply");
assert.equal(supplierKey(" Court\u00a0Supply "), "courtsupply");
assert.notEqual(supplierKey("Court-2"), supplierKey("Court 2"));
assert(similarKeys("courtsupply", "courtsuply"));
assert(similarKeys("courtsupply", "corutsupply"));
assert(similarKeys("courtsupply", "corutsupplx"));
assert(!similarKeys("abcd", "abdc"));
assert(!similarKeys("court", "countx"));
assert.equal(mergedContacts(input("A"), [{ ...input("B"), phone: "123" }, { ...input("C"), phone: "456" }]).phone, null);

async function verify(pg: PGlite) {
  // The domain services use Drizzle's common PostgreSQL query builders.
  const db = drizzle(pg) as unknown as Db;
  const migration = (tag: string) => pg.exec(readFileSync(`db/migrations/${tag}.sql`, "utf8"));
  for (const { tag } of journal.entries) {
    if (tag === "0017_suppliers") break;
    await migration(tag);
  }
  await pg.exec(`
    INSERT INTO products (name, slug, base_price) VALUES ('Ball', 'ball', 5000);
    INSERT INTO product_variants (product_id, sku) SELECT id, 'TEST-1' FROM products WHERE slug = 'ball';
    INSERT INTO inventory_locations (code, name) VALUES ('SUPTEST', 'Supplier test');
    INSERT INTO inventory_balances (variant_id, location_id, on_hand)
      SELECT v.id, l.id, 42 FROM product_variants v, inventory_locations l WHERE v.sku = 'TEST-1' AND l.code = 'SUPTEST';
    INSERT INTO inventory_movements (variant_id, reason, supplier, qty_on_hand_change, unit_cost)
      SELECT id, 'OPENING_STOCK', names.name, 2, 100 FROM product_variants,
        (VALUES ('Court Supply'), ('Court  Supply'), ('Court SuppIy'), ('Historic'), (NULL)) names(name)
      WHERE sku = 'TEST-1';
  `);
  await migration("0017_suppliers");
  await pg.exec(`
    UPDATE suppliers SET name = 'Renamed' WHERE name = 'Historic';
    UPDATE suppliers SET email = 'keep@example.com' WHERE name = 'Court Supply';
    UPDATE suppliers SET phone = '555', email = 'old@example.com', is_active = false WHERE name = 'Court  Supply';
    INSERT INTO inventory_movements (variant_id, reason, supplier_id, supplier, qty_on_hand_change, unit_cost)
      SELECT v.id, 'STOCK_RECEIVED', s.id, 'Former name', 3, 100
      FROM product_variants v, suppliers s WHERE v.sku = 'TEST-1' AND s.name = 'Court  Supply';
    INSERT INTO inventory_movements (variant_id, reason, supplier, qty_on_hand_change, unit_cost)
      SELECT id, 'STOCK_RECEIVED', 'Former name', 1, cost
      FROM product_variants, generate_series(101, 112) cost WHERE sku = 'TEST-1';
  `);
  const ledger = async () => (await pg.query("SELECT * FROM inventory_movements ORDER BY id")).rows;
  const before = await ledger();
  await migration("0018_supplier_consolidation");
  const review = await supplierReview(db);
  const { rows, pending } = review;
  const keep = rows.find((s) => s.name === "Court Supply")!;
  const source = rows.find((s) => s.name === "Court  Supply")!;
  const typo = rows.find((s) => s.name === "Court SuppIy")!;
  assert.equal(rows.length, 4);
  assert.equal(source.units, 17);
  assert.equal(keep.units, 2);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].name, "Historic");
  assert(duplicatePairs(rows).some((pair) => pair.exact));
  assert(duplicatePairs(rows).some((pair) => !pair.exact));
  const [snapshot] = await getInventorySnapshot(db);
  assert.equal(snapshot.wac, 103);
  assert.equal(snapshot.costLayers.length, 10);
  await assert.rejects(pg.exec("INSERT INTO suppliers (name) VALUES (' COURT' || chr(160) || 'Supply ')"), { code: "23505" });
  await assert.rejects(pg.exec("INSERT INTO suppliers (name) VALUES ('formername')"), { code: "23505" });
  const selected = [keep, source];
  const stalePreview = [{ ...keep, receipts: 0 }, source];
  assert.match((await db.transaction((tx) => mergeDirectoryEntries(tx, "admin", keep.id, stalePreview))).error ?? "", /Receipts changed/);
  assert((await db.transaction((tx) => mergeDirectoryEntries(tx, "admin", keep.id, [keep, keep]))).error);
  assert((await db.transaction((tx) => saveDirectoryEntry(tx, "admin", null, input("Former name")))).error?.includes("inactive"));
  await assert.rejects(db.transaction(async (tx) => {
    assert.equal((await mergeDirectoryEntries(tx, "admin", keep.id, selected)).error, null);
    throw new Error("test rollback");
  }), /test rollback/);
  assert.equal((await supplierDirectory(db)).length, 4);
  const merge = () => db.transaction((tx) => mergeDirectoryEntries(tx, "admin", keep.id, selected));
  const attempts = await Promise.all([merge(), merge()]);
  assert.equal(attempts.filter((r) => r.error === null).length, 1);
  const after = await supplierReview(db);
  assert.equal(after.history.length, 1);
  assert.equal(after.history[0].email, "old@example.com");
  const merged = after.rows.find((s) => s.id === keep.id)!;
  assert.equal(merged.email, "keep@example.com");
  assert.equal(merged.phone, "555");
  assert.equal(merged.units, 19);
  assert(matchesSupplier(merged, "formername"));
  assert(!(await receivingOptions(db)).some((s) => s.id === source.id));
  assert((await db.transaction((tx) => mergeDirectoryEntries(tx, "admin", typo.id, [typo, keep]))).error);
  assert.equal((await db.transaction((tx) => mergeDirectoryEntries(tx, "admin", typo.id, [typo, merged]))).error, null);
  const second = await supplierReview(db);
  assert(second.history.every((r) => r.mergedIntoId === typo.id));
  const final = second.rows.find((s) => s.id === typo.id)!;
  assert.equal(final.units, 21);
  const assign = () => db.transaction((tx) => assignSupplierAlias(tx, "admin", pending[0].id, final));
  assert.equal((await assign()).error, null);
  assert((await assign()).error);
  const save = (name: string, id: string | null = null, token?: string) =>
    db.transaction((tx) => saveDirectoryEntry(tx, "admin", id, input(name), token));
  assert((await save("Courtsupply")).error);
  assert((await save("Other", source.id)).error);
  assert.equal((await save("Court Wholesale", final.id)).error, null);
  assert((await save("Court SuppIy")).error);
  const warning = await save("Court Wholesal");
  assert(warning.warning);
  assert((await save("Court Wholesales", null, warning.warning.token)).error);
  assert.equal((await save("Court Wholesal", null, warning.warning.token)).error, null);
  const [result] = await getInventorySnapshot(db);
  assert.equal(result.wac, snapshot.wac);
  assert.equal(result.value, snapshot.value);
  assert.equal(result.onHand, snapshot.onHand);
  assert.equal(result.costLayers.find((l) => l.unitCost === 100 && l.supplier === "Court Wholesale")?.qtyReceived, 11);
  assert.equal(result.costLayers.find((l) => l.supplier === null)?.qtyReceived, 2);
  assert.deepEqual(await ledger(), before);
  assert.equal((await pg.query("SELECT * FROM audit_logs WHERE action = 'inventory.supplier_merge'")).rows.length, 2);
  console.log("Supplier migration, matching, merge, rollback, assignment, valuation and ledger checks passed.");
}

const pg = new PGlite();
verify(pg).finally(() => pg.close()).catch((err) => { console.error(err); process.exitCode = 1; });
