"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Skeleton, Spinner } from "./skeleton";

export type FanUser = {
  id: string;
  name: string;
  email: string;
  role: "fan" | "admin";
};

type AuthResponse = { token: string; user: FanUser };
export type AuthMode = "login" | "signup";

function isAuthResponse(value: unknown): value is AuthResponse {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.token !== "string" || typeof record.user !== "object" || record.user === null) {
    return false;
  }
  const user = record.user as Record<string, unknown>;
  return (
    typeof user.id === "string" &&
    typeof user.name === "string" &&
    typeof user.email === "string" &&
    (user.role === "fan" || user.role === "admin")
  );
}

function isUserResponse(value: unknown): value is { user: FanUser } {
  if (typeof value !== "object" || value === null) return false;
  const user = (value as Record<string, unknown>).user;
  if (typeof user !== "object" || user === null) return false;
  const record = user as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.name === "string" &&
    typeof record.email === "string" &&
    (record.role === "fan" || record.role === "admin")
  );
}

export function useFanSession() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<FanUser | null>(null);
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
    const savedToken = window.sessionStorage.getItem("krikbuzz-session-token");
    if (!savedToken || !apiUrl) {
      queueMicrotask(() => setIsReady(true));
      return;
    }

    const controller = new AbortController();
    void fetch(`${apiUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${savedToken}` },
      cache: "no-store",
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
    })
      .then(async (response) => {
        if (response.status === 401) {
          window.sessionStorage.removeItem("krikbuzz-session-token");
          return;
        }
        if (!response.ok) throw new Error("Account service unavailable");
        const value: unknown = await response.json();
        if (!isUserResponse(value)) throw new Error("Invalid account response");
        setToken(savedToken);
        setUser(value.user);
      })
      .catch(() => { /* Preserve the token during temporary service outages. */ })
      .finally(() => {
        if (!controller.signal.aborted) setIsReady(true);
      });

    return () => controller.abort();
  }, []);

  const signIn = (nextToken: string, nextUser: FanUser) => {
    window.sessionStorage.setItem("krikbuzz-session-token", nextToken);
    setToken(nextToken);
    setUser(nextUser);
  };

  const signOut = () => {
    window.sessionStorage.removeItem("krikbuzz-session-token");
    setToken(null);
    setUser(null);
  };

  return { token, user, isReady, signIn, signOut };
}

