"use client";

import Link from "next/link";
import { useState } from "react";
import { AccountDialog, FanSessionPanel, useFanSession, type AuthMode } from "./fan-session";
import MatchList from "./match-list";

export default function Home() {
  const session = useFanSession();
  const [accountMode, setAccountMode] = useState<AuthMode>("login");
  const [accountOpen, setAccountOpen] = useState(false);
  const openAccount = (mode: AuthMode) => {
    setAccountMode(mode);
    setAccountOpen(true);
  };

  return (
    <main className="min-h-screen bg-zinc-50 text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <header className="border-b border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-4 sm:px-8">
          <Link
            href="/"
            className="rounded-md text-xl font-bold tracking-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-4"
            aria-label="Krikbuzz home"
          >
            Krik<span className="text-emerald-600">buzz</span>
          </Link>

          <nav aria-label="Account">
            <div className="flex items-center gap-3">
              {session.user ? (
                <button
                  type="button"
                  onClick={() => openAccount("login")}
                  className="rounded-lg px-3 py-2 text-sm font-semibold text-zinc-700 hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  {session.user.name}
                </button>
              ) : (
                <>
              <button
                type="button"
                onClick={() => openAccount("login")}
                className="rounded-lg px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                Log in
              </button>
              <button
                type="button"
                onClick={() => openAccount("signup")}
                className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
              >
                Sign up
              </button>
                </>
              )}
            </div>
          </nav>
        </div>
      </header>

      <section
        aria-labelledby="page-title"
        className="mx-auto max-w-7xl px-5 py-7 sm:px-8 sm:py-10"
      >
        <p className="text-sm font-semibold uppercase tracking-[0.16em] text-emerald-700 dark:text-emerald-400">
          Cricket, as it happens
        </p>

        <h1
          id="page-title"
          className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl"
        >
          Live Match Centre
        </h1>

        <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-600 dark:text-zinc-300">
          Live scores, ball-by-ball analysis, predictions and fan discussion.
        </p>

        <MatchList
          session={session}
          onOpenAccount={openAccount}
        />
      </section>
      <AccountDialog open={accountOpen} onClose={() => setAccountOpen(false)}>
        <FanSessionPanel token={session.token} user={session.user} isReady={session.isReady}
          mode={accountMode} onModeChange={setAccountMode}
          onSignIn={(token, user) => { session.signIn(token, user); setAccountOpen(false); }}
          onSignOut={() => { session.signOut(); setAccountOpen(false); }} />
      </AccountDialog>
    </main>
  );
}
