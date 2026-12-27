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

type ToolVariantContent = {
  h1: string;
  lastUpdated?: string;
  heroText: string;
  ctas?: { label: string; href: string; primary?: boolean }[];
  sections: SectionBody[];
  faq?: { question: string; answer: string }[];
};

// The growth-record link into the bank-statement-to-excel guide, placed at each
// named page's export-steps section: the anchor text is the guide's primary
// keyword ("bank statement to excel"), the href its route. Keyed by route so the
// link lands on the section that actually walks the export steps on that page.
const EXCEL_GUIDE_HREF = "/bank-statement-to-excel/";
const EXCEL_GUIDE_ANCHOR = "bank statement to excel";
const EXCEL_GUIDE_LINE = `The [${EXCEL_GUIDE_ANCHOR}](${EXCEL_GUIDE_HREF}) guide walks the same four steps for the .xlsx export.`;
const EXCEL_GUIDE_SECTIONS: Record<string, string> = {
  "/bank-statement-to-csv/": "steps",
  "/bank-statement-to-quickbooks/": "desktop-online",
};

// Related-format guides, one line each, placed on the section where the reader
// has just finished the format's own steps: the anchor text is the target
// page's primary keyword, the href its route. Keyed by route so the line lands
// where that page's copy last talks about the downloaded file.
const SHEETS_GUIDE_HREF = "/bank-statement-to-google-sheets/";
const SHEETS_GUIDE_ANCHOR = "bank statement to Google Sheets";
const SHEETS_GUIDE_LINE = `Prefer a spreadsheet? The [${SHEETS_GUIDE_ANCHOR}](${SHEETS_GUIDE_HREF}) guide covers the Google Sheets import, column mapping and SUMIFS checks.`;
const SHEETS_GUIDE_SECTIONS: Record<string, string> = {
  "/bank-statement-to-csv/": "csv-vs-xlsx",
  "/bank-statement-to-excel/": "csv-or-excel",
};

export default function ToolVariantPage({ content, route }: NativeRouteProps) {
  const page = content as unknown as ToolVariantContent;
  const t = uiStringsFor(siteConfig.language ?? "en");
  const excelPage = route.path === "/bank-statement-to-excel/";
  const excelGuideSection = excelPage ? undefined : EXCEL_GUIDE_SECTIONS[route.path];
  const sheetsGuideSection = route.path === SHEETS_GUIDE_HREF ? undefined : SHEETS_GUIDE_SECTIONS[route.path];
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
              {page.heroText}{" "}
              {page.lastUpdated ? (
                <span className="st-updated">
                  Last updated <time dateTime={page.lastUpdated}>{page.lastUpdated}</time>
                </span>
              ) : null}
              {excelPage && page.ctas?.length ? (
                <span className="st-pagehead-cta">
                  {page.ctas.map((cta) => (
                    <a
                      key={cta.href}
                      className={cta.primary ? "fx-btn fx-btn-primary" : "fx-btn"}
                      href={cta.href}
                    >
                      {cta.label}
                    </a>
                  ))}
                </span>
              ) : null}
            </>
          }
        >
          <StatementConverter t={t} />
        </HeroTool>

        {page.sections.filter((s) => s.id !== "tool" && s.id !== "start").map((section) => (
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
              <Points items={section.items.map((item) => ({ title: item.title, text: <Inline text={item.body} /> }))} />
            )}
            {excelPage && section.steps && section.steps.length > 0 && (
              <Points
                ordered
                items={section.steps.map((step) => ({ title: step.title, text: <Inline text={step.body} /> }))}
              />
            )}
            {excelGuideSection === section.id && (
              <p className="ss-note">
                <Inline text={EXCEL_GUIDE_LINE} />
              </p>
            )}
            {sheetsGuideSection === section.id && (
              <p className="ss-note">
                <Inline text={SHEETS_GUIDE_LINE} />
              </p>
            )}
          </Section>
        ))}

        {page.faq?.length ? (
          <Section id="faq" title="Questions and answers">
            <div className="st-faq">
              {page.faq.map((entry) => (
                <details key={entry.question} className="st-faq-item">
                  <summary>{entry.question}</summary>
                  <p><Inline text={entry.answer} /></p>
                </details>
              ))}
            </div>
          </Section>
        ) : null}
        {page.sections.filter((s) => s.id === "start").map((s) => (
          <Closing
            key={s.id}
            id={s.id}
            title={s.title}
            line={<Inline text={s.body} />}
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