export function FanSessionPanel({
  token,
  user,
  isReady,
  mode,
  onModeChange,
  onSignIn,
  onSignOut,
}: {
  token: string | null;
  user: FanUser | null;
  isReady: boolean;
  mode: AuthMode;
  onModeChange: (mode: AuthMode) => void;
  onSignIn: (token: string, user: FanUser) => void;
  onSignOut: () => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => requestRef.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const apiUrl = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
    if (!apiUrl) {
      setError("The API address is not configured.");
      return;
    }

    setBusy(true);
    setError(null);
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      const response = await fetch(`${apiUrl}/api/auth/${mode === "login" ? "login" : "signup"}`, {
        method: "POST",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "login" ? { email, password } : { name, email, password },
        ),
      });
      const value: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const message =
          typeof value === "object" && value !== null && "error" in value &&
          typeof value.error === "string"
            ? value.error
            : `Account request failed (${response.status}).`;
        throw new Error(message);
      }
      if (!isAuthResponse(value)) throw new Error("The API returned an invalid account response.");
      onSignIn(value.token, value.user);
      setPassword("");
    } catch (requestError) {
      if (!controller.signal.aborted) {
        setError(requestError instanceof TypeError || (requestError instanceof Error && requestError.name === "TimeoutError")
          ? "Cannot reach the account service. Please try again."
          : requestError instanceof Error ? requestError.message : "Could not access your account.");
      }
    } finally {
      setBusy(false);
    }
  }

  if (!isReady) return <Skeleton kind="panel" label="Checking your session" />;

  if (user && token) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl bg-emerald-50 p-4 dark:bg-emerald-950/40">
          <p className="font-semibold">{user.name}</p>
          <p className="mt-1 break-all text-sm text-zinc-600 dark:text-zinc-300">{user.email}</p>
        </div>
        <button type="button" onClick={onSignOut}
          className="min-h-11 w-full rounded-xl border border-zinc-300 font-semibold hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
          Sign out
        </button>
      </div>
    );
  }

  const inputClass = "mt-1.5 block min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 text-base text-zinc-950 outline-none focus:border-emerald-600 focus:ring-3 focus:ring-emerald-600/20 dark:border-zinc-700 dark:bg-zinc-950 dark:text-white";

  return (
    <div>
      <div className="mb-5 grid grid-cols-2 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800">
        {(["login", "signup"] as const).map((option) => (
          <button key={option} type="button" aria-pressed={mode === option}
            onClick={() => { onModeChange(option); setError(null); setShowPassword(false); }}
            className={`min-h-10 rounded-lg text-sm font-semibold focus-visible:outline-2 focus-visible:outline-emerald-600 ${mode === option ? "bg-white text-emerald-800 shadow-sm dark:bg-zinc-700 dark:text-emerald-200" : "text-zinc-600 dark:text-zinc-300"}`}>
            {option === "login" ? "Log in" : "Sign up"}
          </button>
        ))}
      </div>
      <form onSubmit={(event) => void submit(event)} className="space-y-4">
        {mode === "signup" && (
          <label className="block text-sm font-semibold">
            Display name
            <input name="name" required maxLength={120} autoComplete="name"
              value={name} onChange={(event) => setName(event.target.value)} className={inputClass} />
          </label>
        )}
        <label className="block text-sm font-semibold">
          Email address
          <input name="email" required type="email" maxLength={320} autoComplete="email"
            value={email} onChange={(event) => setEmail(event.target.value)} className={inputClass} />
        </label>
        <div>
          <label htmlFor="fan-password" className="block text-sm font-semibold">Password</label>
          <div className="relative">
            <input id="fan-password" name="password" required type={showPassword ? "text" : "password"}
              minLength={mode === "signup" ? 8 : 1} maxLength={128}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              value={password} onChange={(event) => setPassword(event.target.value)}
              className={`${inputClass} pr-16`} />
            <button type="button" aria-pressed={showPassword}
              onClick={() => setShowPassword((visible) => !visible)}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-xs font-semibold text-emerald-700 focus-visible:outline-2 focus-visible:outline-emerald-600 dark:text-emerald-300">
              {showPassword ? "Hide" : "Show"}
            </button>
          </div>
          {mode === "signup" && <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">Use at least 8 characters.</p>}
        </div>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}
        <button type="submit" disabled={busy}
          className="min-h-12 w-full rounded-xl bg-emerald-700 px-4 py-3 font-semibold text-white hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:opacity-60">
          {busy && <Spinner />}{busy ? "Please wait…" : mode === "login" ? "Log in to Krikbuzz" : "Create account"}
        </button>
      </form>
    </div>
  );
}

export function AccountDialog({ open, onClose, children }: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLInputElement>("input")?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog ref={dialogRef} aria-labelledby="account-dialog-title" onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className="account-dialog m-auto w-[calc(100%_-_2rem)] max-w-md rounded-3xl border border-zinc-200 bg-white p-0 text-zinc-950 shadow-2xl dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50">
      {open && (
        <div className="p-6 sm:p-8">
          <div className="mb-5 flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-700 dark:text-emerald-400">Krikbuzz fans</p>
              <h2 id="account-dialog-title" className="mt-2 text-2xl font-bold tracking-tight">Your fan account</h2>
              <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">Predict overs and join the live discussion.</p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close account dialog"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-xl hover:bg-zinc-200 focus-visible:outline-2 focus-visible:outline-emerald-600 dark:bg-zinc-800 dark:hover:bg-zinc-700">×</button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}
