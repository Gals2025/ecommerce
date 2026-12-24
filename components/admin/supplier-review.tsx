"use client";

import { useMemo, useState } from "react";
import { assignHistoricalName, mergeSuppliers } from "@/actions/suppliers";
import { Button, Card, Input, Select } from "@/components/ui";
import { ConfirmationDialog } from "@/components/ui/dialog";
import type { SupplierReview } from "@/features/suppliers/service";
import { formatManila } from "@/lib/datetime";
import {
  contactFields, duplicatePairs, matchesSupplier, mergedContacts,
  type ReceiptSummary, type SupplierRow,
} from "@/lib/suppliers";

function counts(row: ReceiptSummary) {
  return `${row.receipts} receipts · ${row.variants.length} SKUs · ${row.units} units`;
}

function Contacts({ row }: { row: Pick<SupplierRow, keyof typeof contactFields> }) {
  return (
    <dl className="mt-2 space-y-1 break-words text-sm text-stone-600">
      {(Object.keys(contactFields) as (keyof typeof contactFields)[]).map((field) =>
        row[field] && <div key={field}>
          <dt className="inline font-medium">{contactFields[field]} </dt>
          <dd className="inline whitespace-pre-line">{row[field]}</dd>
        </div>
      )}
    </dl>
  );
}

function selection({ id, version }: SupplierRow) {
  return { id, version };
}

