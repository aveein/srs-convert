import type { ConnectionType } from "@/lib/types";
import { Alert } from "./ui";

export function TokenGuidance({ type }: { type: ConnectionType }) {
  return type === "MCP" ? (
    <Alert tone="warning" title="MCP has a weekly request limit">
      Some Coda plans allow only about 30 MCP requests a week. Testing an MCP connection uses one of them, so tests run only
      when you click <strong>Test</strong>. Document content is currently extracted through the REST API only.
    </Alert>
  ) : (
    <Alert tone="info" title="Which REST token to use">
      Create a token in Coda under Account settings → API settings. Page content is read with Coda&apos;s page export, which
      starts with a <code>POST</code> request, so use a token with write access. A read-only token has not been tested and may not
      be enough. The app only uses <code>POST</code> to start page exports and never changes your document.
    </Alert>
  );
}
