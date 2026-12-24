import Link from "next/link";
import { db } from "@/db";
import { inventoryBalances, inventoryLocations, products, productVariants } from "@/db/schema";
import { asc, eq, ilike, or } from "drizzle-orm";
import { PageHeader } from "@/components/admin/page-header";
import { PageGuard } from "@/components/admin/page-guard";
import { ExportButtons } from "@/components/admin/export-buttons";
import { Button, buttonVariants, Input } from "@/components/ui";
import { Badge } from "@/components/ui/badge";
import { DbUnreachable, EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/cn";
import { isLowStock, isOutOfStock } from "@/lib/reports";

export const dynamic = "force-dynamic";

function StockBadge({ available, threshold }: { available: number; threshold: number | null }) {
  if (isOutOfStock(available)) return <Badge tone="red">Out of stock</Badge>;
  if (isLowStock(available, threshold)) return <Badge tone="yellow">Low stock</Badge>;
  return <Badge tone="green">In stock</Badge>;
}

export default async function AdminInventory({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const q = (Array.isArray(raw.q) ? raw.q[0] : raw.q ?? "").trim();
  let rows: {
    sku: string; productName: string; locationCode: string;
    onHand: number; reserved: number; threshold: number | null;
  }[] = [];
  let totals = { onHand: 0, reserved: 0, skus: 0 };
  try {
    const data = await db
      .select({
        sku: productVariants.sku,
        productName: products.name,
        locationCode: inventoryLocations.code,
        onHand: inventoryBalances.onHand,
        reserved: inventoryBalances.reserved,
        threshold: products.lowStockThreshold,
      })
      .from(inventoryBalances)
      .innerJoin(productVariants, eq(inventoryBalances.variantId, productVariants.id))
      .innerJoin(products, eq(productVariants.productId, products.id))
      .innerJoin(inventoryLocations, eq(inventoryBalances.locationId, inventoryLocations.id))
      .where(q ? or(
        ilike(products.name, `%${q}%`),
        ilike(products.slug, `%${q}%`),
        ilike(products.sku, `%${q}%`),
        ilike(productVariants.sku, `%${q}%`),
      ) : undefined)
      .orderBy(asc(products.name), asc(productVariants.sku));
    rows = data;
    totals = {
      onHand: data.reduce((s, r) => s + r.onHand, 0),
      reserved: data.reduce((s, r) => s + r.reserved, 0),
      skus: data.length,
    };
  } catch {
    return <DbUnreachable />;
  }
  return (
    <PageGuard permission="inventory.adjust" page="/admin/inventory">
    <div>
      <PageHeader
        title="Inventory overview"
        description={`${totals.skus} stocked SKU locations • ${totals.onHand} on hand • ${totals.reserved} reserved • ${totals.onHand - totals.reserved} available. Balances are never edited directly — use Receiving or Adjustments.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportButtons endpoint="/api/admin/exports/inventory" />
            <Link href="/admin/inventory/receiving"><Button>Receive stock</Button></Link>
            <Link href="/admin/inventory/adjustments"><Button>Adjust</Button></Link>
          </div>
        }
      />
      <div className="mb-3 flex flex-wrap gap-2 text-sm">
        <Link href="/admin/inventory/by-location" className={cn(buttonVariants({ variant: "utility" }), "no-underline")}>By location</Link>
        <Link href="/admin/inventory/by-supplier" className={cn(buttonVariants({ variant: "utility" }), "no-underline")}>By supplier</Link>
        <Link href="/admin/inventory/suppliers" className={cn(buttonVariants({ variant: "utility" }), "no-underline")}>Suppliers</Link>
        <Link href="/admin/inventory/movements" className={cn(buttonVariants({ variant: "utility" }), "no-underline")}>Movement history</Link>
        <Link href="/admin/inventory/low-stock" className={cn(buttonVariants({ variant: "utility" }), "no-underline")}>Low-stock report</Link>
        <Link href="/admin/inventory/out-of-stock" className={cn(buttonVariants({ variant: "utility" }), "no-underline")}>Out-of-stock report</Link>
      </div>
      <form method="get" className="mb-4 flex flex-wrap items-end gap-2 rounded-lg border p-3">
        <label className="w-full max-w-md text-xs">Search
          <Input name="q" defaultValue={q} placeholder="Name, SKU, slug…" />
        </label>
        <Button type="submit" variant="secondary" size="sm">Apply</Button>
        {q && <Link href="/admin/inventory" className="pb-1 text-sm text-gray-500 hover:underline">Reset</Link>}
      </form>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-left text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-3 py-2 font-medium">Product</th>
              <th className="px-3 py-2 font-medium">SKU</th>
              <th className="px-3 py-2 font-medium">Location</th>
              <th className="px-3 py-2 font-medium">On hand</th>
              <th className="px-3 py-2 font-medium">Reserved</th>
              <th className="px-3 py-2 font-medium">Available</th>
              <th className="px-3 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const available = r.onHand - r.reserved;
              return (
                <tr key={i} className="border-t">
                  <td className="px-3 py-2">{r.productName}</td>
                  <td className="px-3 py-2 text-xs">{r.sku}</td>
                  <td className="px-3 py-2 text-xs">{r.locationCode}</td>
                  <td className="px-3 py-2">{r.onHand}</td>
                  <td className="px-3 py-2">{r.reserved}</td>
                  <td className="px-3 py-2 font-medium">{available}</td>
                  <td className="whitespace-nowrap px-3 py-2">
                    <StockBadge available={available} threshold={r.threshold} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && (
        <div className="mt-3">
          <EmptyState
            title="No balances yet"
            description="Balances appear after receiving stock."
            action={
              <Link href="/admin/inventory/receiving"><Button size="sm">Receive stock</Button></Link>
            }
          />
        </div>
      )}
    </div>
    </PageGuard>
  );
}
