"use client";

import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { Alert, Badge, ButtonLink, Card, Empty, Spinner, statusTone } from "@/components/ui";
import { useApi } from "@/lib/api";
import { formatDate, label } from "@/lib/format";
import type { DocumentDetail, DocumentSummary, Paged } from "@/lib/types";

function DocumentRow({ document }: { document: DocumentSummary }) {
  const detail = useApi<DocumentDetail>(`/documents/${document.id}`);
  const manifest = detail.data?.manifest;
  return (
    <li>
      <Link href={`/documents/${document.id}`} className="flex flex-wrap items-center gap-3 px-5 py-4 hover:bg-slate-50">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-slate-900">{document.title}</p>
          <p className="mt-0.5 truncate text-xs text-slate-500">
            {document.sourceUrl} · Imported {formatDate(document.createdAt)}
          </p>
        </div>
        {manifest ? (
          <span className="text-xs text-slate-500 tabular-nums">
            {manifest.totalPages} pages · {manifest.totalTables} tables · {manifest.totalImages} images
          </span>
        ) : null}
        <Badge tone={statusTone(manifest?.status ?? "PENDING")}>{manifest ? label(manifest.status) : "Discovering"}</Badge>
      </Link>
    </li>
  );
}

export default function DocumentsPage() {
  const documents = useApi<Paged<DocumentSummary>>("/documents?limit=100");
  const items = [...(documents.data?.items ?? [])].reverse();
  return (
    <AppShell title="Documents" actions={<ButtonLink href="/import">Import a document</ButtonLink>}>
      <Card>
        {documents.loading ? (
          <div className="px-5">
            <Spinner />
          </div>
        ) : documents.error ? (
          <div className="p-5">
            <Alert tone="danger">{documents.error}</Alert>
          </div>
        ) : items.length === 0 ? (
          <div className="p-5">
            <Empty title="No documents yet">
              <Link className="font-medium text-indigo-700 hover:underline" href="/import">
                Import your first Coda document
              </Link>
            </Empty>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {items.map((document) => (
              <DocumentRow key={document.id} document={document} />
            ))}
          </ul>
        )}
      </Card>
    </AppShell>
  );
}
