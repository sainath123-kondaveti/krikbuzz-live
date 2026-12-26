"use client";

import { useEffect, useRef, useState } from "react";

export type Ball = {
  id: string;
  matchId: string;
  seq: number;
  innings: number;
  overNumber: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  batterRuns: number;
  extras: number;
  extraType: "wide" | "no_ball" | "bye" | "leg_bye" | null;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  dismissedBatter: string | null;
  createdAt: string;
};

export type LiveFeedStatus =
  | "connecting"
  | "live"
  | "reconnecting"
  | "offline"
  | "error";

type FeedState = {
  balls: Ball[];
  lastAppliedSeq: number;
  status: LiveFeedStatus;
  error: string | null;
};

type HistoryPage = {
  balls: Ball[];
  nextSince: number | null;
};

type BallEnvelope = {
  type: "ball";
  seq: number;
  ball: Ball;
};

const emptyFeed = (): FeedState => ({
  balls: [],
  lastAppliedSeq: 0,
  status: "connecting",
  error: null,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isBall(value: unknown): value is Ball {
  if (!isRecord(value)) return false;

  return (
    typeof value.id === "string" &&
    typeof value.matchId === "string" &&
    Number.isSafeInteger(value.seq) &&
    Number.isSafeInteger(value.innings) &&
    Number.isSafeInteger(value.overNumber) &&
    Number.isSafeInteger(value.ballInOver) &&
    typeof value.batter === "string" &&
    typeof value.bowler === "string" &&
    Number.isSafeInteger(value.batterRuns) &&
    Number.isSafeInteger(value.extras) &&
    (value.extraType === null ||
      value.extraType === "wide" ||
      value.extraType === "no_ball" ||
      value.extraType === "bye" ||
      value.extraType === "leg_bye") &&
    Number.isSafeInteger(value.totalRuns) &&
    typeof value.isLegal === "boolean" &&
    typeof value.isWicket === "boolean" &&
    (value.dismissedBatter === null || typeof value.dismissedBatter === "string") &&
    typeof value.createdAt === "string"
  );
}

function parseHistoryPage(value: unknown): HistoryPage {
  if (
    !isRecord(value) ||
    !Array.isArray(value.balls) ||
    !value.balls.every(isBall) ||
    !(value.nextSince === null || Number.isSafeInteger(value.nextSince))
  ) {
    throw new Error("The API returned an invalid ball-history response.");
  }

  return {
    balls: value.balls,
    nextSince: value.nextSince as number | null,
  };
}

function parseBallEnvelope(value: unknown, matchId: string): BallEnvelope | null {
  if (
    !isRecord(value) ||
    value.type !== "ball" ||
    !Number.isSafeInteger(value.seq) ||
    !isBall(value.ball) ||
    value.ball.matchId !== matchId ||
    value.seq !== value.ball.seq
  ) {
    return null;
  }

  return value as BallEnvelope;
}

function getSocketUrl(apiBaseUrl: string, matchId: string, since: number): string {
  const url = new URL(`${apiBaseUrl}/ws`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("matchId", matchId);
  url.searchParams.set("since", String(since));
  return url.toString();
}

export function useLiveFeed(matchId: string): FeedState {
  const [feed, setFeed] = useState<FeedState>(emptyFeed);
  const lastAppliedSeqRef = useRef(0);
  const ballsRef = useRef<Ball[]>([]);

  useEffect(() => {
    const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
    const controller = new AbortController();
    const pendingEvents = new Map<number, Ball>();
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let reconnectAttempt = 0;
    let cancelled = false;
    let catchupPromise: Promise<void> | null = null;
    let bootstrapComplete = false;
    let bootstrapInProgress = false;

    lastAppliedSeqRef.current = 0;
    ballsRef.current = [];
    setFeed(emptyFeed());

    if (!apiBaseUrl) {
      setFeed({ ...emptyFeed(), status: "error", error: "The API address is not configured." });
      return () => controller.abort();
    }

    const commitContiguousEvents = (events: readonly Ball[]) => {
      for (const ball of events) {
        if (ball.seq > lastAppliedSeqRef.current) {
          pendingEvents.set(ball.seq, ball);
        }
      }

      let changed = false;
      while (pendingEvents.has(lastAppliedSeqRef.current + 1)) {
        const nextSeq = lastAppliedSeqRef.current + 1;
        const nextBall = pendingEvents.get(nextSeq);
        if (!nextBall) break;
        pendingEvents.delete(nextSeq);
        ballsRef.current = [...ballsRef.current, nextBall];
        lastAppliedSeqRef.current = nextSeq;
        changed = true;
      }

      if (changed) {
        setFeed((current) => ({
          ...current,
          balls: ballsRef.current,
          lastAppliedSeq: lastAppliedSeqRef.current,
        }));
      }
    };

    const fetchHistory = async (since: number): Promise<HistoryPage> => {
      const response = await fetch(
        `${apiBaseUrl}/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}&limit=1000`,
        { signal: controller.signal },
      );

      if (!response.ok) {
        throw new Error(`Ball history request failed (${response.status}).`);
      }

      return parseHistoryPage(await response.json());
    };

    const recoverGap = async (): Promise<void> => {
      if (catchupPromise) return catchupPromise;

      catchupPromise = (async () => {
        let cursor = lastAppliedSeqRef.current;

        while (!cancelled) {
          const page = await fetchHistory(cursor);
          commitContiguousEvents(page.balls);

          if (page.nextSince === null) break;
          if (page.nextSince <= cursor) {
            throw new Error("Ball history pagination did not advance.");
          }
          cursor = page.nextSince;
        }

        const earliestPendingSeq = Math.min(...pendingEvents.keys());
        if (
          pendingEvents.size > 0 &&
          Number.isFinite(earliestPendingSeq) &&
          earliestPendingSeq > lastAppliedSeqRef.current + 1
        ) {
          throw new Error("The feed still has a sequence gap after history recovery.");
        }
      })().finally(() => {
        catchupPromise = null;
      });

      return catchupPromise;
    };

    const scheduleReconnect = () => {
      if (cancelled || reconnectTimer) return;

      if (!navigator.onLine) {
        setFeed((current) => ({ ...current, status: "offline", error: null }));
        return;
      }

      const baseDelay = Math.min(1_000 * 2 ** reconnectAttempt, 15_000);
      const jitteredDelay = Math.round(baseDelay * (0.8 + Math.random() * 0.4));
      reconnectAttempt += 1;
      setFeed((current) => ({ ...current, status: "reconnecting", error: null }));
      reconnectTimer = setTimeout(() => {
        reconnectTimer = undefined;
        connect(true);
      }, jitteredDelay);
    };

    const connect = (isReconnect: boolean) => {
      if (cancelled) return;
      if (!navigator.onLine) {
        setFeed((current) => ({ ...current, status: "offline", error: null }));
        return;
      }

      setFeed((current) => ({
        ...current,
        status: isReconnect ? "reconnecting" : "connecting",
        error: null,
      }));

      try {
        socket = new WebSocket(
          getSocketUrl(apiBaseUrl, matchId, lastAppliedSeqRef.current),
        );
      } catch {
        scheduleReconnect();
        return;
      }

      const activeSocket = socket;
      activeSocket.onopen = () => {
        if (socket !== activeSocket) return;
        reconnectAttempt = 0;
        setFeed((current) => ({ ...current, status: "live", error: null }));
      };

      activeSocket.onmessage = (messageEvent) => {
        if (socket !== activeSocket) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(String(messageEvent.data));
        } catch {
          activeSocket.close(4000, "Invalid JSON event");
          return;
        }

        const envelope = parseBallEnvelope(parsed, matchId);
        if (!envelope) {
          activeSocket.close(4000, "Invalid ball event");
          return;
        }

        commitContiguousEvents([envelope.ball]);
        if (
          envelope.seq > lastAppliedSeqRef.current + 1 &&
          !pendingEvents.has(lastAppliedSeqRef.current + 1)
        ) {
          void recoverGap().catch((error: unknown) => {
            if (cancelled) return;
            setFeed((current) => ({
              ...current,
              status: "offline",
              error: error instanceof Error ? error.message : "Could not recover missing balls.",
            }));
            activeSocket.close();
          });
        }
      };

      activeSocket.onerror = () => {
        activeSocket.close();
      };

      activeSocket.onclose = () => {
        if (socket !== activeSocket) return;
        socket = null;
        scheduleReconnect();
      };
    };

    const bootstrap = async () => {
      if (bootstrapInProgress || bootstrapComplete || cancelled) return;
      bootstrapInProgress = true;

      try {
        let cursor = 0;
        while (!cancelled) {
          const page = await fetchHistory(cursor);
          commitContiguousEvents(page.balls);
          if (page.nextSince === null) break;
          if (page.nextSince <= cursor) {
            throw new Error("Ball history pagination did not advance.");
          }
          cursor = page.nextSince;
        }

        if (!cancelled) {
          bootstrapComplete = true;
          connect(false);
        }
      } catch (error) {
        if (cancelled || controller.signal.aborted) return;
        setFeed((current) => ({
          ...current,
          status: navigator.onLine ? "error" : "offline",
          error: navigator.onLine
            ? error instanceof Error
              ? error.message
              : "Could not load ball history."
            : null,
        }));
      } finally {
        bootstrapInProgress = false;
      }
    };

    const handleOffline = () => {
      if (cancelled) return;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
      setFeed((current) => ({ ...current, status: "offline", error: null }));

      if (socket && socket.readyState < WebSocket.CLOSING) {
        socket.close(4001, "Browser is offline");
      }
    };

    const handleOnline = () => {
      if (cancelled) return;

      if (!bootstrapComplete) {
        void bootstrap();
        return;
      }

      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
      const previousSocket = socket;
      socket = null;
      if (previousSocket && previousSocket.readyState < WebSocket.CLOSING) {
        previousSocket.close(4002, "Refreshing connection after network recovery");
      }
      connect(true);
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);

    void bootstrap();

    return () => {
      cancelled = true;
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      controller.abort();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket?.close(1000, "Match view closed");
    };
  }, [matchId]);

  return feed;
}
