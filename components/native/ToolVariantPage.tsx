// /bank-statement-to-csv/: the tool_variant of the home page. Same header,
// footer, type and palette; the converter is the page's first screen, preset
// for CSV export, with the CSV-specific copy from the approved content below
// the tool and the page ending back at the tool.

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
};

type ToolVariantContent = {
  h1: string;
  heroText: string;
  lastUpdated?: string;
  ctas?: { label: string; href: string; primary?: boolean }[];
  sections: SectionBody[];
  faq: { question: string; answer: string }[];
};

export default function ToolVariantPage({ route, content }: NativeRouteProps) {
  const page = content as unknown as ToolVariantContent;
  const t = uiStringsFor(siteConfig.language ?? "en");
  // The export the page's converter is preset for, named on the closing action.
  const exportName = route.path.includes("excel") ? "Excel" : "CSV";

  return (
    <div className="st-page">
      <SiteHeader config={siteConfig as unknown as SiteConfig} currentPath={route.path} />
      <main id="main">
        <HeroTool
          id="tool"
          title={page.h1}
          lead={
            <>
              {page.heroText}
              {page.lastUpdated ? (
                <>
                  {" "}
                  <span className="st-updated">
                    Last updated <time dateTime={page.lastUpdated}>{page.lastUpdated}</time>
                  </span>
                </>
              ) : null}
            </>
          }
        >
          <StatementConverter t={t} />
        </HeroTool>

        {page.sections
          .filter((section) => section.id !== "tool" && section.id !== "start")
          .map((section) => (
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
              {section.items && section.items.length > 0 && (
                <Points
                  items={section.items.map((item) => ({ title: item.title, text: <Inline text={item.body} /> }))}
                />
              )}
            </Section>
          ))}

        {page.faq.length > 0 && (
          <Section id="faq" title="Questions and answers">
            <div className="st-faq">
              {page.faq.map((entry) => (
                <details key={entry.question} className="st-faq-item">
                  <summary>{entry.question}</summary>
                  <p>
                    <Inline text={entry.answer} />
                  </p>
                </details>
              ))}
            </div>
          </Section>
        )}

        {page.sections
          .filter((section) => section.id === "start")
          .map((section) => (
            <Closing
              key={section.id}
              id={section.id}
              title={section.title}
              line={<Inline text={section.body} />}
              action={
                <a className="fx-btn fx-btn-primary" href="#tool">
                  Convert to {exportName}
                </a>
              }
            />
          ))}
      </main>
      <SiteFooter config={siteConfig as unknown as SiteConfig} />
    </div>
  );
}
