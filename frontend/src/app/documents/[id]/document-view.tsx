"use client";

import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { ExportHistory, ExportSettingsForm, useExports } from "@/components/exports";
import { Alert, Badge, Button, Card, CardBody, CardHeader, Field, Input, Progress, Select, Spinner, Stat, statusTone } from "@/components/ui";
import { downloadFile, errorMessage, post, useApi } from "@/lib/api";
import { formatDate, formatDuration, label, percent } from "@/lib/format";
import type { Inventory, InventoryPage } from "@/lib/types";

const RUNNING = new Set(["PENDING", "PROCESSING"]);
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** Poll quickly while discovery or extraction is running, otherwise stop. */
function inventoryPoll(data: Inventory): number | undefined {
  const manifest = data.document.manifest;
  const job = data.extractionJob;
  return !manifest || RUNNING.has(manifest.status) || (job && RUNNING.has(job.status)) ? 3000 : undefined;
}

const EXTRACTION_STAGES = ["PAGE_EXTRACTION", "TABLE_EXTRACTION", "IMAGE_PROCESSING", "ATTACHMENT_DOWNLOAD"];

function StageRow({ name, done, failed, total, status }: { name: string; done: number; failed: number; total: number; status?: string }) {
  const value = percent(done + failed, total);
  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium text-slate-800">{name}</span>
        <span className="text-slate-500 tabular-nums">
          {status ? (
            <Badge tone={statusTone(status)}>{label(status)}</Badge>
          ) : (
            <>
              {done} of {total} done{failed ? <span className="text-red-600"> · {failed} failed</span> : null}
            </>
          )}
        </span>
      </div>
      {status ? (
        <Progress value={status === "COMPLETED" ? 100 : 0} tone={status === "COMPLETED" ? "success" : "info"} />
      ) : (
        <Progress value={value} tone={failed ? "danger" : value === 100 ? "success" : "info"} />
      )}
    </div>
  );
}

function ProcessingCard({ inventory, fetchedAt }: { inventory: Inventory; fetchedAt?: number }) {
  const manifest = inventory.document.manifest;
  const byType = new Map<string, { done: number; failed: number; total: number }>();
  for (const row of inventory.stages) {
    const entry = byType.get(row.type) ?? { done: 0, failed: 0, total: 0 };
    entry.total += row.count;
    if (row.status === "COMPLETED") entry.done += row.count;
    if (row.status === "FAILED" || row.status === "CANCELLED") entry.failed += row.count;
    byType.set(row.type, entry);
  }
  const extracting = manifest && manifest.status !== "DISCOVERED";
  const finished = manifest ? manifest.completedItems + manifest.failedItems : 0;
  const total = manifest ? finished + manifest.pendingItems : 0;
  const overall = percent(finished, total);
  const running = manifest?.status === "PROCESSING";

  // A rate from at least ten finished items and fifteen seconds is steady enough to show.
  let eta: string | undefined;
  const started = inventory.extractionJob?.createdAt;
  if (running && started && fetchedAt && finished >= 10 && manifest) {
    const elapsed = fetchedAt - Date.parse(started);
    if (elapsed > 15_000) eta = formatDuration((elapsed / finished) * manifest.pendingItems);
  }

  const currentStage = EXTRACTION_STAGES.find((type) => {
    const entry = byType.get(type);
    return entry && entry.done + entry.failed < entry.total;
  });

  return (
    <Card>
      <CardHeader
        title="Processing"
        description={
          !manifest
            ? "Discovering the page tree and tables…"
            : running
              ? `Current stage: ${label(currentStage ?? "PAGE_EXTRACTION")}`
              : manifest.status === "DISCOVERED"
                ? "Discovery is complete. Review the inventory, then start extraction."
                : `Extraction ${label(manifest.status).toLowerCase()}${manifest.completedAt ? ` · ${formatDate(manifest.completedAt)}` : ""}`
        }
      />
      <CardBody className="space-y-4">
        {extracting && manifest ? (
          <div className="rounded-lg bg-slate-50 px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm font-medium text-slate-800">Overall</p>
              <p className="text-sm text-slate-600 tabular-nums">
                {overall}% · {manifest.completedItems} done · {manifest.failedItems} failed · {manifest.pendingItems} remaining
                {eta ? ` · about ${eta} left` : ""}
              </p>
            </div>
            <div className="mt-2">
              <Progress value={overall} tone={manifest.failedItems ? "danger" : overall === 100 ? "success" : "info"} />
            </div>
          </div>
        ) : null}
        <StageRow name="Document discovery" done={0} failed={0} total={0} status={manifest ? "COMPLETED" : "PROCESSING"} />
        {EXTRACTION_STAGES.map((type) => {
          const entry = byType.get(type);
          return entry ? <StageRow key={type} name={label(type)} {...entry} /> : null;
        })}
        {manifest && !extracting ? <p className="text-sm text-slate-500">Extraction has not started.</p> : null}
      </CardBody>
    </Card>
  );
}

