"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { suppliers } from "@/db/schema";
import { audit } from "@/lib/audit";
import { requireAdmin } from "@/lib/rbac";
import { supplierSchema } from "@/validators";

function refreshSuppliers() {
  revalidatePath("/admin/inventory/suppliers");
  revalidatePath("/admin/inventory/receiving");
}

async function saveSupplier(id: string | null, input: unknown) {
  const session = await requireAdmin();
  const parsed = supplierSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const data = parsed.data;
  try {
    const saved = await db.transaction(async (tx) => {
      const [row] = id
        ? await tx.update(suppliers).set({ ...data, updatedAt: new Date() })
            .where(eq(suppliers.id, id)).returning({ id: suppliers.id })
        : await tx.insert(suppliers).values(data).returning({ id: suppliers.id });
      if (!row) return false;
      await audit(session.user.id, id ? "inventory.supplier_update" : "inventory.supplier_create",
        "suppliers", row.id, { name: data.name }, tx);
      return true;
    });
    if (!saved) return { error: "Supplier not found." };
  } catch (error) {
    const cause = error instanceof Error ? error.cause ?? error : error;
    if (cause && typeof cause === "object" && "code" in cause && cause.code === "23505") {
      return { error: "Supplier name already exists. Check inactive suppliers too." };
    }
    throw error;
  }
  refreshSuppliers();
  return { error: null };
}

export async function createSupplier(input: unknown) {
  return saveSupplier(null, input);
}

export async function updateSupplier(id: string, input: unknown) {
  return saveSupplier(z.uuid().parse(id), input);
}

export async function setSupplierActive(id: string, active: boolean) {
  const session = await requireAdmin();
  id = z.uuid().parse(id);
  active = z.boolean().parse(active);
  const saved = await db.transaction(async (tx) => {
    const [row] = await tx.update(suppliers).set({ isActive: active, updatedAt: new Date() })
      .where(eq(suppliers.id, id)).returning({ id: suppliers.id });
    if (!row) return false;
    await audit(session.user.id, active ? "inventory.supplier_activate" : "inventory.supplier_deactivate",
      "suppliers", row.id, { active }, tx);
    return true;
  });
  if (!saved) return { error: "Supplier not found." };
  refreshSuppliers();
  return { error: null };
}
