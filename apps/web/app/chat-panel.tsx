"use client";

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { isChatMessage, type useChatHistory } from "./use-chat-history";
import type { LiveFeedStatus } from "./use-live-feed";
import { Skeleton, Spinner } from "./skeleton";

export function ChatPanel({
  matchId, token, status, chat, onSignIn,
}: {
  matchId: string;
  token: string | null;
  status: LiveFeedStatus;
  chat: ReturnType<typeof useChatHistory>;
  onSignIn: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [retryUntil, setRetryUntil] = useState<number | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [lastReadId, setLastReadId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const followingRef = useRef(true);
  const anchorRef = useRef<{ element: HTMLElement; top: number } | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const lastMessage = chat.messages.at(-1);

  useEffect(() => () => {
    requestRef.current?.abort();
  }, [matchId, token]);

  useEffect(() => {
    if (!retryUntil) return;
    const timer = setTimeout(() => setRetryUntil(null), Math.max(0, retryUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [retryUntil]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const anchor = anchorRef.current;
    if (anchor && list.contains(anchor.element)) {
      list.scrollTop += anchor.element.getBoundingClientRect().top - anchor.top;
      anchorRef.current = null;
    } else if (followingRef.current) {
      list.scrollTop = list.scrollHeight;
    }
  }, [chat.messages]);

  function handleScroll() {
    const list = listRef.current;
    if (!list) return;
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 48;
    if (nearBottom || followingRef.current) setLastReadId(lastMessage?.id ?? null);
    followingRef.current = nearBottom;
    setAtBottom(nearBottom);
  }

  function jumpToLatest() {
    const list = listRef.current;
    if (!list) return;
    followingRef.current = true;
    setAtBottom(true);
    setLastReadId(lastMessage?.id ?? null);
    list.scrollTop = list.scrollHeight;
  }

  function loadOlder() {
    void chat.loadOlder(() => {
      const element = listRef.current?.querySelector<HTMLElement>("[data-chat-message]");
      if (element) anchorRef.current = { element, top: element.getBoundingClientRect().top };
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!token || !text || sending || retryUntil || status === "offline") return;
    const base = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
    if (!base) {
      setSubmitError("The API address is not configured.");
      return;
    }

    const controller = new AbortController();
    requestRef.current = controller;
    setSending(true);
    setSubmitError(null);
    try {
      const response = await fetch(`${base}/api/matches/${encodeURIComponent(matchId)}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ text }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
      });
      if (!response.ok) {
        if (response.status === 429) {
          const seconds = Number(response.headers.get("Retry-After")) || 10;
          setRetryUntil(Date.now() + Math.min(60, Math.max(1, seconds)) * 1_000);
          throw new Error("You’re sending messages too quickly. Please wait a moment.");
        }
        if (response.status === 401) throw new Error("Your session expired. Sign in again to send.");
        if (response.status === 422) throw new Error("This message was rejected by chat moderation. Please revise it.");
        if (response.status === 503) throw new Error("Chat moderation is unavailable. Please try again later.");
        throw new Error("Could not send your message. Please try again.");
      }
      const result: unknown = await response.json();
      if (typeof result !== "object" || result === null || !("message" in result) ||
        !isChatMessage(result.message, matchId)) {
        throw new Error("The server returned an invalid chat response.");
      }
      chat.receiveMessage(result.message);
      setDraft("");
    } catch (failure) {
      if (!controller.signal.aborted) {
        setSubmitError(failure instanceof Error && failure.name === "TimeoutError"
          ? "The request timed out. Check the chat before sending again."
          : failure instanceof Error ? failure.message : "Could not send your message.");
      }
    } finally {
      if (requestRef.current === controller) setSending(false);
      if (requestRef.current === controller) requestRef.current = null;
    }
  }

  return (
    <section aria-label="Fan chat" className="mt-5 border-t border-zinc-100 pt-4 dark:border-zinc-800">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Fan chat</h3>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          {status === "live" ? "Live" : status === "offline" ? "Offline" : "Connecting"}
        </span>
      </div>

      {chat.hasOlder && (
        <button type="button" onClick={loadOlder} disabled={chat.loadingOlder}
          className="mb-2 rounded-lg px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-50 focus-visible:outline-2 focus-visible:outline-emerald-600 disabled:opacity-50 dark:text-emerald-400 dark:hover:bg-zinc-800">
          {chat.loadingOlder && <Spinner />}{chat.loadingOlder ? "Loading older messages…" : "Load older messages"}
        </button>
      )}
      {chat.error && (
        <div role="alert" className="mb-3 text-sm text-red-700 dark:text-red-300">
          {chat.error}{" "}
          <button type="button" onClick={() => void chat.recover()} className="font-semibold underline">
            Retry
          </button>
        </div>
      )}
      <div ref={listRef} onScroll={handleScroll} tabIndex={0} aria-label="Chat messages"
        className="max-h-72 min-h-24 overflow-y-auto rounded-xl border border-zinc-200 focus-visible:outline-2 focus-visible:outline-emerald-600 dark:border-zinc-800">
        {chat.loading && (status === "offline" ? <p role="status" className="p-4 text-sm">Reconnect to load chat.</p> : <Skeleton kind="rows" label="Loading chat" />)}
        {!chat.loading && !chat.error && chat.messages.length === 0 && (
          <p className="p-4 text-sm text-zinc-500 dark:text-zinc-400">No messages yet. Start the conversation.</p>
        )}
        <ol className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {chat.messages.map((message) => (
            <li key={message.id} data-chat-message className="px-4 py-3 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-semibold">{message.user.name}</span>
                <time dateTime={message.createdAt} className="text-xs text-zinc-500 dark:text-zinc-400">
                  {new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </time>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words text-zinc-700 dark:text-zinc-200">{message.text}</p>
            </li>
          ))}
        </ol>
      </div>
      <div aria-live="polite">
        {!atBottom && lastMessage && lastMessage.id !== lastReadId && (
          <button type="button" onClick={jumpToLatest}
            className="mt-2 rounded-lg bg-emerald-100 px-3 py-2 text-sm font-semibold text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
            New messages · Jump to latest
          </button>
        )}
      </div>

      {!token ? (
        <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-300">
          <button type="button" onClick={onSignIn} className="font-semibold text-emerald-700 underline dark:text-emerald-400">Sign in</button> to join the chat.
        </p>
      ) : (
        <form onSubmit={submit} className="mt-4">
          <label htmlFor={`chat-input-${matchId}`} className="text-sm font-semibold">Message</label>
          <textarea id={`chat-input-${matchId}`} value={draft} onChange={(event) => setDraft(event.target.value)}
            maxLength={500} rows={2} disabled={sending} placeholder="Share your thoughts on the match…"
            aria-describedby={`chat-help-${matchId}`}
            className="mt-1 w-full resize-y rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-emerald-600 dark:border-zinc-700" />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
            <span id={`chat-help-${matchId}`} className="text-xs text-zinc-500 dark:text-zinc-400">
              {draft.length}/500 characters
            </span>
            <button type="submit" disabled={!draft.trim() || sending || Boolean(retryUntil) || status === "offline"}
              className="rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:cursor-not-allowed disabled:opacity-50">
              {sending && <Spinner />}{sending ? "Moderating and sending…" : "Send"}
            </button>
          </div>
          {status === "offline" && <p role="status" className="mt-2 text-sm">Reconnect to send messages.</p>}
          {submitError && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{submitError}</p>}
        </form>
      )}
    </section>
  );
}
