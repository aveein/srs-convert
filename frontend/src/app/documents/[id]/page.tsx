import { Suspense } from "react";
import { DocumentView } from "./document-view";

// The document ID is only known at request time, so the view waits inside Suspense.
export default function DocumentPage() {
  return (
    <Suspense fallback={<main className="p-8 text-sm text-slate-500">Loading document…</main>}>
      <DocumentView />
    </Suspense>
  );
}
