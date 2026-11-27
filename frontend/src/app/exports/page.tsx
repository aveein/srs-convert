"use client";

import { AppShell } from "@/components/app-shell";
import { ExportHistory, useExports } from "@/components/exports";
import { useApi } from "@/lib/api";
import type { DocumentSummary, Paged } from "@/lib/types";

export default function ExportsPage() {
  const exports = useExports();
  const documents = useApi<Paged<DocumentSummary>>("/documents?limit=100");
  const titles = new Map((documents.data?.items ?? []).map((d) => [d.id, d.title]));
  return (
    <AppShell title="PDF exports" description="Start a new export from a document's page.">
      <ExportHistory jobs={exports.items} loading={exports.loading} error={exports.error} titles={titles} onChanged={exports.reload} />
    </AppShell>
  );
}
