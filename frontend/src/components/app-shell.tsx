"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { clearSession, useSession } from "@/lib/session";
import { cn, Spinner } from "./ui";

const NAV = [
  { href: "/", label: "Dashboard" },
  { href: "/import", label: "Import document" },
  { href: "/documents", label: "Documents" },
  { href: "/exports", label: "PDF exports" },
  { href: "/connections", label: "Coda connections" },
];

export function AppShell({ title, description, actions, children }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const session = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (session === null) router.replace("/login");
  }, [session, router]);

  if (!session) {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <Spinner label={session === null ? "Redirecting to sign in" : "Loading"} />
      </main>
    );
  }

  const signOut = () => {
    clearSession();
    router.replace("/login");
  };
  const active = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[15rem_1fr]">
      <aside className="border-b border-slate-200 bg-white lg:sticky lg:top-0 lg:h-screen lg:border-r lg:border-b-0">
        <div className="flex items-center justify-between px-5 py-4 lg:block">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white">C</span>
            <span className="font-semibold tracking-tight">Coda to PDF</span>
          </Link>
          <button className="text-sm font-medium text-slate-600 hover:text-indigo-700 lg:hidden" onClick={signOut}>
            Sign out
          </button>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:pb-0" aria-label="Main">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium",
                active(item.href) ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900",
              )}
              aria-current={active(item.href) ? "page" : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="hidden px-5 py-4 lg:absolute lg:bottom-0 lg:block lg:w-full lg:border-t lg:border-slate-100">
          <p className="truncate text-xs text-slate-500" title={session.email}>
            {session.email}
          </p>
          <button
            className="mt-1 text-sm font-medium text-slate-700 hover:text-indigo-700"
            onClick={signOut}
          >
            Sign out
          </button>
        </div>
      </aside>
      <main className="min-w-0 px-5 py-6 sm:px-8 lg:py-8">
        <div className="mx-auto max-w-6xl">
          <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
              {description ? <p className="mt-1 text-sm text-slate-500">{description}</p> : null}
            </div>
            {actions}
          </header>
          {children}
        </div>
      </main>
    </div>
  );
}
