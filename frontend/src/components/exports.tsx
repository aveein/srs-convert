"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { api, downloadFile, errorMessage, post, useApi } from "@/lib/api";
import { formatBytes, formatDate, label, percent } from "@/lib/format";
import { DEFAULT_PDF_SETTINGS, type ExportJob, type ExportProgress, type Paged, type PdfSettings } from "@/lib/types";
import { Alert, Badge, Button, Card, CardBody, CardHeader, Checkbox, Empty, Field, Input, Progress, Select, Spinner, statusTone } from "./ui";

const ACTIVE = new Set(["PENDING", "PROCESSING"]);
export const isActiveExport = (job: ExportJob) => ACTIVE.has(job.status);

/** Exports, newest first, refreshed every few seconds so running exports update. */
export function useExports(documentId?: string) {
  const list = useApi<Paged<ExportJob>>("/exports?limit=100", 4000);
  const items = [...(list.data?.items ?? [])].reverse().filter((job) => !documentId || job.documentId === documentId);
  return { items, loading: list.loading, error: list.error, reload: list.reload };
}

const STAGE_ORDER = ["render", "merge", "validate"] as const;

function ExportStages({ job }: { job: ExportJob }) {
  const progress = useApi<ExportProgress>(`/exports/${job.id}/progress`, isActiveExport(job) ? 2000 : undefined);
  const current = progress.data?.job?.progress;
  if (!isActiveExport(job) || !current?.stage) {
    return isActiveExport(job) ? <p className="text-xs text-slate-500">Waiting for the worker…</p> : null;
  }
  const index = STAGE_ORDER.indexOf(current.stage as (typeof STAGE_ORDER)[number]);
  const stageValue = current.total ? percent(current.completed ?? 0, current.total) : 0;
  // Rendering is most of the work; merging and validation are quick.
  const overall = index <= 0 ? stageValue * 0.8 : index === 1 ? 80 + stageValue * 0.1 : 90 + stageValue * 0.1;
  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex justify-between text-xs text-slate-600">
        <span>
          {label(current.stage)}
          {current.total ? ` · ${current.completed ?? 0} of ${current.total}` : ""}
          {current.stage === "render" && current.message ? ` · ${current.message}` : ""}
        </span>
        <span className="tabular-nums">{Math.round(overall)}%</span>
      </div>
      <Progress value={overall} />
    </div>
  );
}

