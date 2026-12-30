import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import HomePage from "./HomePage";
import ToolVariantPage from "./ToolVariantPage";
import ContactPage from "./ContactPage";
import LegalPage from "./LegalPage";
import PricingPage from "./PricingPage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/bank-statement-to-csv/": ToolVariantPage,
  "/bank-statement-to-excel/": ToolVariantPage,
  "/bank-statement-to-quickbooks/": ToolVariantPage,
  "/bank-statement-to-qif/": ToolVariantPage,
  "/bank-statement-to-tally-xml-converter/": ToolVariantPage,
  "/chase-bank-statement-to-excel/": ToolVariantPage,
  "/bank-of-america-bank-statement-to-excel/": ToolVariantPage,
  "/wells-fargo-bank-statement-to-excel/": ToolVariantPage,
  "/capital-one-bank-statement-to-excel/": ToolVariantPage,
  "/citi-bank-statement-to-excel/": ToolVariantPage,
  "/credit-card-statement-to-excel/": ToolVariantPage,
  "/supported-banks/": LegalPage,
  "/methodology/": LegalPage,
  "/contact/": ContactPage,
  "/cookies/": LegalPage,
  "/pricing/": PricingPage,
  "/privacy/": LegalPage,
  "/refund/": LegalPage,
  "/refunds/": LegalPage,
  "/terms/": LegalPage,
};

