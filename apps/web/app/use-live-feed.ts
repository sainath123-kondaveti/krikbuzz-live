"use client";

import { useEffect, useRef, useState } from "react";
import { isChatMessage, useChatHistory } from "./use-chat-history";
import { addDeliveryToScore, calculateInningsScore, type InningsScore } from "./scoring";
import { getPublicJson } from "./public-data-cache";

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
  commentary?: string | null;
  commentarySource?: "ai" | "fallback" | null;
  deliveryDetail?: { lineLength: string; shot: string | null; dismissal: "bowled" | "caught" | "lbw" | null } | null;
};

export type LiveFeedStatus =
  | "connecting"
  | "live"
  | "reconnecting"
  | "offline"
  | "error";

type FeedState = {
  balls: Ball[];
  score: InningsScore;
  hasSnapshot: boolean;
  lastAppliedSeq: number;
  status: LiveFeedStatus;
  error: string | null;
  predictionUpdateVersion: number;
  summaryUpdateVersion: number;
  lastPredictionScored: { innings: number; over: number } | null;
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

type PredictionScoredEvent = {
  type: "prediction_scored";
  matchId: string;
  innings: number;
  over: number;
};

const emptyFeed = (): FeedState => ({
  balls: [],
  score: calculateInningsScore([]),
  hasSnapshot: false,
  lastAppliedSeq: 0,
  status: "connecting",
  error: null,
  predictionUpdateVersion: 0,
  summaryUpdateVersion: 0,
  lastPredictionScored: null,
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
    typeof value.createdAt === "string" &&
    (value.commentary === undefined || value.commentary === null ||
      (typeof value.commentary === "string" && value.commentary.length <= 500)) &&
    (value.commentarySource === undefined || value.commentarySource === null ||
      value.commentarySource === "ai" || value.commentarySource === "fallback") &&
    (value.deliveryDetail === undefined || value.deliveryDetail === null ||
      (isRecord(value.deliveryDetail) && typeof value.deliveryDetail.lineLength === "string" &&
        value.deliveryDetail.lineLength.length <= 60 &&
        (value.deliveryDetail.shot === null || (typeof value.deliveryDetail.shot === "string" && value.deliveryDetail.shot.length <= 60)) &&
        [null, "bowled", "caught", "lbw"].includes(value.deliveryDetail.dismissal as string | null)))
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

function parsePredictionScoredEvent(
  value: unknown,
  matchId: string,
): PredictionScoredEvent | null {
  if (
    !isRecord(value) ||
    value.type !== "prediction_scored" ||
    value.matchId !== matchId ||
    !Number.isSafeInteger(value.innings) ||
    !Number.isSafeInteger(value.over)
  ) {
    return null;
  }

  return value as PredictionScoredEvent;
}

function getSocketUrl(apiBaseUrl: string, matchId: string, since: number): string {
  const url = new URL(`${apiBaseUrl}/ws`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("matchId", matchId);
  url.searchParams.set("since", String(since));
  return url.toString();
}

export function useLiveFeed(matchId: string): FeedState & { chat: ReturnType<typeof useChatHistory> } {
  const chat = useChatHistory(matchId);
  const { receiveMessage, recover } = chat;
  const [feed, setFeed] = useState<FeedState>(emptyFeed);
  const lastAppliedSeqRef = useRef(0);
  const ballsRef = useRef<Ball[]>([]);
  const scoreRef = useRef<InningsScore>(calculateInningsScore([]));

  useEffect(() => {
    const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
    const controller = new AbortController();
    const pendingEvents = new Map<number, Ball>();
    const pendingCommentary = new Map<string, string>();
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let commentaryRetry: ReturnType<typeof setTimeout> | undefined;
    let bootstrapRetry: ReturnType<typeof setTimeout> | undefined;
    let bootstrapAttempts = 0;
    let reconnectAttempt = 0;
    let cancelled = false;
    let catchupPromise: Promise<void> | null = null;
    let bootstrapComplete = false;
    let bootstrapInProgress = false;

    lastAppliedSeqRef.current = 0;
    ballsRef.current = [];
    scoreRef.current = calculateInningsScore([]);
    setFeed(emptyFeed());

    if (!apiBaseUrl) {
      setFeed({ ...emptyFeed(), status: "error", error: "The API address is not configured." });
      return () => controller.abort();
    }

    const applyCommentary = (ballId: string, seq: number, text: string) => {
      const index = ballsRef.current.findIndex((ball) => ball.seq === seq && ball.id === ballId);
      const ball = ballsRef.current[index];
      if (!ball || ball.id !== ballId) {
        if (seq > lastAppliedSeqRef.current) {
          pendingCommentary.set(ballId, text);
          if (pendingCommentary.size > 1_000) {
            const oldest = pendingCommentary.keys().next().value;
            if (oldest) pendingCommentary.delete(oldest);
          }
        }
        return;
      }
      if (ball.commentary === text && ball.commentarySource === "ai") return;
      const updated = [...ballsRef.current];
      updated[index] = { ...ball, commentary: text, commentarySource: "ai" };
      ballsRef.current = updated;
      setFeed((current) => ({ ...current, balls: updated }));
    };

    const commitContiguousEvents = (events: readonly Ball[]) => {
      for (const ball of events) {
        if (ball.seq > lastAppliedSeqRef.current) {
          pendingEvents.set(ball.seq, ball);
        }
      }

      let changed = false;
      let overChanged = false;
      const appended: Ball[] = [];
      while (pendingEvents.has(lastAppliedSeqRef.current + 1)) {
        const nextSeq = lastAppliedSeqRef.current + 1;
        const nextBall = pendingEvents.get(nextSeq);
        if (!nextBall) break;
        pendingEvents.delete(nextSeq);
        const previousBall = appended.at(-1) ?? ballsRef.current.at(-1);
        if (
          !previousBall ||
          previousBall.innings !== nextBall.innings ||
          previousBall.overNumber !== nextBall.overNumber
        ) {
          overChanged = true;
        }
        const pendingText = pendingCommentary.get(nextBall.id);
        const commentary = pendingText ?? nextBall.commentary;
        pendingCommentary.delete(nextBall.id);
        appended.push({ ...nextBall, commentary, commentarySource: pendingText ? "ai" : nextBall.commentarySource });
        scoreRef.current = addDeliveryToScore(scoreRef.current, nextBall);
        lastAppliedSeqRef.current = nextSeq;
        changed = true;
      }

      if (changed) {
        // Keep a bounded display window while the cursor and score retain full progress.
        ballsRef.current = [...ballsRef.current, ...appended].slice(-120);
        setFeed((current) => ({
          ...current,
          balls: ballsRef.current,
          score: scoreRef.current,
          lastAppliedSeq: lastAppliedSeqRef.current,
          predictionUpdateVersion: current.predictionUpdateVersion + Number(overChanged),
        }));
      }
    };

    const fetchHistory = async (since: number): Promise<HistoryPage> => {
      const response = await fetch(
        `${apiBaseUrl}/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}&limit=1000`,
        { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]), cache: "no-store" },
      );

      if (!response.ok) {
        throw new Error(`Ball history request failed (${response.status}).`);
      }

      return parseHistoryPage(await response.json());
    };

    const recoverCommentary = async () => {
      if (commentaryRetry) clearTimeout(commentaryRetry);
      try {
        const since = Math.max(0, lastAppliedSeqRef.current - 12);
        const response = await fetch(
          `${apiBaseUrl}/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}&limit=12`,
          { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]), cache: "no-store" },
        );
        if (!response.ok) throw new Error("Commentary recovery failed.");
        const page = parseHistoryPage(await response.json());
        if (cancelled) return;
        for (const ball of page.balls) {
          if (ball.matchId === matchId && ball.commentary && ball.commentarySource === "ai") {
            applyCommentary(ball.id, ball.seq, ball.commentary);
          }
        }
      } catch {
        if (!cancelled) commentaryRetry = setTimeout(() => void recoverCommentary(), 5_000);
      }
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
        // Recover chat after the socket subscription is established.
        void recover();
        void recoverCommentary();
        // Every successful connection prompts consumers to refresh HTTP state,
        // recovering leaderboard changes that happened while this client slept.
        setFeed((current) => ({
          ...current,
          status: "live",
          error: null,
          predictionUpdateVersion: current.predictionUpdateVersion + 1,
        }));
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

        if (isRecord(parsed) && parsed.type === "chat_message") {
          if (parsed.matchId === matchId && isChatMessage(parsed.message, matchId)) {
            receiveMessage(parsed.message);
          }
          return;
        }

        if (isRecord(parsed) && parsed.type === "commentary_ready") {
          if (parsed.matchId === matchId && typeof parsed.ballId === "string" &&
            Number.isSafeInteger(parsed.seq) && (parsed.seq as number) > 0 &&
            typeof parsed.text === "string" && parsed.text.length > 0 && parsed.text.length <= 500) {
            applyCommentary(parsed.ballId, parsed.seq as number, parsed.text);
          }
          return;
        }

        if (isRecord(parsed) && parsed.type === "innings_summary_ready") {
          if (parsed.matchId === matchId) setFeed((current) => ({
            ...current, summaryUpdateVersion: current.summaryUpdateVersion + 1,
          }));
          return;
        }

        if (isRecord(parsed) && parsed.type === "prediction_scored") {
          const event = parsePredictionScoredEvent(parsed, matchId);
          setFeed((current) => ({
            ...current,
            predictionUpdateVersion: current.predictionUpdateVersion + 1,
            lastPredictionScored: event
              ? { innings: event.innings, over: event.over }
              : current.lastPredictionScored,
          }));
          return;
        }

        // Leave room for other non-ball event types without disturbing the
        // ball sequence stream. Invalid ball envelopes still force reconnect.
        if (isRecord(parsed) && parsed.type !== "ball") return;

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
        const snapshot = await getPublicJson(`${apiBaseUrl}/api/matches/${encodeURIComponent(matchId)}/snapshot`,
          3_000, controller.signal, bootstrapAttempts > 0);
        if (!isRecord(snapshot) || !Array.isArray(snapshot.balls) || !snapshot.balls.every(isBall) ||
          !Number.isSafeInteger(snapshot.lastSeq) || !isRecord(snapshot.score) ||
          !["innings", "runs", "wickets", "legalBalls", "currentOverNumber", "currentOverDeliveries"]
            .every((key) => Number.isSafeInteger((snapshot.score as Record<string, unknown>)[key])) ||
          typeof snapshot.score.overs !== "string" ||
          !(snapshot.score.runRate === null || typeof snapshot.score.runRate === "number") ||
          snapshot.balls.some((ball) => ball.matchId !== matchId) ||
          (snapshot.balls.at(-1)?.seq ?? 0) !== snapshot.lastSeq) {
          throw new Error("The API returned an invalid match snapshot.");
        }
        if (cancelled) return;
        ballsRef.current = snapshot.balls;
        lastAppliedSeqRef.current = snapshot.lastSeq as number;
        scoreRef.current = snapshot.score as InningsScore;
        setFeed((current) => ({ ...current, hasSnapshot: true, balls: ballsRef.current, score: scoreRef.current,
          lastAppliedSeq: lastAppliedSeqRef.current }));

        if (!cancelled) {
          bootstrapComplete = true;
          bootstrapAttempts = 0;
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
        if (navigator.onLine) {
          const delay = Math.min(1000 * 2 ** bootstrapAttempts++, 15000);
          bootstrapRetry = setTimeout(() => { bootstrapRetry = undefined; void bootstrap(); }, delay);
        }
      } finally {
        bootstrapInProgress = false;
      }
    };

    const handleOffline = () => {
      if (cancelled) return;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (bootstrapRetry) clearTimeout(bootstrapRetry);
      bootstrapRetry = undefined;
      if (commentaryRetry) clearTimeout(commentaryRetry);
      reconnectTimer = undefined;
      setFeed((current) => ({ ...current, status: "offline", error: null }));

      if (socket && socket.readyState < WebSocket.CLOSING) {
        socket.close(4001, "Browser is offline");
      }
    };

    const handleOnline = () => {
      if (cancelled) return;

      if (!bootstrapComplete) {
        if (bootstrapRetry) clearTimeout(bootstrapRetry);
        bootstrapRetry = undefined;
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
      if (commentaryRetry) clearTimeout(commentaryRetry);
      if (bootstrapRetry) clearTimeout(bootstrapRetry);
      socket?.close(1000, "Match view closed");
    };
  }, [matchId, receiveMessage, recover]);

  return { ...feed, chat };
}
