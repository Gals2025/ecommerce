"use client";

import { useCallback, useState } from "react";
import { createSupplier, setSupplierActive, updateSupplier } from "@/actions/suppliers";
import { Button, Input, Select, Textarea } from "@/components/ui";
import { StatusBadge } from "@/components/ui/badge";
import { ConfirmationDialog, Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { matchesSupplier, type SupplierRow } from "@/lib/suppliers";

export function SupplierManager({ rows, canManage }: { rows: SupplierRow[]; canManage: boolean }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [editor, setEditor] = useState<SupplierRow | "new" | null>(null);
  const [deactivating, setDeactivating] = useState<SupplierRow | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState<{ token: string; names: string[] } | null>(null);
  const [message, setMessage] = useState("");
  const editing = editor === "new" ? null : editor;
  const search = query.trim().toLowerCase();
  const visible = rows.filter((row) =>
    (status === "all" || row.isActive === (status === "active")) &&
    (matchesSupplier(row, search) || [row.contactPerson, row.email, row.phone].some((s) => s?.toLowerCase().includes(search)))
  );

  const close = useCallback(() => {
    if (pending) return;
    setEditor(null);
    setDeactivating(null);
    setError("");
  }, [pending]);

  function openEditor(row: SupplierRow | "new") {
    setMessage("");
    setError("");
    setWarning(null);
    setEditor(row);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.currentTarget));
    setError("");
    setPending(true);
    try {
      const result = editing ? await updateSupplier(editing.id, input, warning?.token) : await createSupplier(input, warning?.token);
      setWarning("warning" in result && result.warning ? result.warning : null);
      if (result.error) return setError(result.error);
      setEditor(null);
      setQuery("");
      setStatus("all");
      setMessage(editing ? "Supplier updated." : "Supplier added.");
    } catch {
      setError("Could not save supplier. Please try again.");
    } finally {
      setPending(false);
    }
  }

  async function toggle(row: SupplierRow) {
    setDeactivating(null);
    setError("");
    setMessage("");
    setPending(true);
    try {
      const result = await setSupplierActive(row.id, !row.isActive);
      if (result.error) return setError(result.error);
      setMessage(`${row.name} ${row.isActive ? "deactivated" : "reactivated"}.`);
    } catch {
      setError("Could not change supplier status. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Input type="search" aria-label="Search suppliers" placeholder="Search name, contact, phone or email"
          className="min-w-0 flex-auto sm:max-w-md" value={query} onChange={(e) => setQuery(e.target.value)} />
        <Select aria-label="Supplier status" className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </Select>
        {canManage && <Button className="ml-auto" disabled={pending} onClick={() => openEditor("new")}>Add supplier</Button>}
      </div>
      {message && <p role="status" className="break-words text-sm text-emerald-800">{message}</p>}
      {error && !editor && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {!rows.length ? (
        <EmptyState title="No suppliers yet" description={canManage ? "Add a supplier to select them during stock receiving." : "An admin can add suppliers here."} />
      ) : !visible.length ? (
        <EmptyState title="No matching suppliers" description="Try another search or change the status filter." />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-soft">
          <table className="block w-full text-left text-sm md:table md:table-fixed">
            <thead className="hidden bg-stone-50 text-xs text-stone-600 md:table-header-group">
              <tr>
                <th className="p-4 font-medium">Supplier</th>
                <th className="p-4 font-medium">Contact</th>
                <th className="w-28 p-4 font-medium">Status</th>
                {canManage && <th className="w-48 p-4 text-right font-medium">Actions</th>}
              </tr>
            </thead>
            <tbody className="block divide-y divide-stone-200 md:table-row-group">
              {visible.map((row) => (
                <tr key={row.id} className="block space-y-2 p-4 align-top break-words md:table-row md:space-y-0 md:p-0">
                  <td className="block md:table-cell md:p-4">
                    <p className="whitespace-pre-wrap font-semibold">{row.name}</p>
                    {row.aliases.length > 0 && <p className="text-xs text-stone-500">Also known as {row.aliases.join(", ")}</p>}
                    {row.address && <p className="whitespace-pre-line text-stone-600">{row.address}</p>}
                    {row.notes && (
                      <details className="mt-1 text-xs text-stone-600">
                        <summary className="cursor-pointer">Notes</summary>
                        <p className="mt-1 whitespace-pre-line">{row.notes}</p>
                      </details>
                    )}
                  </td>
                  <td className="block md:table-cell md:p-4">
                    {row.contactPerson && <p>{row.contactPerson}</p>}
                    {row.phone && <a href={`tel:${row.phone}`} className="block text-emerald-800 hover:underline">{row.phone}</a>}
                    {row.email && <a href={`mailto:${row.email}`} className="block text-emerald-800 hover:underline">{row.email}</a>}
                    {!row.contactPerson && !row.phone && !row.email && <span className="text-stone-500">No contact details</span>}
                  </td>
                  <td className="block md:table-cell md:p-4"><StatusBadge status={row.isActive ? "Active" : "Inactive"} /></td>
                  {canManage && (
                    <td className="block md:table-cell md:p-4">
                      <div className="flex gap-2 md:justify-end">
                        <Button variant="utility" size="xs" disabled={pending} onClick={() => openEditor(row)}>Edit</Button>
                        <Button variant={row.isActive ? "utilityDanger" : "utility"} size="xs" disabled={pending}
                          onClick={() => row.isActive ? setDeactivating(row) : toggle(row)}>
                          {row.isActive ? "Deactivate" : "Reactivate"}
                        </Button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Dialog open={!!editor} onClose={close} title={editing ? "Edit supplier" : "Add supplier"}>
        <form onSubmit={save} className="max-h-[70dvh] space-y-3 overflow-y-auto p-1 text-sm">
          <label className="block">Supplier name *
            <Input name="name" required disabled={pending} maxLength={200} defaultValue={editing?.name} onChange={() => { setWarning(null); setError(""); }} />
          </label>
          <label className="block">Contact person
            <Input name="contactPerson" maxLength={200} defaultValue={editing?.contactPerson ?? ""} />
          </label>
          <label className="block">Contact number
            <Input name="phone" type="tel" maxLength={50} defaultValue={editing?.phone ?? ""} />
          </label>
          <label className="block">Email address
            <Input name="email" type="email" maxLength={254} defaultValue={editing?.email ?? ""} />
          </label>
          <label className="block">Address
            <Textarea name="address" rows={2} maxLength={500} defaultValue={editing?.address ?? ""} />
          </label>
          <label className="block">Notes
            <Textarea name="notes" rows={2} maxLength={1000} defaultValue={editing?.notes ?? ""} />
          </label>
          {error && <p role="alert" className="text-red-700">{error}</p>}
          {warning && <ul className="list-inside list-disc break-words rounded-lg bg-amber-50 p-3">
            {warning.names.map((name) => <li key={name}>{name}</li>)}
          </ul>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={pending} onClick={close}>Cancel</Button>
            <Button type="submit" disabled={pending}>{pending ? "Saving…" : warning ? "Confirm distinct supplier" : "Save supplier"}</Button>
          </div>
        </form>
      </Dialog>
      <ConfirmationDialog open={!!deactivating} title="Deactivate supplier?" confirmLabel="Deactivate" tone="danger"
        description={`${deactivating?.name} will be hidden from stock receiving. Past receipts will stay unchanged.`}
        onClose={close} onConfirm={() => deactivating && toggle(deactivating)} />
    </div>
  );
}
