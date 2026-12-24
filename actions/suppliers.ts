"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { suppliers } from "@/db/schema";
import { assignSupplierAlias, mergeDirectoryEntries, saveDirectoryEntry } from "@/features/suppliers/service";
import { audit } from "@/lib/audit";
import { requireAdmin } from "@/lib/rbac";
import { supplierSchema } from "@/validators";

function refreshSuppliers() {
  revalidatePath("/admin/inventory/suppliers");
  revalidatePath("/admin/inventory/suppliers/review");
  revalidatePath("/admin/inventory/receiving");
  revalidatePath("/admin/inventory/by-supplier");
  revalidatePath("/admin/reports/inventory");
}

async function saveSupplier(id: string | null, input: unknown, confirmation?: string) {
  const session = await requireAdmin();
  const parsed = supplierSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    const result = await db.transaction((tx) => saveDirectoryEntry(tx, session.user.id, id, parsed.data, confirmation));
    if (!result.error) refreshSuppliers();
    return result;
  } catch (error) {
    const cause = error instanceof Error ? error.cause ?? error : error;
    if (cause && typeof cause === "object" && "code" in cause && cause.code === "23505") {
      return { error: "Supplier name already exists. Check inactive suppliers and previous names." };
    }
    throw error;
  }
}

export async function createSupplier(input: unknown, confirmation?: string) {
  return saveSupplier(null, input, confirmation);
}

export async function updateSupplier(id: string, input: unknown, confirmation?: string) {
  return saveSupplier(z.uuid().parse(id), input, confirmation);
}

const selection = z.object({ id: z.uuid(), version: z.string().regex(/^\d+$/) });

export async function mergeSuppliers(input: unknown) {
  const session = await requireAdmin();
  const { keepId, selected } = z.object({ keepId: z.uuid(), selected: z.array(selection.extend({ receipts: z.number().int().nonnegative() })).min(2) }).parse(input);
  const result = await db.transaction((tx) => mergeDirectoryEntries(tx, session.user.id, keepId, selected));
  if (!result.error) refreshSuppliers();
  return result;
}

export async function assignHistoricalName(input: unknown) {
  const session = await requireAdmin();
  const { aliasId, target } = z.object({ aliasId: z.uuid(), target: selection }).parse(input);
  const result = await db.transaction((tx) => assignSupplierAlias(tx, session.user.id, aliasId, target));
  if (!result.error) refreshSuppliers();
  return result;
}

export async function setSupplierActive(id: string, active: boolean) {
  const session = await requireAdmin();
  id = z.uuid().parse(id);
  active = z.boolean().parse(active);
  const saved = await db.transaction(async (tx) => {
    const [row] = await tx.update(suppliers).set({ isActive: active, updatedAt: new Date() })
      .where(and(eq(suppliers.id, id), isNull(suppliers.mergedIntoId))).returning({ id: suppliers.id });
    if (!row) return false;
    await audit(session.user.id, active ? "inventory.supplier_activate" : "inventory.supplier_deactivate",
      "suppliers", row.id, { active }, tx);
    return true;
  });
  if (!saved) return { error: "Supplier no longer available." };
  refreshSuppliers();
  return { error: null };
}