function PageTree({ pages }: { pages: InventoryPage[] }) {
  const [query, setQuery] = useState("");
  const [onlyIssues, setOnlyIssues] = useState(false);
  const ordered = useMemo(() => {
    const children = new Map<string | null, InventoryPage[]>();
    const ids = new Set(pages.map((p) => p.id));
    for (const page of pages) {
      const parent = page.parentPageId && ids.has(page.parentPageId) ? page.parentPageId : null;
      children.set(parent, [...(children.get(parent) ?? []), page]);
    }
    const out: Array<InventoryPage & { depth: number }> = [];
    const seen = new Set<string>();
    const visit = (parent: string | null, depth: number) => {
      for (const page of children.get(parent) ?? []) {
        if (seen.has(page.id)) continue;
        seen.add(page.id);
        out.push({ ...page, depth });
        visit(page.id, depth + 1);
      }
    };
    visit(null, 0);
    for (const page of pages) if (!seen.has(page.id)) out.push({ ...page, depth: 0 });
    return out;
  }, [pages]);

  const needle = query.trim().toLowerCase();
  const visible = ordered.filter(
    (page) =>
      (!needle || page.title.toLowerCase().includes(needle)) &&
      (!onlyIssues || page.status === "FAILED" || page.warnings.length > 0 || page.unsupported > 0),
  );
  const hidden = pages.filter((p) => p.hidden).length;

  return (
    <Card>
      <CardHeader
        title={`Pages (${pages.length})`}
        description={`All ${pages.length} pages are included in extraction and the PDF${hidden ? `, including ${hidden} hidden in Coda` : ""}.`}
        action={
          <div className="flex flex-wrap items-center gap-3">
            <Input className="h-8 w-48" placeholder="Search pages" value={query} onChange={(e) => setQuery(e.target.value)} />
            <label className="flex items-center gap-1.5 text-sm text-slate-600">
              <input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} />
              Only issues
            </label>
          </div>
        }
      />
      <div className="max-h-[32rem] overflow-y-auto">
        {visible.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-500">No pages match.</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {visible.map((page) => (
              <li key={page.id} className="flex flex-wrap items-center gap-2 py-2 pr-5" style={{ paddingLeft: `${1.25 + Math.min(page.depth, 8) * 1.1}rem` }}>
                <span className="min-w-0 flex-1 truncate text-slate-800" title={page.title}>
                  {page.depth > 0 ? <span className="mr-1 text-slate-300">└</span> : null}
                  {page.title}
                </span>
                {page.hidden ? <Badge>Hidden</Badge> : null}
                {page.contentType && page.contentType !== "canvas" ? <Badge tone="warning">{page.contentType}</Badge> : null}
                {page.images ? <span className="text-xs text-slate-500">{plural(page.images, "image")}</span> : null}
                {page.tables ? <span className="text-xs text-slate-500">{plural(page.tables, "table")}</span> : null}
                {page.attachments ? <span className="text-xs text-slate-500">{plural(page.attachments, "file")}</span> : null}
                {page.unsupported ? <Badge tone="warning">{page.unsupported} unsupported</Badge> : null}
                {page.warnings.length ? (
                  <span title={page.warnings.map((w) => w.message).join("\n")}>
                    <Badge tone="warning">{page.warnings.length} warning{page.warnings.length > 1 ? "s" : ""}</Badge>
                  </span>
                ) : null}
                <Badge tone={statusTone(page.status)}>{label(page.status)}</Badge>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

function TablesCard({ inventory }: { inventory: Inventory }) {
  const pageTitle = new Map(inventory.pages.map((p) => [p.id, p.title]));
  return (
    <Card>
      <CardHeader title={`Tables (${inventory.tables.length})`} description="Extracted as structured rows and columns, and printed as they appear on their page." />
      {inventory.tables.length === 0 ? (
        <CardBody>
          <p className="text-sm text-slate-500">This document has no tables.</p>
        </CardBody>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
              <tr>
                <th className="px-5 py-2 font-medium">Table</th>
                <th className="px-3 py-2 font-medium">Page</th>
                <th className="px-3 py-2 text-right font-medium">Columns</th>
                <th className="px-3 py-2 text-right font-medium">Rows</th>
                <th className="px-5 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {inventory.tables.map((table) => (
                <tr key={table.id}>
                  <td className="px-5 py-2 text-slate-800">{table.name}</td>
                  <td className="max-w-48 truncate px-3 py-2 text-slate-500">{pageTitle.get(table.pageId) ?? "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{table.columns}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{table.rows}</td>
                  <td className="px-5 py-2">
                    <Badge tone={statusTone(table.status)}>{label(table.status)}</Badge>
                    {table.warnings.length ? <span className="ml-2 text-xs text-amber-700">{table.warnings.join(" ")}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function MarkdownExportCard({ documentId, title, pages, disabled }: { documentId: string; title: string; pages: InventoryPage[]; disabled?: string }) {
  const [level, setLevel] = useState<"0" | "1">("0");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const topLevel = pages.filter((p) => !p.parentPageId).length;
  const ids = new Set(pages.filter((p) => !p.parentPageId).map((p) => p.id));
  const secondLevel = pages.filter((p) => p.parentPageId && ids.has(p.parentPageId)).length;
  const files = level === "0" ? topLevel : topLevel + secondLevel;

  async function download() {
    setBusy(true);
    setError(undefined);
    try {
      await downloadFile(`/documents/${documentId}/export/markdown?level=${level}`, `${title}-markdown.zip`);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title="Markdown export"
        description="A ZIP with one Markdown file per module, an index, and the images and attachments they use."
      />
      <CardBody>
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-64">
            <Field label="One file per" hint={`About ${files} Markdown files.`}>
              <Select value={level} onChange={(e) => setLevel(e.target.value as "0" | "1")}>
                <option value="0">Top-level page, with its subpages</option>
                <option value="1">Second-level page, with its subpages</option>
              </Select>
            </Field>
          </div>
          <div className="pb-6">
            <Button onClick={download} disabled={busy || Boolean(disabled)}>
              {busy ? "Preparing…" : "Download Markdown (.zip)"}
            </Button>
          </div>
        </div>
        {disabled ? <Alert tone="warning">{disabled}</Alert> : null}
        {error ? <Alert tone="danger">{error}</Alert> : null}
      </CardBody>
    </Card>
  );
}

export function DocumentView() {
  const { id } = useParams<{ id: string }>();
  const inventory = useApi<Inventory>(`/documents/${id}/inventory`, inventoryPoll);
  const exports = useExports(id);
  const [busy, setBusy] = useState<"extract" | "discover">();
  const [error, setError] = useState<string>();

  if (inventory.loading) {
    return (
      <AppShell title="Document">
        <Spinner />
      </AppShell>
    );
  }
  if (!inventory.data) {
    return (
      <AppShell title="Document">
        <Alert tone="danger">{inventory.error ?? "The document could not be loaded."}</Alert>
      </AppShell>
    );
  }

  const data = inventory.data;
  const { document } = data;
  const manifest = document.manifest;
  const running = Boolean(inventoryPoll(data));
  const extracted = manifest?.status === "COMPLETED" || manifest?.status === "FAILED";
  const unextracted = data.pages.filter((p) => p.status !== "COMPLETED").length;
  const images = Object.values(data.images).reduce((a, b) => a + b, 0);
  const attachments = Object.values(data.attachments).reduce((a, b) => a + b, 0);

  async function start(kind: "extract" | "discover") {
    setBusy(kind);
    setError(undefined);
    try {
      await post(`/documents/${id}/${kind}`);
      inventory.reload();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <AppShell
      title={document.title}
      description={
        <>
          <a className="hover:text-indigo-700 hover:underline" href={document.sourceUrl} target="_blank" rel="noreferrer">
            {document.sourceUrl}
          </a>{" "}
          · Coda ID {document.codaDocumentId} · {document.providerPreference === "AUTO" ? "Auto" : document.providerPreference}
        </>
      }
      actions={
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => start("discover")} disabled={running || Boolean(busy)}>
            {busy === "discover" ? "Starting…" : "Discover again"}
          </Button>
          <Button onClick={() => start("extract")} disabled={running || !manifest || Boolean(busy)}>
            {busy === "extract" ? "Starting…" : extracted ? "Extract again" : "Start extraction"}
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {inventory.error ? <Alert tone="warning">Could not refresh: {inventory.error}</Alert> : null}
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
          <Stat label="Pages" value={manifest?.totalPages ?? data.pages.length} />
          <Stat label="Tables" value={manifest?.totalTables ?? data.tables.length} />
          <Stat label="Table rows" value={manifest?.totalRows ?? 0} />
          <Stat label="Images" value={images} hint={extracted ? undefined : "Found during extraction"} />
          <Stat label="Attachments" value={attachments} hint={extracted ? undefined : "Found during extraction"} />
          <Stat
            label="Access"
            value={<Badge tone={manifest ? "success" : "info"}>{manifest ? "Accessible" : "Checking"}</Badge>}
            hint={manifest?.discoveredAt ? `Discovered ${formatDate(manifest.discoveredAt)}` : undefined}
          />
        </div>

        <ProcessingCard inventory={data} fetchedAt={inventory.fetchedAt} />

        {manifest?.status === "FAILED" ? (
          <Alert tone="danger" title="Some items failed">
            Pages or tables marked Failed were not extracted. Click <strong>Extract again</strong> to retry; the PDF cannot be created
            until every page is extracted.
          </Alert>
        ) : null}

        <div className="grid gap-6 xl:grid-cols-2">
          <ExportSettingsForm
            documentId={id}
            disabled={
              running
                ? "Wait for processing to finish."
                : !extracted
                  ? "Extract the document first."
                  : unextracted
                    ? `${unextracted} pages are not extracted yet. Extract again first.`
                    : undefined
            }
            onStarted={exports.reload}
          />
          <ExportHistory jobs={exports.items} loading={exports.loading} error={exports.error} onChanged={exports.reload} />
        </div>

        <MarkdownExportCard
          documentId={id}
          title={document.title}
          pages={data.pages}
          disabled={running ? "Wait for processing to finish." : !extracted || unextracted ? "Extract every page first." : undefined}
        />

        <PageTree pages={data.pages} />
        <TablesCard inventory={data} />
      </div>
    </AppShell>
  );
}
