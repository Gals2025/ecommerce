import { and, asc, eq, gt, inArray, max, sql, sum } from "drizzle-orm";
import { db } from "@/db";
import { inventoryMovements, products, productVariants } from "@/db/schema";
import { PageGuard } from "@/components/admin/page-guard";
import { PageHeader } from "@/components/admin/page-header";
import Link from "next/link";
import { Card, buttonVariants } from "@/components/ui";
import { DbUnreachable, EmptyState } from "@/components/ui/empty-state";
import { formatManila } from "@/lib/datetime";

export const dynamic = "force-dynamic";

export default function BySupplierPage() {
  return (
    <PageGuard permission="inventory.adjust" page="/admin/inventory/by-supplier">
      <div>
        <PageHeader
          title="Inventory by supplier"
          actions={<Link href="/admin/inventory/suppliers" className={buttonVariants({ variant: "outline" })}>Suppliers</Link>}
          description="Total units received across all locations, including opening stock. Sales and reservations leave these totals unchanged."
        />
        <SupplierReceipts />
      </div>
    </PageGuard>
  );
}

async function SupplierReceipts() {
  const supplier = sql<string>`coalesce(nullif(trim(${inventoryMovements.supplier}), ''), 'Unknown supplier')`;
  let rows;
  try {
    rows = await db
      .select({
        supplier,
        productName: products.name,
        sku: productVariants.sku,
        received: sum(inventoryMovements.qtyOnHandChange).mapWith(Number),
        lastReceived: max(inventoryMovements.createdAt),
      })
      .from(inventoryMovements)
      .innerJoin(productVariants, eq(inventoryMovements.variantId, productVariants.id))
      .innerJoin(products, eq(productVariants.productId, products.id))
      .where(and(
        inArray(inventoryMovements.reason, ["STOCK_RECEIVED", "OPENING_STOCK"]),
        gt(inventoryMovements.qtyOnHandChange, 0),
      ))
      .groupBy(supplier, products.name, productVariants.sku)
      .orderBy(asc(products.name), asc(productVariants.sku));
  } catch {
    return <DbUnreachable />;
  }

  if (!rows.length) {
    return <EmptyState title="No receipts yet" description="Supplier totals appear after receiving stock." />;
  }

  const groups = new Map<string, { lines: typeof rows; total: number }>();
  for (const row of rows) {
    const group = groups.get(row.supplier) ?? { lines: [], total: 0 };
    group.lines.push(row);
    group.total += row.received;
    groups.set(row.supplier, group);
  }

  return (
    <div className="space-y-4">
      {[...groups].sort(([a], [b]) => a.localeCompare(b)).map(([name, { lines, total }]) => (
        <Card key={name}>
          <h2 className="break-words font-semibold">{name}</h2>
          <p className="text-xs text-gray-500">
            {lines.length} {lines.length === 1 ? "SKU" : "SKUs"} • {total} {total === 1 ? "unit" : "units"} received
          </p>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-gray-500">
                  <th className="py-1 font-medium">Product</th>
                  <th className="font-medium">SKU</th>
                  <th className="font-medium">Units received</th>
                  <th className="font-medium">Last received</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line.sku} className="border-t">
                    <td className="py-1">{line.productName}</td>
                    <td className="text-xs">{line.sku}</td>
                    <td className="font-medium">{line.received}</td>
                    <td>{formatManila(line.lastReceived, "MMM d, yyyy")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ))}
    </div>
  );
}