function ValidationSummary({ job }: { job: ExportJob }) {
  const result = job.validationResult;
  if (!result) return null;
  const checks: Array<[string, boolean]> = [
    ["Opens", result.opensSuccessfully],
    ["Searchable text", result.textExtracted],
    ["Page order", result.pageOrderValid],
    ["Images", result.requiredImagesPresent],
    ["No blank pages", result.unexpectedBlankPages === 0],
    ["Not truncated", !result.truncatedContentDetected],
  ];
  return (
    <div className="mt-2">
      <div className="flex flex-wrap gap-1.5">
        {checks.map(([name, ok]) => (
          <Badge key={name} tone={ok ? "success" : "warning"}>
            {ok ? "✓" : "!"} {name}
          </Badge>
        ))}
      </div>
      {result.issues.length ? (
        <ul className="mt-2 list-disc pl-5 text-xs text-amber-800">
          {result.issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function ExportRow({ job, showDocument, onChanged }: { job: ExportJob; showDocument?: string; onChanged: () => void }) {
  const [busy, setBusy] = useState<"download" | "retry">();
  const [error, setError] = useState<string>();
  const file = job.files?.[0];
  const fileName = file?.fileName ?? "export.pdf";
  const downloadable = job.status === "COMPLETED" || job.status === "NEEDS_REVIEW";

  async function download() {
    setBusy("download");
    setError(undefined);
    try {
      await downloadFile(`/exports/${job.id}/download`, fileName);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(undefined);
    }
  }

  async function retry() {
    setBusy("retry");
    setError(undefined);
    try {
      const progress = await api<ExportProgress>(`/exports/${job.id}/progress`);
      if (!progress.job || progress.job.status !== "FAILED") throw new Error("There is no failed step to retry. Start a new export instead.");
      await post(`/jobs/${progress.job.id}/retry`);
      onChanged();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate font-medium text-slate-900">{downloadable ? fileName : "PDF export"}</p>
            <Badge tone={statusTone(job.status)}>{label(job.status)}</Badge>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            {showDocument ? (
              <>
                <Link className="hover:text-indigo-700 hover:underline" href={`/documents/${job.documentId}`}>
                  {showDocument}
                </Link>{" "}
                ·{" "}
              </>
            ) : null}
            Created {formatDate(job.createdAt)}
            {job.pageCount ? ` · ${job.pageCount} pages` : ""}
            {job.fileSize ? ` · ${formatBytes(job.fileSize)}` : ""}
            {` · ${job.settings.paperSize === "LETTER" ? "Letter" : "A4"} ${job.settings.orientation === "LANDSCAPE" ? "landscape" : "portrait"}`}
          </p>
        </div>
        <div className="flex gap-2">
          {downloadable ? (
            <Button size="sm" onClick={download} disabled={Boolean(busy)}>
              {busy === "download" ? "Downloading…" : "Download PDF"}
            </Button>
          ) : null}
          {job.status === "FAILED" ? (
            <Button size="sm" variant="secondary" onClick={retry} disabled={Boolean(busy)}>
              {busy === "retry" ? "Retrying…" : "Retry"}
            </Button>
          ) : null}
        </div>
      </div>
      <ExportStages job={job} />
      {job.status === "NEEDS_REVIEW" ? (
        <div className="mt-2">
          <Alert tone="warning">Validation found possible problems. Download the PDF and check the issues listed below.</Alert>
        </div>
      ) : null}
      {job.status === "FAILED" && job.errorMessage ? (
        <div className="mt-2">
          <Alert tone="danger">{job.errorMessage}</Alert>
        </div>
      ) : null}
      <ValidationSummary job={job} />
      {error ? (
        <div className="mt-2">
          <Alert tone="danger">{error}</Alert>
        </div>
      ) : null}
    </li>
  );
}

export function ExportHistory({
  jobs,
  loading,
  error,
  titles,
  onChanged,
}: {
  jobs: ExportJob[];
  loading: boolean;
  error?: string;
  titles?: Map<string, string>;
  onChanged: () => void;
}) {
  return (
    <Card>
      <CardHeader title="Export history" description="Only exports that pass validation are marked Completed." />
      {loading ? (
        <CardBody>
          <Spinner />
        </CardBody>
      ) : error ? (
        <CardBody>
          <Alert tone="danger">{error}</Alert>
        </CardBody>
      ) : !jobs.length ? (
        <CardBody>
          <Empty title="No exports yet" />
        </CardBody>
      ) : (
        <ul className="divide-y divide-slate-100">
          {jobs.map((job) => (
            <ExportRow key={job.id} job={job} showDocument={titles?.get(job.documentId)} onChanged={onChanged} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function MarginInput({ name, value, onChange }: { name: string; value: number; onChange: (value: number) => void }) {
  return (
    <Field label={name}>
      <Input type="number" min={0} max={100} step={1} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </Field>
  );
}

export function ExportSettingsForm({ documentId, disabled, onStarted }: { documentId: string; disabled?: string; onStarted: () => void }) {
  const [settings, setSettings] = useState<PdfSettings>(DEFAULT_PDF_SETTINGS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const set = <K extends keyof PdfSettings>(key: K, value: PdfSettings[K]) => setSettings((current) => ({ ...current, [key]: value }));
  const margin = (side: keyof PdfSettings["margins"]) => (value: number) =>
    setSettings((current) => ({ ...current, margins: { ...current.margins, [side]: value } }));

  async function start(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await post("/exports", { documentId, settings });
      onStarted();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader title="Create a PDF" description="Rendered in the background with Chromium, then merged and validated." />
      <CardBody>
        <form className="space-y-4" onSubmit={start}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Paper size">
              <Select value={settings.paperSize} onChange={(e) => set("paperSize", e.target.value as PdfSettings["paperSize"])}>
                <option value="A4">A4</option>
                <option value="LETTER">Letter</option>
              </Select>
            </Field>
            <Field label="Orientation">
              <Select value={settings.orientation} onChange={(e) => set("orientation", e.target.value as PdfSettings["orientation"])}>
                <option value="PORTRAIT">Portrait</option>
                <option value="LANDSCAPE">Landscape</option>
              </Select>
            </Field>
          </div>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-slate-700">Margins (mm)</legend>
            <div className="grid grid-cols-4 gap-2">
              <MarginInput name="Top" value={settings.margins.top} onChange={margin("top")} />
              <MarginInput name="Right" value={settings.margins.right} onChange={margin("right")} />
              <MarginInput name="Bottom" value={settings.margins.bottom} onChange={margin("bottom")} />
              <MarginInput name="Left" value={settings.margins.left} onChange={margin("left")} />
            </div>
          </fieldset>
          <div className="grid gap-2 sm:grid-cols-3">
            <Checkbox label="Header and footer" checked={settings.includeHeaderFooter} onChange={(e) => set("includeHeaderFooter", e.target.checked)} />
            <Checkbox label="Page numbers" checked={settings.includePageNumbers} onChange={(e) => set("includePageNumbers", e.target.checked)} />
            <Checkbox label="Table of contents" checked={settings.includeTableOfContents} onChange={(e) => set("includeTableOfContents", e.target.checked)} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={`Image quality: ${Math.round(settings.imageQuality * 100)}%`} hint="100% keeps the original images.">
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={settings.imageQuality}
                onChange={(e) => set("imageQuality", Number(e.target.value))}
                className="w-full accent-indigo-600"
              />
            </Field>
            <Field label="Page breaks" hint="Each Coda page starts on a new PDF page in both modes.">
              <Select value={settings.pageBreakBehavior} onChange={(e) => set("pageBreakBehavior", e.target.value as PdfSettings["pageBreakBehavior"])}>
                <option value="NATURAL">Natural flow</option>
                <option value="PRESERVE_SOURCE">Keep blocks together</option>
              </Select>
            </Field>
          </div>
          {disabled ? <Alert tone="warning">{disabled}</Alert> : null}
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <Button type="submit" disabled={busy || Boolean(disabled)}>
            {busy ? "Starting…" : "Generate PDF"}
          </Button>
        </form>
      </CardBody>
    </Card>
  );
}