export function SupplierReviewPanel({ rows, pending, history }: SupplierReview) {
  const pairs = useMemo(() => duplicatePairs(rows), [rows]);
  const [ids, setIds] = useState<string[]>([]);
  const [keepId, setKeepId] = useState("");
  const [search, setSearch] = useState("");
  const [aliasId, setAliasId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [confirm, setConfirm] = useState<"merge" | "assign" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const selected = rows.filter((row) => ids.includes(row.id));
  const keep = selected.find((row) => row.id === keepId);
  const alias = pending.find((row) => row.id === aliasId);
  const target = rows.find((row) => row.id === targetId);
  const combined = {
    receipts: selected.reduce((n, row) => n + row.receipts, 0),
    units: selected.reduce((n, row) => n + row.units, 0),
    variants: [...new Set(selected.flatMap((row) => row.variants))],
  };

  function choose(next: string[]) {
    setIds(next);
    if (!next.includes(keepId)) setKeepId("");
    setMessage("");
    setError("");
  }

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (confirm === "merge" && keep && selected.length >= 2) {
        const result = await mergeSuppliers({ keepId, selected: selected.map((r) => ({ ...selection(r), receipts: r.receipts })) });
        if (result.error) return setError(result.error);
        choose([]);
        setMessage(`Merged ${selected.length} suppliers under ${keep.name}.`);
      } else if (confirm === "assign" && alias && target) {
        const result = await assignHistoricalName({ aliasId, target: selection(target) });
        if (result.error) return setError(result.error);
        setAliasId("");
        setTargetId("");
        setMessage(`Assigned ${alias.name} to ${target.name}.`);
      }
    } catch {
      setError("Could not verify the change. Refresh the page before trying again.");
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  return (
    <div className="space-y-4 text-sm">
      {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-900">{message}</p>}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
      {pending.length > 0 && (
        <Card>
          <h2 className="font-semibold">Unassigned historical names ({pending.length})</h2>
          <p className="my-2 text-stone-600">Choose the supplier that provided the stock under each historical name.</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="min-w-0 flex-1 basis-60">Historical name
              <Select value={aliasId} onChange={(e) => { setAliasId(e.target.value); setTargetId(""); }}>
                <option value="">Choose a name</option>
                {pending.map((row) => <option key={row.id} value={row.id}>{row.name} · {counts(row)}</option>)}
              </Select>
            </label>
            <label className="min-w-0 flex-1 basis-60">Assign to
              <Select value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                <option value="">Choose supplier</option>
                {rows.map((row) => <option key={row.id} value={row.id}>{row.name}{!row.isActive && " (inactive)"}</option>)}
              </Select>
            </label>
            <Button disabled={busy || !alias || !target} onClick={() => setConfirm("assign")}>Assign receipts</Button>
          </div>
        </Card>
      )}
      <Card>
        <h2 className="font-semibold">Suggested matches ({pairs.length})</h2>
        <p className="mt-1 text-stone-600">Suggestions include previous names. Select a pair to compare, or choose suppliers below.</p>
        <div className="mt-3 max-h-56 divide-y divide-stone-100 overflow-y-auto">
          {pairs.map(({ left, right, exact }) => (
            <div key={rows[left].id + rows[right].id} className="flex flex-wrap items-center gap-2 py-2">
              <div className="min-w-0 flex-1 basis-48 break-words">
                <p className="whitespace-pre-wrap font-medium">{rows[left].name} · {rows[right].name}</p>
                <p className="text-xs text-stone-500">{exact ? "Case or spacing" : "Similar spelling"}</p>
              </div>
              <Button variant="utility" size="sm" disabled={busy} onClick={() => {
                choose([rows[left].id, rows[right].id]);
                setKeepId("");
                setSearch("");
              }}>Compare</Button>
            </div>
          ))}
        </div>
      </Card>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">Select suppliers ({selected.length})</h2>
            <Button size="xs" variant="utility" disabled={!ids.length || busy} onClick={() => choose([])}>Clear</Button>
          </div>
          <Input type="search" aria-label="Search suppliers" placeholder="Search current or previous names"
            value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="mt-2 max-h-96 divide-y divide-stone-100 overflow-y-auto">
            {rows.filter((row) => matchesSupplier(row, search)).map((row) => (
              <label key={row.id} className="flex cursor-pointer items-start gap-3 py-3">
                <input type="checkbox" className="mt-1 size-4 shrink-0" disabled={busy} checked={ids.includes(row.id)}
                  onChange={(e) => choose(e.target.checked ? [...ids, row.id] : ids.filter((id) => id !== row.id))} />
                <span className="min-w-0 break-words">
                  <span className="whitespace-pre-wrap font-medium">{row.name}</span>{!row.isActive && " (inactive)"}
                  <span className="block text-xs text-stone-500">{counts(row)}</span>
                </span>
              </label>
            ))}
          </div>
        </Card>
        <Card>
          <h2 className="font-semibold">Choose supplier to keep</h2>
          {selected.length < 2 && <p className="mt-2 text-stone-600">Select at least two records to compare contact details and receipts.</p>}
          {selected.map((row) => (
            <label key={row.id} className="mt-3 block cursor-pointer break-words rounded-xl border p-3 has-checked:border-emerald-700 has-checked:bg-emerald-50">
              <input type="radio" name="keep" className="mr-2" disabled={busy} checked={keepId === row.id}
                onChange={() => setKeepId(row.id)} />
              <span className="whitespace-pre-wrap font-semibold">{row.name}</span> · {row.isActive ? "Active" : "Inactive"}
              <p className="text-xs text-stone-500">{counts(row)}</p>
              {!!row.aliases.length && <p className="mt-1 text-xs">Previous names · {row.aliases.join(", ")}</p>}
              <Contacts row={row} />
            </label>
          ))}
          {keep && selected.length >= 2 && (
            <div className="mt-4 break-words rounded-xl bg-stone-50 p-4">
              <h3 className="font-semibold">After merge · {keep.name}</h3>
              <p>{counts(combined)}</p>
              <Contacts row={mergedContacts(keep, selected)} />
              <p className="mt-3 text-stone-600">Only unambiguous missing details will be filled. All other records remain in merge history.</p>
              {!keep.isActive && <p className="mt-2 font-medium text-amber-800">This supplier will remain inactive and unavailable for receiving.</p>}
              <Button className="mt-3" disabled={busy} onClick={() => setConfirm("merge")}>Review merge</Button>
            </div>
          )}
        </Card>
      </div>
      <details className="rounded-xl border bg-white p-4">
        <summary className="cursor-pointer font-semibold">Merge history ({history.length})</summary>
        {history.map((row) => (
          <div key={row.id} className="mt-3 break-words border-t pt-3">
            <p className="font-medium">{row.name} → {rows.find((r) => r.id === row.mergedIntoId)?.name}</p>
            <p className="text-xs text-stone-500">Archived {formatManila(row.mergedAt)}</p>
            <Contacts row={row} />
          </div>
        ))}
      </details>
      <ConfirmationDialog open={!!confirm} onClose={() => { if (!busy) setConfirm(null); }} pending={busy}
        title={confirm === "merge" ? "Confirm supplier merge?" : "Confirm receipt assignment?"}
        confirmLabel={confirm === "merge" ? "Merge suppliers" : "Assign receipts"} onConfirm={submit}
        description={confirm === "merge"
          ? `Keep ${keep?.name} and archive ${selected.filter((r) => r.id !== keepId).map((r) => r.name).join(", ")}. All ${combined.receipts} matched receipts will appear under the retained supplier. This cannot be undone here.`
          : `Assign all ${alias?.receipts} receipts for “${alias?.name}” to ${target?.name} and reserve this spelling as an alias?`} />
    </div>
  );
}
