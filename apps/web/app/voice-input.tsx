"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

type SpeechResult = { isFinal: boolean; 0: { transcript: string } };
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((event: { results: ArrayLike<SpeechResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void; abort: () => void; stop: () => void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

export function VoiceInput({ onTranscript, disabled }: { onTranscript: (text: string) => void; disabled: boolean }) {
  const supported = useSyncExternalStore(() => () => {}, () => {
    const speech = window as SpeechWindow;
    return Boolean(speech.SpeechRecognition || speech.webkitSpeechRecognition);
  }, () => false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recognition = useRef<Recognition | null>(null);
  useEffect(() => {
    return () => { recognition.current?.abort(); recognition.current = null; };
  }, []);
  function toggle() {
    if (listening) { recognition.current?.stop(); return; }
    const speech = window as SpeechWindow;
    const Constructor = speech.SpeechRecognition ?? speech.webkitSpeechRecognition;
    if (!Constructor) return;
    const instance = new Constructor();
    recognition.current = instance;
    instance.lang = navigator.language || "en-IN";
    instance.continuous = false; instance.interimResults = false;
    instance.onresult = (event) => {
      const text = Array.from(event.results).filter((result) => result.isFinal).map((result) => result[0].transcript).join(" ").trim();
      if (text) onTranscript(text.slice(0, 300));
    };
    instance.onerror = (event) => { setError(event.error === "not-allowed" ? "Microphone permission was denied." : "Voice input failed. You can type your question."); };
    instance.onend = () => { setListening(false); if (recognition.current === instance) recognition.current = null; };
    setError(null);
    try { instance.start(); setListening(true); }
    catch { setError("Could not start voice input."); setListening(false); }
  }
  if (!supported) return null;
  return <div className="mt-2">
    <button type="button" disabled={disabled && !listening} aria-pressed={listening} onClick={toggle}
      className="rounded-lg border border-zinc-300 px-3 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-emerald-600 disabled:opacity-50 dark:border-zinc-700">
      {listening ? "Stop listening" : "Use voice input"}
    </button>
    <span className="ml-2 text-xs text-zinc-500">{listening ? "Listening…" : "Your browser may use an online speech service."}</span>
    {error && <p role="alert" className="mt-1 text-sm text-red-700 dark:text-red-300">{error}</p>}
  </div>;
}
