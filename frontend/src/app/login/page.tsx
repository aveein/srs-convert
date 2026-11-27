"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Card, Field, Input } from "@/components/ui";
import { errorMessage, post } from "@/lib/api";
import { saveSession, useSession } from "@/lib/session";

interface TokenResponse {
  accessToken: string;
  expiresIn: number;
  user: { id: string; email: string };
}

export default function LoginPage() {
  const router = useRouter();
  const session = useSession();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (session) router.replace("/");
  }, [session, router]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      if (mode === "register") await post("/auth/register", { email, password });
      const result = await post<TokenResponse>("/auth/login", { email, password });
      saveSession({ token: result.accessToken, email: result.user.email, expiresAt: Date.now() + result.expiresIn * 1000 });
      router.replace("/");
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 font-bold text-white">C</span>
          <span className="text-lg font-semibold tracking-tight">Coda to PDF</span>
        </div>
        <Card className="p-6">
          <h1 className="text-xl font-semibold">{mode === "login" ? "Sign in" : "Create an account"}</h1>
          <p className="mt-1 text-sm text-slate-500">Convert Coda documents into searchable, validated PDFs.</p>
          <form className="mt-6 space-y-4" onSubmit={submit}>
            <Field label="Email">
              <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Password" hint={mode === "register" ? "At least 12 characters." : undefined}>
              <Input
                type="password"
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                required
                minLength={mode === "register" ? 12 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            {error ? <Alert tone="danger">{error}</Alert> : null}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
            </Button>
          </form>
          <p className="mt-5 text-center text-sm text-slate-500">
            {mode === "login" ? "No account yet?" : "Already have an account?"}{" "}
            <button
              type="button"
              className="font-medium text-indigo-700 hover:underline"
              onClick={() => {
                setMode(mode === "login" ? "register" : "login");
                setError(undefined);
              }}
            >
              {mode === "login" ? "Create one" : "Sign in"}
            </button>
          </p>
        </Card>
      </div>
    </main>
  );
}
