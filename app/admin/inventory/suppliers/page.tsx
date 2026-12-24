import { asc } from "drizzle-orm";
import Link from "next/link";
import { PageGuard } from "@/components/admin/page-guard";
import { PageHeader } from "@/components/admin/page-header";
import { SupplierManager } from "@/components/admin/supplier-manager";
import { buttonVariants } from "@/components/ui";
import { DbUnreachable } from "@/components/ui/empty-state";
import { db } from "@/db";
import { suppliers } from "@/db/schema";

export const dynamic = "force-dynamic";

export default function SuppliersPage() {
  return (
    <PageGuard permission="inventory.adjust" page="/admin/inventory/suppliers">
      {(roles) => <Directory canManage={roles.includes("ADMIN") || roles.includes("SUPER_ADMIN")} />}
    </PageGuard>
  );
}

async function Directory({ canManage }: { canManage: boolean }) {
  let rows;
  try {
    rows = await db.select({
      id: suppliers.id, name: suppliers.name, contactPerson: suppliers.contactPerson,
      phone: suppliers.phone, email: suppliers.email, address: suppliers.address,
      notes: suppliers.notes, isActive: suppliers.isActive,
    }).from(suppliers).orderBy(asc(suppliers.name));
  } catch {
    return <DbUnreachable />;
  }

  return (
    <div>
      <PageHeader
        title="Suppliers"
        description="Only active suppliers appear in stock receiving. Past receipts keep the original supplier name."
        actions={<Link href="/admin/inventory/by-supplier" className={buttonVariants({ variant: "outline" })}>View receipts by supplier</Link>}
      />
      <SupplierManager rows={rows} canManage={canManage} />
    </div>
  );
}
