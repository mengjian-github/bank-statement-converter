"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { Header } from "@/components/Layout";
import { uiStringsFor } from "@/lib/ui-strings";
import type { SiteConfig } from "@/lib/site-config";
import { AccountArea } from "@/components/AccountArea";
import { track } from "@/lib/shipsite-events";

/* Conversion funnel: every click on a checkout control is one checkout_opened;
   a checkout that comes back failed or cancelled is one checkout_error; a
   checkout that stops to demand a sign-in is one checkout_auth_required.
   Each lands once per pageload — no double counting across re-renders. */
function useCheckoutEvents() {
  useEffect(() => {
    const seen = new Set<string>();
    const once = (key: string) => {
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    };
    const params = new URLSearchParams(window.location.search);
    const checkout = params.get("checkout");
    if (checkout && checkout !== "ok" && once(`checkout_error:${checkout}`)) {
      track("checkout_error", { reason: checkout });
    }
    if ((checkout === "auth_required" || params.get("sign_in_required") === "1") && once("checkout_auth")) {
      track("checkout_auth_required", { reason: params.get("checkout") === "auth_required" ? "checkout" : "sign_in" });
    }
    const onClick = (event: MouseEvent) => {
      const target = event.target as Element | null;
      const el = target?.closest?.('[data-shipsite-checkout], a[href*="/api/pay/checkout"]') as HTMLElement | null;
      if (!el) return;
      const href = el.getAttribute("href");
      const plan = href
        ? new URL(href, window.location.href).searchParams.get("plan") ?? undefined
        : el.getAttribute("data-shipsite-checkout") ?? undefined;
      if (!once(`checkout_opened:${href ?? plan ?? ""}:${event.timeStamp}`)) return;
      track("checkout_opened", plan ? { plan } : {});
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
}

function brandLogo(config: SiteConfig) {
  const t = uiStringsFor(config.language ?? "en");
  const logo = config.brandLogo as unknown;
  const src = typeof logo === "string" ? logo : (logo as { src?: string } | undefined)?.src;
  return (
    <a href="/" className="sc-brand">
      {src ? <img src={src} alt="" width={26} height={26} className="brand-logo" /> : null}
      <span>{t.brand}</span>
    </a>
  );
}

export function SiteHeader({
  config,
  currentPath,
}: {
  config: SiteConfig;
  currentPath?: string;
}) {
  const pathname = usePathname();
  const path = currentPath ?? pathname ?? "/";
  const t = uiStringsFor(config.language ?? "en");
  useCheckoutEvents();
  return (
    <>
      <a href="#main" className="skip-link">
        Skip to main content
      </a>
      <Header
        brand={brandLogo(config)}
      links={config.nav.map((item: { label: string; href: string }) => (
        <a
          key={item.href}
          href={item.href}
          aria-current={path === item.href ? "page" : undefined}
        >
          {item.label}
        </a>
      ))}
      actions={
        <span className="sc-header-actions">
          <a className="sc-header-cta" href="/#tool">
            {t.convertReady}
          </a>
          <AccountArea />
        </span>
      }
        menuLabel={t.menuOpen}
      />
    </>
  );
}

type FooterLink = { label: string; href: string };
type FooterGroup = { title: string; links: FooterLink[] };

export function SiteFooter({ config }: { config: SiteConfig }) {
  const t = uiStringsFor(config.language ?? "en");
  const groups = (config.footerGroups as FooterGroup[] | undefined) ?? [];
  return (
    <footer className="sc-footer">
      <div className="sc-footer-inner">
        <div className="sc-footer-grid">
          {groups.map((group) => (
            <nav className="sc-footer-group" key={group.title} aria-label={group.title}>
              <h2 className="sc-footer-title">{group.title}</h2>
              <ul className="sc-footer-links">
                {group.links.map((link) => (
                  <li key={link.href}>
                    <a href={link.href}>{link.label}</a>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <p className="sc-footer-note">{config.footerNote}</p>
        <p className="sc-smallprint">© {new Date().getFullYear()} {t.brand}</p>
      </div>
    </footer>
  );
}
