// The legal and reference pages (privacy, terms, refunds, cookies, refund
// policy): the page's own prose, sections in the approved order, links inline.

import { Section, Container } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { Inline } from "./inline";
import siteConfig from "@/lib/site-config.json";
import type { SiteConfig } from "@/lib/site-config";
import type { NativeRouteProps } from "./registry";

type SectionBody = { id: string; title: string; body: string };
type LegalContent = {
  h1: string;
  heroText: string;
  ctas?: { label: string; href: string; primary?: boolean }[];
  sections: SectionBody[];
};

export default function LegalPage({ route, content }: NativeRouteProps) {
  const page = content as unknown as LegalContent;

  return (
    <div className="st-page">
      <SiteHeader config={siteConfig as unknown as SiteConfig} currentPath={route.path} />
      <main id="main">
        <Container className="st-pagehead">
          <h1>{page.h1}</h1>
          <p className="st-lede">{page.heroText}</p>
          {page.ctas?.length ? (
            <p className="st-pagehead-cta">
              {page.ctas.map((cta) => (
                <a
                  key={cta.href}
                  className={cta.primary ? "fx-btn fx-btn-primary" : "fx-btn"}
                  href={cta.href}
                >
                  {cta.label}
                </a>
              ))}
            </p>
          ) : null}
        </Container>

        {page.sections.map((section) => (
          <Section key={section.id} id={section.id} title={section.title}>
            {section.body.split("\n\n").map((paragraph) => (
              <p key={paragraph.slice(0, 24)}>
                <Inline text={paragraph} />
              </p>
            ))}
          </Section>
        ))}
      </main>
      <SiteFooter config={siteConfig as unknown as SiteConfig} />
    </div>
  );
}
