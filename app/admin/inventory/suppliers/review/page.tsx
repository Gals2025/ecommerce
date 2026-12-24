import Link from "next/link";
import { PageGuard } from "@/components/admin/page-guard";
import { PageHeader } from "@/components/admin/page-header";
import { SupplierReviewPanel } from "@/components/admin/supplier-review";
import { buttonVariants } from "@/components/ui";
import { DbUnreachable } from "@/components/ui/empty-state";
import { supplierReview } from "@/features/suppliers/service";

export const dynamic = "force-dynamic";

export default function SupplierReviewPage() {
  return (
    <PageGuard roles={["ADMIN", "SUPER_ADMIN"]} page="/admin/inventory/suppliers/review">
      <Review />
    </PageGuard>
  );
}

async function Review() {
  let data;
  try {
    data = await supplierReview();
  } catch {
    return <DbUnreachable />;
  }
  return (
    <div>
      <PageHeader title="Review supplier duplicates"
        description="Compare suppliers, choose which record to keep, then confirm. Original receipts stay unchanged."
        actions={<Link className={buttonVariants({ variant: "outline" })} href="/admin/inventory/suppliers">Back to suppliers</Link>} />
      <SupplierReviewPanel {...data} />
    </div>
  );
}
