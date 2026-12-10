"use client";
// The owner's measurement tags, from lib/site-config.json (key analyticsTags).
// Shipsite keeps that key current from the owner's settings, so an id change
// needs no code change here. Rendered on the production build only — a preview
// never loads analytics — and renders nothing itself: the tags are appended to
// document.head in an effect.
import { useEffect } from "react";
import siteConfig from "../lib/site-config.json";

type Plausible = { src?: string; domain?: string };
type AnalyticsTags = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: Plausible;
};

export default function AnalyticsTags() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    if (document.querySelector("script[data-shipsite-analytics]")) return;

    const tags: AnalyticsTags = (siteConfig as { analyticsTags?: AnalyticsTags }).analyticsTags || {};
    const head = document.head;

    const load = (src: string): HTMLScriptElement => {
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.setAttribute("data-shipsite-analytics", "");
      head.appendChild(s);
      return s;
    };
    const w = window as any;

    // Google Analytics 4 (gtag.js)
    if (tags.ga4) {
      w.dataLayer = w.dataLayer || [];
      w.gtag = function () {
        w.dataLayer.push(arguments);
      };
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4);
      load(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`);
    }

    // Microsoft Clarity
    if (tags.clarity) {
      w.clarity =
        w.clarity ||
        function () {
          (w.clarity.q = w.clarity.q || []).push(arguments);
        };
      load(`https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`);
    }

    // Google Tag Manager
    if (tags.gtm) {
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      load(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}`);
    }

    // Cloudflare Web Analytics
    if (tags.cloudflare) {
      const beacon = load("https://static.cloudflareinsights.com/beacon.min.js");
      beacon.setAttribute("data-cf-beacon", JSON.stringify({ token: tags.cloudflare }));
    }

    // Plausible
    if (tags.plausible && tags.plausible.src) {
      const plausible = load(tags.plausible.src);
      if (tags.plausible.domain) plausible.setAttribute("data-domain", tags.plausible.domain);
    }
  }, []);

  return null;
}
