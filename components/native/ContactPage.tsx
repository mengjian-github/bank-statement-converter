// Contact: what to write about, what the page cannot do, then the form —
// the address the visitor reaches, with the fields the Worker needs.

import { Section, Container, Points } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import siteConfig from "@/lib/site-config.json";
import type { SiteConfig } from "@/lib/site-config";
import { ContactForm } from "./ContactForm";
import { Inline } from "./inline";
import type { NativeRouteProps } from "./registry";

type SectionBody = {
  id: string;
  title: string;
  body: string;
  items?: { title: string; body: string }[];
};
type ContactContent = {
  h1: string;
  heroText: string;
  ctas?: { label: string; href: string; primary?: boolean }[];
  sections: SectionBody[];
};

export default function ContactPage({ content }: NativeRouteProps) {
  const contact = content as unknown as ContactContent;
  const t = uiStringsFor("en");
  const formSection = contact.sections.find((s) => s.id === "message-form");

  return (
    <div className="st-page">
      <SiteHeader config={siteConfig as unknown as SiteConfig} currentPath="/contact/" />
      <main id="main">
        <Container className="st-pagehead">
          <h1>{contact.h1}</h1>
          <p className="st-lede">{contact.heroText}</p>
          {(contact as unknown as { lastUpdated?: string }).lastUpdated && (
            <p className="st-updated">
              Last updated{" "}
              <time dateTime={(contact as unknown as { lastUpdated?: string }).lastUpdated}>
                {(contact as unknown as { lastUpdated?: string }).lastUpdated}
              </time>
            </p>
          )}
        </Container>

        {contact.sections
          .filter((section) => section.id !== "message-form")
          .map((section) => (
            <Section
              key={section.id}
              id={section.id}
              title={section.title}
              lead={<Inline text={section.body} />}
            >
              {section.items && section.items.length > 0 && (
                <Points items={section.items.map((item) => ({ title: item.title, text: item.body }))} />
              )}
            </Section>
          ))}

        {formSection && (
          <Section id={formSection.id} title={formSection.title} lead={<Inline text={formSection.body} />}>
            <ContactForm t={t} />
          </Section>
        )}
      </main>
      <SiteFooter config={siteConfig as unknown as SiteConfig} />
    </div>
  );
}
