"use client";

import { useEffect, useRef, useState } from "react";
import type { InningsScore } from "./scoring";

export function PwaBootstrap() {
  useEffect(() => {
    if (window.isSecureContext && "serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);
  return null;
}

export function OfflineScoreSync({ matchId, homeTeam, awayTeam, score }: {
  matchId: string; homeTeam: string; awayTeam: string; score: InningsScore;
}) {
  const latest = useRef(score);
  useEffect(() => { latest.current = score; }, [score]);
  useEffect(() => {
    if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
    const controller = new AbortController();
    let busy = false;
    async function sync() {
      const base = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
      if (!base || busy || !navigator.onLine) return;
      busy = true;
      try {
        const registration = await navigator.serviceWorker.ready;
        const response = await fetch(`${base}/api/matches/${encodeURIComponent(matchId)}/scorecard`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]), cache: "no-store",
        });
        if (!response.ok) return;
        const card: unknown = await response.json();
        if (controller.signal.aborted || !card || typeof card !== "object" ||
          !("innings" in card) || card.innings !== latest.current.innings) return;
        registration.active?.postMessage({ type: "scorecard_snapshot", matchId,
          snapshot: { homeTeam, awayTeam, score: latest.current, card, savedAt: new Date().toISOString() } });
      } catch { /* The last saved scorecard remains available offline. */ }
      finally { busy = false; }
    }
    void sync();
    const timer = setInterval(() => void sync(), 20_000);
    window.addEventListener("online", sync);
    return () => { controller.abort(); clearInterval(timer); window.removeEventListener("online", sync); };
  }, [matchId, homeTeam, awayTeam]);
  return null;
}

function keyBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = (value + "=".repeat((4 - value.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

export function WicketNotifications({ matchId, token }: { matchId: string; token: string | null }) {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [available, setAvailable] = useState(false);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  useEffect(() => {
    if (!window.isSecureContext || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return;
    const controller = new AbortController();
    const base = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
    if (!base) return;
    void (async () => {
      try {
        const response = await fetch(`${base}/api/push/key`, { signal: controller.signal });
        if (!response.ok) return;
        const data = await response.json() as { publicKey?: string };
        if (!data.publicKey || controller.signal.aborted) return;
        setPublicKey(data.publicKey); setAvailable(true); setEnabled(false);
        if (!token) return;
        const registration = await navigator.serviceWorker.ready;
        const sub = await registration.pushManager.getSubscription();
        if (!sub || controller.signal.aborted) return;
        const status = await fetch(`${base}/api/matches/${encodeURIComponent(matchId)}/push/status`, {
          method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ endpoint: sub.endpoint }), signal: controller.signal,
        });
        if (status.ok && !controller.signal.aborted) setEnabled((await status.json()).subscribed === true);
      } catch { /* The toggle can be retried by the user. */ }
    })();
    return () => controller.abort();
  }, [matchId, token]);

  async function toggle() {
    if (!token || !publicKey || busy) return;
    setBusy(true); setMessage(null);
    try {
      if (!enabled && await Notification.requestPermission() !== "granted") throw new Error("Notification permission was not granted.");
      const registration = await navigator.serviceWorker.ready;
      let sub = await registration.pushManager.getSubscription();
      if (!enabled && !sub) sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
      if (!sub) { setEnabled(false); return; }
      const base = process.env.NEXT_PUBLIC_API_URL!.replace(/\/$/, "");
      const response = await fetch(`${base}/api/matches/${encodeURIComponent(matchId)}/push/${enabled ? "unsubscribe" : "subscribe"}`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(enabled ? { endpoint: sub.endpoint } : sub.toJSON()),
      });
      if (!response.ok) throw new Error(response.status === 409 ? "This browser is subscribed under another account." : "Could not update wicket alerts.");
      setEnabled(!enabled);
      setMessage(enabled ? "Wicket alerts turned off." : "Wicket alerts turned on.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not update wicket alerts."); }
    finally { setBusy(false); }
  }
  if (!available) return null;
  return <div className="flex flex-wrap items-center gap-3 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
    <button type="button" disabled={!token || busy} aria-pressed={enabled} onClick={() => void toggle()}
      className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
      {busy ? "Updating…" : enabled ? "Turn off wicket alerts" : "Enable wicket alerts"}
    </button>
    {!token && <span className="text-sm">Sign in to enable alerts.</span>}
    {message && <span role="status" className="text-sm">{message}</span>}
  </div>;
}
