"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { LiveFeedStatus } from "./use-live-feed";
import { Skeleton, Spinner } from "./skeleton";
import { VoiceInput } from "./voice-input";

const suggestions = [
  "What is the current score?",
  "Who is the top scorer?",
  "How many legal balls have been bowled?",
  "How many runs came in the last completed over?",
  "Who was last dismissed?",
];

export function AskPanel({ matchId, status }: { matchId: string; status: LiveFeedStatus }) {
  const id = useId();
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [retryUntil, setRetryUntil] = useState<number | null>(null);
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => () => requestRef.current?.abort(), [matchId]);

  useEffect(() => {
    if (!retryUntil) return;
    const timer = setTimeout(() => setRetryUntil(null), Math.max(0, retryUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [retryUntil]);

  async function ask(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy || retryUntil || status === "offline") return;
    const base = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
    if (!base) {
      setError("The API address is not configured.");
      return;
    }
    const controller = new AbortController();
    requestRef.current?.abort();
    requestRef.current = controller;
    setBusy(true);
    setError(null);
    setAnswer(null);
    try {
      const response = await fetch(`${base}/api/matches/${encodeURIComponent(matchId)}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: trimmed }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
      });
      if (response.status === 429) {
        const seconds = Number(response.headers.get("Retry-After")) || 60;
        setRetryUntil(Date.now() + Math.min(300, Math.max(1, seconds)) * 1_000);
        throw new Error("Too many questions. Please wait before asking again.");
      }
      if (response.status === 503) throw new Error("Ask the Match is temporarily unavailable. Please try again later.");
      if (!response.ok) throw new Error("Could not answer your question. Please try again.");
      const data: unknown = await response.json();
      if (typeof data !== "object" || data === null || !("answer" in data) || typeof data.answer !== "string") {
        throw new Error("The API returned an invalid answer.");
      }
      setAnswer(data.answer);
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : "Could not answer your question.");
      }
    } finally {
      if (requestRef.current === controller) {
        setBusy(false);
        requestRef.current = null;
      }
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void ask(question);
  }

  const disabled = busy || Boolean(retryUntil) || status === "offline";

  return (
    <section aria-label="Ask the Match" className="mt-5 border-t border-zinc-100 pt-4 dark:border-zinc-800">
      <h3 className="font-semibold">Ask the Match</h3>
      <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">
        Ask about the current innings using the recorded match data.
      </p>
      <div className="mt-3 flex flex-wrap gap-2" aria-label="Suggested questions">
        {suggestions.map((suggestion) => (
          <button key={suggestion} type="button" disabled={disabled}
            onClick={() => { setQuestion(suggestion); void ask(suggestion); }}
            className="rounded-full border border-zinc-300 px-3 py-2 text-left text-xs font-medium hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-emerald-600 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800">
            {suggestion}
          </button>
        ))}
      </div>
      <form onSubmit={submit} className="mt-4">
        <label htmlFor={id} className="text-sm font-semibold">Your question</label>
        <div className="mt-1 flex flex-col gap-2 sm:flex-row">
          <input id={id} value={question} onChange={(event) => setQuestion(event.target.value)}
            maxLength={300} disabled={busy} placeholder="Ask about this innings…"
            className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-emerald-600 dark:border-zinc-700" />
          <button type="submit" disabled={disabled || !question.trim()}
            className="rounded-lg bg-emerald-700 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-emerald-600 disabled:opacity-50">
            {busy && <Spinner />}{busy ? "Asking…" : "Ask"}
          </button>
        </div>
      </form>
      <VoiceInput onTranscript={setQuestion} disabled={disabled} />
      <div aria-live="polite" aria-atomic="true">
        {busy && <Skeleton kind="answer" label="Checking match data" />}
        {answer && <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100">{answer}</p>}
        {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
        {status === "offline" && <p className="mt-3 text-sm">Reconnect to ask a question.</p>}
      </div>
    </section>
  );
}
