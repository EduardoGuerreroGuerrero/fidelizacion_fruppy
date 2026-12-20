"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";

type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      theme: "light";
      size: "flexible";
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
    },
  ) => string;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export default function ReferralTurnstile() {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const containerRef = useRef<HTMLDivElement>(null);
  const [scriptReady, setScriptReady] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!scriptReady || !siteKey || !containerRef.current || !window.turnstile) return;

    const widgetId = window.turnstile.render(containerRef.current, {
      sitekey: siteKey,
      theme: "light",
      size: "flexible",
      callback: () => setMessage(""),
      "expired-callback": () => setMessage("La verificación venció. Complétala nuevamente."),
      "error-callback": () => setMessage("No se pudo cargar la verificación. Revisa tu conexión e inténtalo de nuevo."),
    });

    return () => window.turnstile?.remove(widgetId);
  }, [scriptReady, siteKey]);

  if (!siteKey) return null;

  return (
    <div className="space-y-2">
      <Script
        src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        strategy="afterInteractive"
        onReady={() => setScriptReady(true)}
        onError={() => setMessage("No se pudo cargar la verificación. Revisa tu conexión e inténtalo de nuevo.")}
      />
      <div ref={containerRef} className="min-h-[65px]" />
      {message ? <p role="alert" className="text-xs text-red-700">{message}</p> : null}
    </div>
  );
}
