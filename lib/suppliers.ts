import type { SupplierInput } from "@/validators";

export type SupplierOption = { id: string; name: string; aliases: string[] };
export type SupplierRow = SupplierOption & SupplierInput & { isActive: boolean; version: string };
export type ReceiptSummary = { receipts: number; units: number; variants: string[] };
export type ReviewSupplier = SupplierRow & ReceiptSummary;

export function supplierKey(name: string) {
  return name.toLowerCase().replace(/\s+/g, "");
}

export function matchesSupplier(row: SupplierOption, query: string) {
  const key = supplierKey(query);
  return [row.name, ...row.aliases].some((name) => supplierKey(name).includes(key));
}

// Bounded Damerau-Levenshtein (optimal string alignment). Adjacent transpositions count once.
export function similarKeys(a: string, b: string) {
  const length = Math.min(a.length, b.length);
  const limit = length >= 10 ? 2 : 1;
  if (length < 5 || a === b || Math.abs(a.length - b.length) > limit) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  let older = prev;
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let min = i;
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + Number(a[i - 1] !== b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        cost = Math.min(cost, older[j - 2] + 1);
      }
      row.push(cost);
      min = Math.min(min, cost);
    }
    if (min > limit) return false;
    older = prev;
    prev = row;
  }
  return prev[b.length] <= limit;
}

export function supplierKeys(row: SupplierOption) {
  return [...new Set([row.name, ...row.aliases].map(supplierKey))];
}

// Suggest pairs instead of assuming similarity is transitive.
export function duplicatePairs(rows: SupplierOption[]) {
  const keys = rows.map(supplierKeys);
  const pairs: { left: number; right: number; exact: boolean }[] = [];
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const exact = keys[i].some((key) => keys[j].includes(key));
      if (exact || keys[i].some((a) => keys[j].some((b) => similarKeys(a, b)))) {
        pairs.push({ left: i, right: j, exact });
      }
    }
  }
  return pairs.sort((a, b) => Number(b.exact) - Number(a.exact));
}

export const contactFields = {
  contactPerson: "Contact person", phone: "Phone", email: "Email", address: "Address", notes: "Notes",
} as const;

export function mergedContacts(keep: SupplierInput, selected: SupplierInput[]) {
  const fields = {} as Omit<SupplierInput, "name">;
  for (const field of Object.keys(contactFields) as (keyof typeof contactFields)[]) {
    const values = [...new Set(selected.map((row) => row[field]?.trim()).filter(Boolean))];
    fields[field] = keep[field]?.trim() || (values.length === 1 ? values[0]! : null);
  }
  return fields;
}
