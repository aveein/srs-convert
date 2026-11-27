import Link from "next/link";

export default function Home() {
  return (
    <main className="min-h-screen px-6 py-10 sm:px-10 lg:px-16">
      <div className="mx-auto max-w-6xl">
        <header className="flex items-center justify-between border-b border-slate-200 pb-6">
          <Link className="flex items-center gap-3" href="/" aria-label="Coda to PDF home">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-lg font-bold text-white">
              C
            </span>
            <span className="text-lg font-semibold tracking-tight">
              Coda to PDF
            </span>
          </Link>
          <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-amber-800">
            Foundation phase
          </span>
        </header>

        <section className="grid gap-12 py-16 lg:grid-cols-[1.2fr_0.8fr] lg:items-center lg:py-24">
          <div>
            <p className="mb-4 text-sm font-semibold uppercase tracking-[0.18em] text-indigo-700">
              Document conversion workspace
            </p>
            <h1 className="max-w-2xl text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
              Bring your Coda documents into a searchable PDF.
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-8 text-slate-600">
              A structured export workflow is being built to preserve pages,
              tables, media, and document order—not just print a screenshot.
            </p>
            <div className="mt-8 inline-flex items-center gap-2 rounded-lg bg-white px-4 py-3 text-sm text-slate-700 shadow-sm ring-1 ring-slate-200">
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              Document import is not available yet
            </div>
          </div>

          <aside className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold">
                  Implementation progress
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  The base services are in place.
                </p>
              </div>
              <span className="rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
                Phase 1
              </span>
            </div>
            <ol className="mt-7 space-y-5">
              <li className="flex gap-3">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-700">
                  ✓
                </span>
                <div>
                  <p className="text-sm font-medium">
                    Application foundation
                  </p>
                  <p className="mt-1 text-sm text-slate-500">
                    Web app, API, database configuration
                  </p>
                </div>
              </li>
              <li className="flex gap-3">
                <span className="mt-0.5 h-5 w-5 shrink-0 rounded-full border-2 border-slate-200" />
                <div>
                  <p className="text-sm font-medium">
                    Coda discovery and extraction
                  </p>
                  <p className="mt-1 text-sm text-slate-500">
                    Pages, structured tables, and assets
                  </p>
                </div>
              </li>
              <li className="flex gap-3">
                <span className="mt-0.5 h-5 w-5 shrink-0 rounded-full border-2 border-slate-200" />
                <div>
                  <p className="text-sm font-medium">
                    Validated PDF exports
                  </p>
                  <p className="mt-1 text-sm text-slate-500">
                    Searchable output with progress reporting
                  </p>
                </div>
              </li>
            </ol>
          </aside>
        </section>

        <footer className="border-t border-slate-200 py-5 text-sm text-slate-500">
          No document content has been imported or processed in this version.
        </footer>
      </div>
    </main>
  );
}
