"use client";

import { usePathname } from "next/navigation";
import { Header } from "@/components/Layout";
import { uiStringsFor } from "@/lib/ui-strings";
import type { SiteConfig } from "@/lib/site-config";
import { AccountArea } from "@/components/AccountArea";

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
