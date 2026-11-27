"use client";

import { useState, type FormEvent } from "react";
import { AppShell } from "@/components/app-shell";
import { TokenGuidance } from "@/components/token-guidance";
import { Alert, Badge, Button, Card, CardBody, CardHeader, Empty, Field, Input, Select, Spinner, statusTone } from "@/components/ui";
import { api, errorMessage, post, useApi } from "@/lib/api";
import { formatDate, label } from "@/lib/format";
import type { Connection, ConnectionTestResult, ConnectionType } from "@/lib/types";

function ConnectionRow({ connection, onChanged }: { connection: Connection; onChanged: () => void }) {
  const [busy, setBusy] = useState<"test" | "update" | "delete">();
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string }>();
  const [replacing, setReplacing] = useState(false);
  const [token, setToken] = useState("");

  async function run(kind: "test" | "update" | "delete", work: () => Promise<void>) {
    setBusy(kind);
    setMessage(undefined);
    try {
      await work();
    } catch (error) {
      setMessage({ tone: "danger", text: errorMessage(error) });
    } finally {
      setBusy(undefined);
    }
  }

  const test = () =>
    run("test", async () => {
      const result = await post<ConnectionTestResult>(`/connections/coda/${connection.id}/test`);
      setMessage(
        result.valid
          ? { tone: "success", text: `Connected${result.accountName ? ` as ${result.accountName}` : ""}.` }
          : { tone: "danger", text: `Coda rejected this token (${result.errorCode ?? "unknown reason"}).` },
      );
      onChanged();
    });

  const replace = (event: FormEvent) => {
    event.preventDefault();
    void run("update", async () => {
      await api(`/connections/coda/${connection.id}`, { method: "PATCH", body: JSON.stringify({ token }) });
      setToken("");
      setReplacing(false);
      setMessage({ tone: "success", text: "Token replaced. Test the connection to confirm it works." });
      onChanged();
    });
  };

  const remove = () => {
    if (!window.confirm(`Remove the connection "${connection.name}"? Documents that use it will need a new connection.`)) return;
    void run("delete", async () => {
      await api(`/connections/coda/${connection.id}`, { method: "DELETE" });
      onChanged();
    });
  };

  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-slate-900">{connection.name}</p>
          <p className="mt-0.5 text-xs text-slate-500">
            {connection.connectionType === "REST" ? "REST API" : "MCP"} · Added {formatDate(connection.createdAt)} · Last tested{" "}
            {formatDate(connection.lastValidatedAt)}
          </p>
        </div>
        <Badge tone={statusTone(connection.status)}>{label(connection.status)}</Badge>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={test} disabled={Boolean(busy)}>
            {busy === "test" ? "Testing…" : "Test"}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setReplacing(!replacing)} disabled={Boolean(busy)}>
            Replace token
          </Button>
          <Button size="sm" variant="danger" onClick={remove} disabled={Boolean(busy)}>
            {busy === "delete" ? "Removing…" : "Remove"}
          </Button>
        </div>
      </div>
      {replacing ? (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={replace}>
          <div className="min-w-64 flex-1">
            <Field label="New token">
              <Input type="password" autoComplete="off" required value={token} onChange={(e) => setToken(e.target.value)} />
            </Field>
          </div>
          <Button type="submit" disabled={busy === "update" || !token.trim()}>
            {busy === "update" ? "Saving…" : "Save token"}
          </Button>
        </form>
      ) : null}
      {message ? (
        <div className="mt-3">
          <Alert tone={message.tone}>{message.text}</Alert>
        </div>
      ) : null}
    </li>
  );
}

export default function ConnectionsPage() {
  const connections = useApi<Connection[]>("/connections/coda");
  const [name, setName] = useState("");
  const [type, setType] = useState<ConnectionType>("REST");
  const [token, setToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  async function create(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(undefined);
    try {
      await post("/connections/coda", { name: name.trim(), connectionType: type, token });
      setName("");
      setToken("");
      connections.reload();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell title="Coda connections" description="Saved API tokens are encrypted and never shown again.">
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <Card>
          <CardHeader title="Saved connections" />
          {connections.loading ? (
            <CardBody>
              <Spinner />
            </CardBody>
          ) : connections.error ? (
            <CardBody>
              <Alert tone="danger">{connections.error}</Alert>
            </CardBody>
          ) : !connections.data?.length ? (
            <CardBody>
              <Empty title="No connections yet">Add a Coda API token to import documents.</Empty>
            </CardBody>
          ) : (
            <ul className="divide-y divide-slate-100">
              {connections.data.map((connection) => (
                <ConnectionRow key={connection.id} connection={connection} onChanged={connections.reload} />
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Add a connection" />
          <CardBody>
            <form className="space-y-4" onSubmit={create}>
              <Field label="Name">
                <Input required maxLength={191} value={name} placeholder="Work account" onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label="Connection type">
                <Select value={type} onChange={(e) => setType(e.target.value as ConnectionType)}>
                  <option value="REST">REST API (recommended)</option>
                  <option value="MCP">MCP</option>
                </Select>
              </Field>
              <Field label="API token">
                <Input type="password" autoComplete="off" required value={token} onChange={(e) => setToken(e.target.value)} />
              </Field>
              <TokenGuidance type={type} />
              {error ? <Alert tone="danger">{error}</Alert> : null}
              <Button type="submit" className="w-full" disabled={saving}>
                {saving ? "Saving…" : "Save connection"}
              </Button>
            </form>
          </CardBody>
        </Card>
      </div>
    </AppShell>
  );
}
