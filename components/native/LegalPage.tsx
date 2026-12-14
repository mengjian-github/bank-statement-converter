// The legal and reference pages (privacy, terms, refunds, cookies, refund
// policy): the page's own prose, sections in the approved order, links inline.

import { Section, Container } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { Inline } from "./inline";
import siteConfig from "@/lib/site-config.json";
import type { SiteConfig } from "@/lib/site-config";
import type { NativeRouteProps } from "./registry";

type Item = { title: string; body: string };
type TableSpec = {
  caption: string;
  columns: string[];
  rows: { cells: string[] }[];
};
type SectionBody = {
  id: string;
  title: string;
  body: string;
  items?: Item[];
  table?: TableSpec;
};
type LegalContent = {
  h1: string;
  lastUpdated?: string;
  heroText: string;
  ctas?: { label: string; href: string; primary?: boolean }[];
  sections: SectionBody[];
  faq?: { question: string; answer: string }[];
};

export default function LegalPage({ route, content }: NativeRouteProps) {
  const page = content as unknown as LegalContent;

  return (
    <div className="st-page">
      <SiteHeader config={siteConfig as unknown as SiteConfig} currentPath={route.path} />
      <main id="main">
        <Container className="st-pagehead">
          <h1>{page.h1}</h1>
          {page.lastUpdated ? (
            <p className="st-updated">
              Last updated{" "}
              <time dateTime={page.lastUpdated}>{page.lastUpdated}</time>
            </p>
          ) : null}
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
          <Section
            key={section.id}
            id={section.id}
            title={section.title}
            aside={
              section.table ? (
                <div className="fx-scroll">
                  <table className="st-table">
                    <caption>{section.table.caption}</caption>
                    <thead>
                      <tr>
                        {section.table.columns.map((col) => (
                          <th key={col} scope="col">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {section.table.rows.map((row, i) => (
                        <tr key={i}>
                          {row.cells.map((cell, j) => (
                            <td key={j}>
                              <Inline text={cell} />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : undefined
            }
          >
            {section.body.split("\n\n").map((paragraph) => (
              <p key={paragraph.slice(0, 24)}>
                <Inline text={paragraph} />
              </p>
            ))}
            {section.items?.length ? (
              <dl className="st-list">
                {section.items.map((item) => (
                  <div key={item.title} className="st-list-item">
                    <dt>{item.title}</dt>
                    <dd>
                      <Inline text={item.body} />
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </Section>
        ))}
        {page.faq?.length ? (
          <Section id="faq" title="Questions and answers">
            {page.faq.map((entry) => (
              <details key={entry.question} className="st-faq-item">
                <summary>{entry.question}</summary>
                <p>
                  <Inline text={entry.answer} />
                </p>
              </details>
            ))}
          </Section>
        ) : null}
      </main>
      <SiteFooter config={siteConfig as unknown as SiteConfig} />
    </div>
  );
}
