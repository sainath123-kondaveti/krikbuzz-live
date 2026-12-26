"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type ChatMessage = {
  id: string;
  matchId: string;
  user: { id: string; name: string };
  text: string;
  createdAt: string;
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isChatMessage(value: unknown, matchId: string): value is ChatMessage {
  return record(value) && typeof value.id === "string" && value.matchId === matchId &&
    record(value.user) && typeof value.user.id === "string" && typeof value.user.name === "string" &&
    typeof value.text === "string" && typeof value.createdAt === "string" &&
    Number.isFinite(Date.parse(value.createdAt));
}

type HistoryPage = {
  messages: ChatMessage[];
  hasMore: boolean;
  nextCursor: string | null;
  latestCursor: string | null;
};

function parsePage(value: unknown, matchId: string): HistoryPage {
  if (!record(value) || !Array.isArray(value.messages) ||
    !value.messages.every((message) => isChatMessage(message, matchId)) ||
    typeof value.hasMore !== "boolean" ||
    !(value.nextCursor === null || typeof value.nextCursor === "string") ||
    !(value.latestCursor === null || typeof value.latestCursor === "string")) {
    throw new Error("Invalid chat history response.");
  }
  return value as HistoryPage;
}

function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

type Session = {
  controller: AbortController;
  initialized: boolean;
  latest: string;
  older: string | null;
  recovering: boolean;
  recoverAgain: boolean;
  loadingOlder: boolean;
  retryTimer?: ReturnType<typeof setTimeout>;
};

export function useChatHistory(matchId: string) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sessionRef = useRef<Session | null>(null);

  useEffect(() => {
    const session: Session = {
      controller: new AbortController(), initialized: false, latest: "start",
      older: null, recovering: false, recoverAgain: false, loadingOlder: false,
    };
    sessionRef.current = session;
    queueMicrotask(() => {
      if (session.controller.signal.aborted) return;
      setMessages([]);
      setLoading(true);
      setLoadingOlder(false);
      setHasOlder(false);
      setError(null);
    });
    return () => {
      session.controller.abort();
      if (session.retryTimer) clearTimeout(session.retryTimer);
      if (sessionRef.current === session) sessionRef.current = null;
    };
  }, [matchId]);

  const fetchPage = useCallback(async (session: Session, query: string) => {
    const base = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
    if (!base) throw new Error("The API address is not configured.");
    const response = await fetch(
      `${base}/api/matches/${encodeURIComponent(matchId)}/chat?limit=50${query}`,
      { signal: AbortSignal.any([session.controller.signal, AbortSignal.timeout(10_000)]), cache: "no-store" },
    );
    if (!response.ok) throw new Error("Could not load chat history.");
    return parsePage(await response.json(), matchId);
  }, [matchId]);

  const receiveMessage = useCallback((message: ChatMessage) => {
    if (!isChatMessage(message, matchId)) return;
    setMessages((current) => mergeMessages(current, [message]));
  }, [matchId]);

  const recover = useCallback(async function recoverHistory(): Promise<void> {
    const session = sessionRef.current;
    if (!session || session.controller.signal.aborted) return;
    if (session.recovering) {
      session.recoverAgain = true;
      return;
    }
    if (session.retryTimer) clearTimeout(session.retryTimer);
    session.recovering = true;
    try {
      do {
        session.recoverAgain = false;
        if (!session.initialized) {
          const page = await fetchPage(session, "");
          setMessages((current) => mergeMessages(current, page.messages));
          session.older = page.nextCursor;
          session.latest = page.latestCursor ?? "start";
          session.initialized = true;
          setHasOlder(Boolean(session.older));
        } else {
          let more = true;
          while (more && !session.controller.signal.aborted) {
            const page = await fetchPage(session, `&after=${encodeURIComponent(session.latest)}`);
            setMessages((current) => mergeMessages(current, page.messages));
            if (page.hasMore && (!page.latestCursor || page.latestCursor === session.latest)) {
              throw new Error("Chat pagination did not advance.");
            }
            session.latest = page.latestCursor ?? session.latest;
            more = page.hasMore;
          }
        }
      } while (session.recoverAgain && !session.controller.signal.aborted);
      if (!session.controller.signal.aborted) setError(null);
    } catch (failure) {
      if (!session.controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : "Could not load chat history.");
        session.retryTimer = setTimeout(() => void recoverHistory(), 5_000);
      }
    } finally {
      session.recovering = false;
      if (!session.controller.signal.aborted) setLoading(false);
    }
  }, [fetchPage]);

  const loadOlder = useCallback(async (beforeMerge?: () => void) => {
    const session = sessionRef.current;
    if (!session?.older || session.loadingOlder) return;
    session.loadingOlder = true;
    setLoadingOlder(true);
    try {
      const page = await fetchPage(session, `&before=${encodeURIComponent(session.older)}`);
      beforeMerge?.();
      setMessages((current) => mergeMessages(current, page.messages));
      session.older = page.nextCursor;
      setHasOlder(Boolean(session.older));
      setError(null);
    } catch (failure) {
      if (!session.controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : "Could not load older messages.");
      }
    } finally {
      session.loadingOlder = false;
      if (!session.controller.signal.aborted) setLoadingOlder(false);
    }
  }, [fetchPage]);

  return { messages, loading, loadingOlder, hasOlder, error, receiveMessage, recover, loadOlder };
}
