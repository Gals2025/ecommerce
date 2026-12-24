import { supplierDirectory } from "@/features/suppliers/service";
import Link from "next/link";
import { PageGuard } from "@/components/admin/page-guard";
import { PageHeader } from "@/components/admin/page-header";
import { SupplierManager } from "@/components/admin/supplier-manager";
import { buttonVariants } from "@/components/ui";
import { DbUnreachable } from "@/components/ui/empty-state";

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
    rows = await supplierDirectory();
  } catch {
    return <DbUnreachable />;
  }

  return (
    <div>
      <PageHeader
        title="Suppliers"
        description="Only active suppliers appear in stock receiving. Past receipts keep the original supplier name."
        actions={<div className="flex flex-wrap gap-2">
          <Link href="/admin/inventory/by-supplier" className={buttonVariants({ variant: "outline" })}>View receipts by supplier</Link>
          {canManage && <Link href="/admin/inventory/suppliers/review" className={buttonVariants()}>Review duplicates</Link>}
        </div>}
      />
      <SupplierManager rows={rows} canManage={canManage} />
    </div>
  );
}
