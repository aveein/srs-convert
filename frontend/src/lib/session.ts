"use client";

import { useSyncExternalStore } from "react";

/** The signed-in user's bearer token, kept in localStorage for this browser. */
export interface Session {
  token: string;
  email: string;
  expiresAt: number;
}

const KEY = "coda-pdf.session";
const EVENT = "coda-pdf.session-change";

let cachedRaw: string | null | undefined;
let cachedSession: Session | null = null;

function read(): Session | null {
  const raw = window.localStorage.getItem(KEY);
  if (raw === cachedRaw) return cachedSession;
  cachedRaw = raw;
  try {
    const parsed = raw ? (JSON.parse(raw) as Session) : null;
    cachedSession = parsed && parsed.expiresAt > Date.now() ? parsed : null;
  } catch {
    cachedSession = null;
  }
  return cachedSession;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

export function saveSession(session: Session): void {
  window.localStorage.setItem(KEY, JSON.stringify(session));
  window.dispatchEvent(new Event(EVENT));
}

export function clearSession(): void {
  window.localStorage.removeItem(KEY);
  window.dispatchEvent(new Event(EVENT));
}

export function currentToken(): string | undefined {
  return typeof window === "undefined" ? undefined : read()?.token;
}

/** `undefined` while the browser state is not known yet (server render), else the session or null. */
export function useSession(): Session | null | undefined {
  return useSyncExternalStore(subscribe, read, () => undefined);
}
