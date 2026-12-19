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

type PlanItem = { title: string; body: string; trust?: string };
const CHECKOUT_PLAN: Record<string, string> = {
  "200-page pack": "pack-200",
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
  Studio: { big: "$29", terms: "a month · 1,500 pages a month" },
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
            <figure className="st-chart" aria-label="Pages each plan includes, drawn to scale">
              <div className="st-chart-list">
                {[
                  { label: "Free (3 pages a day)", value: 90 },
                  { label: "200-page pack (once)", value: 200 },
                  { label: "Plus (500 a month)", value: 500 },
                  { label: "Studio (1,500 a month)", value: 1500 },
                ].map((bar) => (
                  <div className="st-chart-row" key={bar.label}>
                    <span>{bar.label}</span>
                    <svg viewBox="0 0 1500 12" preserveAspectRatio="none" aria-hidden="true">
                      <rect width={bar.value} height="12" rx="6" ry="2" className="st-chart-bar" fill="var(--accent, #2f6f4f)" />
                    </svg>
                    <span className="st-chart-value">{bar.value.toLocaleString("en-US")} pages</span>
                  </div>
                ))}
              </div>
              <figcaption>Pages included, drawn to scale — 3 a day on the free tool, the rest at the plan's own pace.</figcaption>
            </figure>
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
                    <ul className="st-plan-limits">
                      {item.body.split("\n").map((line, i) => (
                        <li key={i}>
                          <Inline text={line.replace(/^- /, "")} />
                        </li>
                      ))}
                    </ul>
                    {free ? (
                      <a className="fx-btn fx-btn-primary st-plan-cta" href="/">
                        {pricing.ctas[0]?.label ?? "Start free"}
                      </a>
                    ) : plan ? (
                      <>
                        <a
                          className="fx-btn fx-btn-primary st-plan-cta"
                          data-shipsite-checkout
                          data-product={plan}
                          href={`/api/pay/checkout?plan=${plan}`}
                        >
                          {buy?.label ?? "Buy now"}
                        </a>
                        {annual && buyAnnual ? (
                          <p className="st-plan-annual">
                            or pay once for the year:{" "}
                            <a
                              data-shipsite-checkout
                              data-product={annual}
                              href={`/api/pay/checkout?plan=${annual}`}
                            >
                              {buyAnnual.label}
                            </a>
                          </p>
                        ) : null}
                        {item.trust && (
                          <p className="st-plan-trust">
                            <Inline text={item.trust} />
                          </p>
                        )}
                      </>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <p className="st-trust">
              <Inline
                text="All paid checkouts are hosted by Stripe. Refunds within 14 days of a charge — full terms on the [refunds](/refunds/) page. Questions? [Billing FAQ](#faq) is just below."
              />
            </p>
            <p className="st-trust">
              <Inline text={pricing.trustNote} /> <ResultsCount />
            </p>
            <p className="st-trust">
              <a data-shipsite-billing-portal href="/api/pay/portal">
                Manage or cancel your subscription
              </a>
            </p>
            <p className="st-trust">
              <a data-shipsite-restore-purchase href="/api/auth/google/start?returnTo=%2Fpricing%2F">
                Restore a purchase
              </a>{" "}
              — bought as a guest? Sign in with the email you paid with and the plan is granted again, on any
              device.
            </p>
          </Section>
        )}

        {comparison?.table && (
          <Section id={comparison.id} title={comparison.title} lead={<Inline text={comparison.body} />}>
            <div className="ss-scroll">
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
                      {row.cells.map((cell, index) => {
                        if (index === 0)
                          return (
                            <th key={index} scope="row">
                              {cell}
                            </th>
                          );
                        // Equal neighbouring cells state one fact once: span them.
                        if (index > 1 && row.cells[index - 1] === cell) return null;
                        let span = 1;
                        for (let j = index + 1; j < row.cells.length && row.cells[j] === cell; j++) span++;
                        return (
                          <td key={index} colSpan={span}>
                            {cell}
                          </td>
                        );
                      })}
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
