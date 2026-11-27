"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AppShell } from "@/components/app-shell";
import { TokenGuidance } from "@/components/token-guidance";
import { Alert, Button, Card, CardBody, CardHeader, Field, Input, Select } from "@/components/ui";
import { ApiError, errorMessage, post, useApi } from "@/lib/api";
import type { Connection, ConnectionTestResult, ProviderPreference } from "@/lib/types";

interface ImportResponse {
  document: { id: string; title: string; sourceUrl: string };
  extractionJobId: string;
  jobId: string;
}

const NEW_TOKEN = "__new__";

export default function ImportPage() {
  const router = useRouter();
  const connections = useApi<Connection[]>("/connections/coda");
  const [url, setUrl] = useState("");
  const [selected, setSelected] = useState<string>();
  const [token, setToken] = useState("");
  const [method, setMethod] = useState<ProviderPreference>("AUTO");
  const [busy, setBusy] = useState<"test" | "import">();
  const [result, setResult] = useState<{ tone: "success" | "danger" | "warning"; text: string; link?: string }>();

  const usable = (connections.data ?? []).filter((c) => c.status !== "REVOKED");
  // Default to the first saved REST connection once connections load.
  const connectionId = selected ?? usable.find((c) => c.connectionType === "REST")?.id ?? usable[0]?.id ?? NEW_TOKEN;
  const chosen = usable.find((c) => c.id === connectionId);
  const mismatch = chosen && method !== "AUTO" && chosen.connectionType !== method;

  /** An entered token is saved as a connection first; the API never queues work with a raw token. */
  async function resolveConnection(): Promise<string> {
    if (connectionId !== NEW_TOKEN) return connectionId;
    if (!token.trim()) throw new Error("Enter a Coda API token or choose a saved connection.");
    const type = method === "MCP" ? "MCP" : "REST";
    const created = await post<Connection>("/connections/coda", {
      name: `Token added ${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
      connectionType: type,
      token: token.trim(),
    });
    setSelected(created.id);
    setToken("");
    connections.reload();
    return created.id;
  }

  async function test() {
    setBusy("test");
    setResult(undefined);
    try {
      const id = await resolveConnection();
      const outcome = await post<ConnectionTestResult>(`/connections/coda/${id}/test`);
      setResult(
        outcome.valid
          ? { tone: "success", text: `Connection works${outcome.accountName ? `: signed in as ${outcome.accountName}` : ""}.` }
          : { tone: "danger", text: `Coda rejected the token (${outcome.errorCode ?? "unknown reason"}).` },
      );
    } catch (error) {
      setResult({ tone: "danger", text: errorMessage(error) });
    } finally {
      setBusy(undefined);
    }
  }

  async function importDocument(event: FormEvent) {
    event.preventDefault();
    setBusy("import");
    setResult(undefined);
    try {
      const id = await resolveConnection();
      const response = await post<ImportResponse>("/documents/import", { url: url.trim(), connectionId: id, providerPreference: method });
      router.push(`/documents/${response.document.id}`);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setResult({ tone: "warning", text: "This document has already been imported.", link: "/documents" });
      } else {
        setResult({ tone: "danger", text: errorMessage(error) });
      }
      setBusy(undefined);
    }
  }

  return (
    <AppShell title="Import a document" description="Discovery reads the page tree and tables first. You review them before extracting content.">
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <Card>
          <CardHeader title="Coda document" />
          <CardBody>
            <form className="space-y-5" onSubmit={importDocument}>
              <Field label="Document URL" hint="For example https://coda.io/d/Team-Handbook_dAbC123 or a docs.superhuman.com link.">
                <Input type="url" required placeholder="https://coda.io/d/…" value={url} onChange={(e) => setUrl(e.target.value)} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Connection">
                  <Select value={connectionId} onChange={(e) => setSelected(e.target.value)}>
                    {usable.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.connectionType === "REST" ? "REST" : "MCP"}
                        {c.status === "INVALID" ? ", invalid" : ""})
                      </option>
                    ))}
                    <option value={NEW_TOKEN}>Enter a new API token…</option>
                  </Select>
                </Field>
                <Field label="Access method">
                  <Select value={method} onChange={(e) => setMethod(e.target.value as ProviderPreference)}>
                    <option value="AUTO">Auto (recommended)</option>
                    <option value="REST">REST API</option>
                    <option value="MCP">MCP</option>
                  </Select>
                </Field>
              </div>
              {connectionId === NEW_TOKEN ? (
                <Field label="API token" hint="Saved encrypted as a new connection when you test or import.">
                  <Input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
                </Field>
              ) : null}
              {mismatch ? (
                <Alert tone="warning">The selected connection is {chosen?.connectionType}; choose a matching access method or Auto.</Alert>
              ) : null}
              {method === "MCP" ? (
                <Alert tone="warning">Content extraction through MCP is not available yet. Use Auto or REST API to convert the document.</Alert>
              ) : null}
              {result ? (
                <Alert tone={result.tone}>
                  {result.text}{" "}
                  {result.link ? (
                    <Link className="font-medium underline" href={result.link}>
                      Open documents
                    </Link>
                  ) : null}
                </Alert>
              ) : null}
              <div className="flex flex-wrap gap-3">
                <Button type="submit" disabled={Boolean(busy) || Boolean(mismatch)}>
                  {busy === "import" ? "Importing…" : "Import document"}
                </Button>
                <Button type="button" variant="secondary" onClick={test} disabled={Boolean(busy)}>
                  {busy === "test" ? "Testing…" : "Test connection"}
                </Button>
              </div>
            </form>
          </CardBody>
        </Card>
        <div className="space-y-4">
          <TokenGuidance type={chosen?.connectionType ?? (method === "MCP" ? "MCP" : "REST")} />
          <Alert tone="info" title="What happens next">
            The app finds every page, subpage and table. You then see the inventory and start extraction, which downloads page
            content, tables, images and attachments. Nothing is converted until you start it.
          </Alert>
        </div>
      </div>
    </AppShell>
  );
}
