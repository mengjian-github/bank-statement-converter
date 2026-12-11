// Pricing: four plan cards side by side, the limits table, the billing FAQ.
// Copy is the approved content/pricing.json, set from the pricing contract
// alone (monetization/1.3): Free, the 200-page pack, Plus and Studio, each
// yearly price beside its monthly plan. Every paid card carries its own
// checkout link (data-shipsite-checkout → /api/pay/checkout?plan=<tier id>).

import { Section, Container } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { Inline } from "./inline";
import ResultsCount from "@/components/ResultsCount";
import siteConfig from "@/lib/site-config.json";
import type { SiteConfig } from "@/lib/site-config";
import type { NativeRouteProps } from "./registry";

type PlanItem = { title: string; body: string };
const CHECKOUT_PLAN: Record<string, string> = {
  "200-page pack": "pack200",
  Plus: "plus",
  Studio: "studio",
};
// The yearly twins of the two subscriptions: every tier for sale carries its
// own checkout link, monthly and annual alike (pricing contract).
const ANNUAL_PLAN: Record<string, string> = {
  Plus: "plus-annual",
  Studio: "studio-annual",
};
type PricingTable = {
  caption: string;
  columns: string[];
  rows: { cells: string[] }[];
  lastCheckedAt?: string;
};
type SectionBody = {
  id: string;
  title: string;
  body: string;
  items?: PlanItem[];
  table?: PricingTable;
};
type Cta = { label: string; href: string; primary?: boolean; action?: string; product?: string };
type PricingContent = {
  h1: string;
  heroText: string;
  trustNote: string;
  lastUpdated?: string;
  ctas: Cta[];
  sections: SectionBody[];
  faq: { question: string; answer: string }[];
};

const FIGURES: Record<string, { big: string; was?: string; terms: string }> = {
  Free: { big: "$0", terms: "no account needed" },
  "200-page pack": { big: "$19", terms: "once · 200 pages, valid 12 months" },
  Plus: { big: "$9", was: "$15", terms: "first month · then $15/mo" },
  Studio: { big: "$29", terms: "a month · $290 billed yearly" },
};
// The yearly twin's own figure: what a month under the yearly price works out
// to, the share saved against the monthly plan, and the yearly bill.
const ANNUAL_FIGURES: Record<string, { big: string; terms: string }> = {
  "studio-annual": { big: "$24.16/mo", terms: "save 17% · billed $290 yearly" },
};

export default function PricingPage({ content }: NativeRouteProps) {
  const pricing = content as unknown as PricingContent;
  const plans = pricing.sections.find((s) => s.id === "plans");
  const comparison = pricing.sections.find((s) => s.id === "comparison");

  return (
    <div className="st-page">
      <SiteHeader config={siteConfig as unknown as SiteConfig} currentPath="/pricing/" />
      <main id="main">
        <Container className="st-pagehead">
          <h1>{pricing.h1}</h1>
          <p className="st-lede">{pricing.heroText}</p>
          {pricing.lastUpdated && (
            <p className="st-updated">
              Last updated{" "}
              <time dateTime={pricing.lastUpdated}>{pricing.lastUpdated}</time>
            </p>
          )}
        </Container>

        {plans && (
          <Section id={plans.id} title={plans.title} lead={<Inline text={plans.body} />}>
            <div className="st-plans">
              {plans.items?.map((item) => {
                const figure = FIGURES[item.title];
                const free = item.title === "Free";
                const lead = item.title === "200-page pack";
                const plan = CHECKOUT_PLAN[item.title];
                const annual = ANNUAL_PLAN[item.title];
                const buy = pricing.ctas.find((c) => c.action === "checkout" && c.product === plan);
                const buyAnnual = pricing.ctas.find(
                  (c) => c.action === "checkout" && c.product === annual,
                );
                return (
                  <div key={item.title} className={lead ? "st-plan st-plan-lead" : "st-plan"}>
                    <h3>{item.title}</h3>
                    {figure && (
                      <p className="st-figure">
                        <span className="st-figure-big">{figure.big}</span>
                        {figure.was && <s className="st-figure-was">{figure.was}</s>}
                        <span className="st-figure-terms">{figure.terms}</span>
                      </p>
                    )}
                    <p className="st-plan-body">
                      <Inline text={item.body} />
                    </p>
                    {free ? (
                      <a className="fx-btn fx-btn-primary" href="/">
                        {pricing.ctas[0]?.label ?? "Start free"}
                      </a>
                    ) : plan ? (
                      <>
                        <a
                          className="fx-btn fx-btn-primary"
                          data-shipsite-checkout
                          data-product={plan}
                          href={`/api/pay/checkout?plan=${plan}`}
                        >
                          {buy?.label ?? "Buy now"}
                        </a>
                        {annual && buyAnnual ? (
                          <>
                            <a
                              className="fx-btn"
                              data-shipsite-checkout
                              data-product={annual}
                              href={`/api/pay/checkout?plan=${annual}`}
                            >
                              {buyAnnual.label}
                            </a>
                            {ANNUAL_FIGURES[annual] && (
                              <p className="st-figure st-figure-annual">
                                <span className="st-figure-big">{ANNUAL_FIGURES[annual].big}</span>
                                <span className="st-figure-terms">{ANNUAL_FIGURES[annual].terms}</span>
                              </p>
                            )}
                          </>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <p className="st-trust">
              <Inline text={pricing.trustNote} /> <ResultsCount />
            </p>
            <p className="st-trust">
              <a data-shipsite-billing-portal href="/api/pay/portal">
                Manage or cancel your subscription
              </a>
            </p>
          </Section>
        )}

        {comparison?.table && (
          <Section id={comparison.id} title={comparison.title} lead={<Inline text={comparison.body} />}>
            <div className="fx-scroll">
              <table className="st-table">
                <caption>
                  {comparison.table.caption}
                  {comparison.table.lastCheckedAt && (
                    <>
                      {" "}
                      — checked{" "}
                      <time dateTime={comparison.table.lastCheckedAt}>
                        {comparison.table.lastCheckedAt}
                      </time>
                    </>
                  )}
                </caption>
                <thead>
                  <tr>
                    {comparison.table.columns.map((column) => (
                      <th key={column} scope="col">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {comparison.table.rows.map((row) => (
                    <tr key={row.cells[0]}>
                      {row.cells.map((cell, index) =>
                        index === 0 ? (
                          <th key={index} scope="row">
                            {cell}
                          </th>
                        ) : (
                          <td key={index}>{cell}</td>
                        ),
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        )}

        <Section id="faq" title="Billing questions" lead={<Inline text={pricing.sections.find((s) => s.id === "faq")?.body ?? ""} />}>
          <div className="st-faq">
            {pricing.faq.map((entry) => (
              <details key={entry.question} className="st-faq-item">
                <summary>{entry.question}</summary>
                <p>
                  <Inline text={entry.answer} />
                </p>
              </details>
            ))}
          </div>
        </Section>
      </main>
      <SiteFooter config={siteConfig as unknown as SiteConfig} />
    </div>
  );
}
