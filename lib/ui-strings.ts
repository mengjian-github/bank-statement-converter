// The words the site's own code writes, in every language the site serves.
//
// Page copy lives in content/*.json. Everything else a visitor reads comes
// from here: a tool's labels, buttons, placeholders, progress and result
// states, error messages and their fixes, aria-labels, the header's and the
// footer's own words. A component never writes a sentence inline.
//
// How a page uses it: the page (a server component) knows its language
// (siteConfig.language) and passes `uiStringsFor(language)` to its
// "use client" tool as a prop; the tool renders `t.someKey`. This module
// imports nothing, so a client component that does import it ships only
// these strings, never lib/site-config.json.

/** Every string the site's code uses, in the primary language. */
const primary = {
  brand: "Bank Statement Converter",
  skipToContent: "Skip to content",
  menuOpen: "Open menu",
  menuClose: "Close menu",
  footerTagline: "Statement PDF to Excel, CSV — with a balance check before you download.",

  // Tool states
  dropHint: "PDF with selectable text, up to 8 MB",
  chooseFile: "Choose PDF file",
  trySample: "Try a sample",
  convertReady: "Convert to Excel",
  convertNotReady: "Choose a PDF first",
  convertWorking: "Reading page {page} of {total}…",
  convertAgain: "Convert another statement",
  convertAll: "Convert all {total} pages",

  // Errors
  errorTooLarge: "This file is over 8 MB. Trim it or pick a smaller one.",
  errorFormat: "This file could not be opened as a PDF. Check that it is a bank or card statement in PDF format.",
  errorNoText: "No selectable text found. A scan or photo cannot be read in the browser — the paid pack reads scanned statements.",
  errorUnreadable: "The PDF could not be read. Try the original file your bank sent you.",
  errorNetwork: "The statement reader could not finish loading — check your internet connection and try again. Your file is kept.",
  exportRetry: "The Excel export could not load. Check your internet connection, then press Download Excel (.xlsx) again.",
  retryConvert: "Try again",

  // Result
  rowsLabel: "{count} rows",
  pagesShown: "showing pages {shown} of {total}",
  colDate: "Date",
  colDescription: "Description",
  colDebit: "Debit",
  colCredit: "Credit",
  colBalance: "Balance",
  noRows: "No transaction rows were found on the pages read.",
  unreadNote: "{count} lines could not be read into columns and are left out of the sum.",
  checkAgree: "Balance check agrees: opening + movements = closing",
  checkGap: "Balance check: gap of {diff} between the movements and the closing balance",
  checkUnknown: "Balance check could not run: opening or closing balance not found on the pages read.",
  openingClosing: "Opening {opening} · Closing {closing}",
  exceptionsTitle: "This statement does not reconcile — fix the rows before you download",
  exceptionsNote: "The rows below break opening + credits − debits = closing. Edit the amounts here; the download unlocks as soon as the check agrees.",
  exceptionRow: "Row {row}: printed balance {shown}, expected {expected}.",
  exceptionNoBalance: "no balance printed",
  paidFormatTitle: "{format} export is part of a paid plan",
  paidFormatPlus: "Plus — $9 first month, then $15/month: 500 pages a month, QBO and OFX export included.",
  paidFormatPack: "Or the pack — $19 once: 200 pages, valid 12 months, QBO and OFX export included.",
  paidFormatCta: "Get Plus — $9 first month, then $15/mo",
  seePlans: "See plans",
  downloadExcel: "Download Excel (.xlsx)",
  downloadCsv: "Download CSV",
  downloadQbo: "Download QBO (QuickBooks)",
  downloadOfx: "Download OFX",

  // Free-page limit card — the prices follow the pricing contract, and the
  // card links to the plans page: the free-first launch sells nothing in the
  // tool itself.
  paywallTitle: "Convert all {total} pages",
  paywallTitleGeneric: "You have used today's free pages",
  // The limit card leads with the Plus entry offer (experiment
  // exp-paywall-entry-offer-1213): one offer per moment, the entitlements from
  // the pricing contract beside the free limits, the free workaround as one
  // secondary line. No other price leads in this path.
  paywallBulletFree: "Free: 3 pages a day, 4 pages per file, 1 file per drop, xlsx/csv export",
  paywallBulletPlusPages: "Plus: up to 30 pages in one file and up to 20 files in one drop",
  paywallBulletPlusExport: "Plus: QBO and OFX export for your books",
  paywallWorkaround: "Only need a few pages? Convert the rest tomorrow, or split the PDF first.",
  freeLimitNote: "You have used today's {free} free pages.",

  // Contact form
  formEmailLabel: "Your email",
  formMessageLabel: "Your message",
  formSend: "Send message",
  formSending: "Sending…",
  formSent: "Message stored. We reply to the email you gave.",
  formError: "The message could not be stored. Try again in a moment.",
} satisfies Record<string, string>;

export type UiStringKey = keyof typeof primary;
export type UiStrings = Record<UiStringKey, string>;

/** Each secondary language, keyed by its locale code. Written for that
 * market, not translated word for word. A key left out shows the primary
 * text, which QA reports on that locale's pages. */
const translations: Record<string, Partial<UiStrings>> = {};

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = translations[code] ?? translations[code.split("-")[0]] ?? {};
  return { ...primary, ...own } as UiStrings;
}

/** Fill "{name}" slots: formatMessage(t.convertWorking, { page: 1, total: 4 }). */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));
}
