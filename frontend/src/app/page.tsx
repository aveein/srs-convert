"use client";

import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { Alert, Badge, ButtonLink, Card, CardBody, CardHeader, Empty, Spinner, Stat, statusTone } from "@/components/ui";
import { useApi } from "@/lib/api";
import { formatDate } from "@/lib/format";
import type { DashboardSummary } from "@/lib/types";

export default function DashboardPage() {
  const summary = useApi<DashboardSummary>("/dashboard", 10_000);
  const totals = summary.data?.totals;

  return (
    <AppShell
      title="Dashboard"
      description="Your Coda documents, their processing and PDF exports."
      actions={
        <ButtonLink href="/import">Import a document</ButtonLink>
      }
    >
      {summary.error && !summary.data ? <Alert tone="danger">{summary.error}</Alert> : null}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label="Documents" value={totals?.documents ?? "—"} />
        <Stat label="Discovered pages" value={totals?.pages ?? "—"} />
        <Stat label="Processing now" value={totals?.processing ?? "—"} />
        <Stat label="Completed exports" value={totals?.completedExports ?? "—"} />
        <Stat label="Failed jobs" value={totals?.failedJobs ?? "—"} hint={totals?.failedJobs ? "Open a document to retry" : undefined} />
      </div>

      <Card className="mt-6">
        <CardHeader title="Recent activity" description="Updates every 10 seconds." />
        <CardBody className="p-0">
          {summary.loading ? (
            <div className="px-5">
              <Spinner />
            </div>
          ) : !summary.data?.recentActivity.length ? (
            <div className="p-5">
              <Empty title="No activity yet">Import a Coda document to get started.</Empty>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {summary.data.recentActivity.map((item) => (
                <li key={item.id} className="flex flex-wrap items-start gap-3 px-5 py-3">
                  <Badge tone={statusTone(item.level)}>{item.level === "WARN" ? "Warning" : item.level === "ERROR" ? "Error" : "Info"}</Badge>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-slate-800">{item.message}</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {item.documentId ? (
                        <Link className="hover:text-indigo-700 hover:underline" href={`/documents/${item.documentId}`}>
                          {item.documentTitle ?? "Document"}
                        </Link>
                      ) : null}
                      {item.stage ? ` · ${item.stage}` : ""} · {formatDate(item.createdAt)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </AppShell>
  );
}
