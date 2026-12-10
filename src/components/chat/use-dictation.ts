"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Voice typing with the browser's built-in speech recognition (Chrome, Edge,
// Safari on Mac and iPhone). Words appear in the message box as you speak;
// nothing is sent until you press Send.

type Result = { isFinal: boolean; 0: { transcript: string } };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<Result> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};
type RecognitionCtor = new () => Recognition;

function getCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const ERRORS: Record<string, string> = {
  "not-allowed": "Microphone access is blocked. Allow it in your browser's site settings.",
  "service-not-allowed": "Voice typing isn't allowed in this browser.",
  "audio-capture": "No microphone was found.",
  network: "Voice typing needs an internet connection in this browser.",
};

export function useDictation({
  getText,
  setText,
  onError,
}: {
  getText: () => string;
  setText: (t: string) => void;
  onError: (message: string) => void;
}) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);

  useEffect(() => {
    // Checked after mount so server and browser render the same thing first.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSupported(getCtor() !== null);
    return () => rec.current?.abort();
  }, []);

  const stop = useCallback(() => {
    rec.current?.stop();
  }, []);

  const start = useCallback(() => {
    const Ctor = getCtor();
    if (!Ctor || rec.current) return;
    const r = new Ctor();
    r.lang = navigator.language || "en-US";
    r.continuous = true;
    r.interimResults = true;

    // Keep what was typed before; spoken words go after it.
    const before = getText();
    const lead = before && !/\s$/.test(before) ? before + " " : before;
    let finalText = "";

    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interim += res[0].transcript;
      }
      setText(lead + (finalText + interim).replace(/^\s+/, ""));
    };
    r.onerror = (e) => {
      if (e.error !== "no-speech" && e.error !== "aborted") {
        onError(ERRORS[e.error] ?? "Voice typing stopped unexpectedly.");
      }
    };
    r.onend = () => {
      rec.current = null;
      setListening(false);
    };

    rec.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      rec.current = null;
    }
  }, [getText, setText, onError]);

  return { supported, listening, start, stop };
}
