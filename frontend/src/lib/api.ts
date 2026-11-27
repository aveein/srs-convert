"use client";

import { useCallback, useEffect, useState } from "react";
import { clearSession, currentToken, useSession } from "./session";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function messageFrom(body: unknown, status: number): { message: string; code?: string } {
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    const raw = record.message;
    const message = Array.isArray(raw) ? raw.join(". ") : typeof raw === "string" ? raw : undefined;
    return { message: message ?? `Request failed (${status})`, code: typeof record.code === "string" ? record.code : undefined };
  }
  return { message: `Request failed (${status})` };
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const token = currentToken();
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(`/api${path}`, { ...init, headers, cache: "no-store" });
  if (response.status === 401 && token) clearSession();
  if (!response.ok) {
    const body = await response.json().catch(() => undefined);
    const { message, code } = messageFrom(body, response.status);
    throw new ApiError(message, response.status, code);
  }
  return response;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await request(path, init);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export const post = <T,>(path: string, body?: unknown) =>
  api<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

/** Downloads a protected file through the API and saves it in the browser. */
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  const response = await request(path);
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  const name = match ? decodeURIComponent(match[1]) : fallbackName;
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : "Something went wrong";

export interface Loaded<T> {
  data?: T;
  error?: string;
  loading: boolean;
  /** When the data arrived (milliseconds), for rate estimates. */
  fetchedAt?: number;
  reload: () => void;
}

/**
 * Loads `path`. `poll` is a reload interval in milliseconds, or a function that
 * picks the next interval from the data (undefined stops polling). Pass a
 * function defined outside the component so it stays the same between renders.
 */
export function useApi<T>(path: string | null, poll?: number | ((data: T) => number | undefined)): Loaded<T> {
  const [state, setState] = useState<Omit<Loaded<T>, "reload">>({ loading: true });
  const [tick, setTick] = useState(0);
  // Requests wait until the browser session is known, so they carry the token.
  const token = useSession()?.token;

  useEffect(() => {
    if (!path || !token) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let next: number | undefined;
    const run = async () => {
      try {
        const data = await api<T>(path);
        if (cancelled) return;
        setState({ data, loading: false, fetchedAt: Date.now() });
        next = typeof poll === "function" ? poll(data) : poll;
      } catch (error) {
        if (cancelled) return;
        setState((previous) => ({ ...previous, error: errorMessage(error), loading: false }));
        // Keep trying after an error at a gentle pace.
        next = typeof poll === "function" ? 10_000 : poll;
      }
      if (next) timer = setTimeout(run, next);
    };
    void run();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [path, poll, tick, token]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  return { ...state, reload };
}
