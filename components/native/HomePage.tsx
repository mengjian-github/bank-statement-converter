// Home: the converter IS the page. The first screen is the headline, one
// sentence and the tool; the sections below answer the questions a visitor
// asks in the order they ask them, and the page ends back at the tool.

import { HeroTool, Section, Points, Closing } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import siteConfig from "@/lib/site-config.json";
import type { SiteConfig } from "@/lib/site-config";
import type { NativeRouteProps } from "./registry";
import { Inline } from "./inline";
import StatementConverter from "./StatementConverter";

type SectionBody = {
  id: string;
  title: string;
  body: string;
  items?: { title: string; body: string }[];
  steps?: { title: string; body: string }[];
  table?: { head: string[]; rows: string[][] };
  code?: string;
};

type HomeContent = {
  h1: string;
  lastCheckedAt?: string;
  heroText: string;
  ctas?: { label: string; href: string; primary?: boolean }[];
  sections: SectionBody[];
  faq: { question: string; answer: string }[];
};

export default function HomePage({ content }: NativeRouteProps) {
  const home = content as unknown as HomeContent;
  const t = uiStringsFor(siteConfig.language ?? "en");

  return (
    <div className="st-page">
      <SiteHeader config={siteConfig as unknown as SiteConfig} currentPath="/" />
      <main id="main">
        <HeroTool
          id="tool"
          title={home.h1}
          lead={
            <>
              {home.heroText}
              {home.lastCheckedAt ? (
                <>
                  {" "}
                  <span className="st-updated">
                    Last updated <time dateTime={home.lastCheckedAt}>{home.lastCheckedAt}</time>
                  </span>
                </>
              ) : null}
            </>
          }
        >
          <StatementConverter t={t} />
        </HeroTool>

        {home.sections
          .filter((section) => section.id !== "tool" && section.id !== "try-it")
          .map((section) => {
            return (
              <Section key={section.id} id={section.id} title={section.title} lead={<Inline text={section.body} />}>
                {section.table && (
                  <div className="ss-scroll">
                    <table className="st-table">
                      <thead>
                        <tr>
                          {section.table.head.map((heading) => (
                            <th key={heading}>{heading}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {section.table.rows.map((row, i) => (
                          <tr key={i}>
                            {row.map((cell, j) => (
                              <td key={j}>
                                <Inline text={cell} />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {section.code && (
                  <pre className="st-code">
                    <code>{section.code}</code>
                  </pre>
                )}
                {section.items && section.items.length > 0 && (
                  <Points
                    items={section.items.map((item) => ({ title: item.title, text: <Inline text={item.body} /> }))}
                  />
                )}
                {section.steps && section.steps.length > 0 && (
                  <Points
                    ordered
                    items={section.steps.map((step) => ({ title: step.title, text: <Inline text={step.body} /> }))}
                  />
                )}
              </Section>
            );
          })}

        {home.faq.length > 0 && (
          <Section id="faq" title="Questions and answers">
            <div className="st-faq">
              {home.faq.map((entry) => (
                <details key={entry.question} className="st-faq-item">
                  <summary>{entry.question}</summary>
                  <p><Inline text={entry.answer} /></p>
                </details>
              ))}
            </div>
          </Section>
        )}

        {(() => {
          const closing = home.sections.find((section) => section.id === "try-it");
          if (!closing) return null;
          return (
            <Closing
              id={closing.id}
              title={closing.title}
              line={<Inline text={closing.body} />}
              action={
                <a className="fx-btn fx-btn-primary" href="#tool">
                  {closing.title}
                </a>
              }
            />
          );
        })()}
      </main>
      <SiteFooter config={siteConfig as unknown as SiteConfig} />
    </div>
  );
}
