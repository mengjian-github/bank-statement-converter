"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";
import { OfferCard, type PaywallOffer } from "@/components/Paywall";
import { track } from "@/lib/shipsite-events";

// The limit moment's entry offer, exactly as the pricing contract's entry
// offer states it (experiment exp-paywall-entry-offer-1213, lever
// entry-offer-first): Plus first month $9, then $15/month.
const ENTRY_OFFER: PaywallOffer = {
  id: "plus-intro",
  tierId: "plus",
  button: "Get Plus — $9 first month",
  terms: "then $15/month",
  href: "/api/pay/checkout?plan=plus",
};
import {
  groupLines,
  parseStatement,
  reconcileBalances,
  formatMoney,
  round2,
  type Line,
  type Row,
} from "@/lib/statement-parse";

const FREE_PAGES = 3;
const MAX_BYTES = 8 * 1024 * 1024;

type Phase = "idle" | "working" | "done" | "error";

// The account details a paid export needs. Every value is validated by the
// visitor in the form before the file is written; nothing is guessed.
const ACCOUNT_TYPES = [
  "CHECKING",
  "SAVINGS",
  "MONEYMRKT",
  "CD",
  "CREDITCARD",
] as const;
type AccountType = (typeof ACCOUNT_TYPES)[number];
type ExportAccountForm = { f: "qbo" | "ofx" };
type ExportAccount = {
  bankId: string;
  acct: string;
  type: AccountType;
  currency: string;
};

type CardBasis = "unsupported" | "confirm" | "owed";

function checkCard(rows: Row[], opening: number | null, closing: number | null, basis: CardBasis) {
  if (basis !== "owed" || opening === null || closing === null || !rows.length) {
    return { agree: null, diff: null, badRows: [] as number[] };
  }
  const badRows: number[] = [];
  let expected = opening;
  for (const [i, r] of rows.entries()) {
    const debit = r.debit ?? 0, credit = r.credit ?? 0;
    expected = round2(expected + debit - credit);
    if ((debit > 0) === (credit > 0) || debit < 0 || credit < 0 ||
        round2(debit) !== debit || round2(credit) !== credit ||
        (r.balance !== null && r.balance !== expected)) badRows.push(i);
  }
  const diff = round2(closing - expected);
  return { agree: diff === 0 && !badRows.length, diff, badRows };
}

type Outcome = {
  selection: number;
  cardBasis?: CardBasis;
  signedCard?: boolean;
  name: string;
  rows: Row[];
  unreadCount: number;
  totalPages: number;
  pagesShown: number;
  opening: number | null;
  closing: number | null;
  agree: boolean | null;
  diff: number | null;
  badRows: number[];
};

export default function StatementConverter({ t, cardPage = false }: { t: UiStrings; cardPage?: boolean }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Pick, drop, retry and sample share one generation, even before a sample fetch resolves.
  const selection = useRef(0);
  useEffect(() => () => { ++selection.current; }, []);
  const [dragOver, setDragOver] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [csvDelimiter, setCsvDelimiter] = useState<"comma" | "semicolon" | "tab">("comma");
  const [csvBom, setCsvBom] = useState(true);
  const [showLimit, setShowLimit] = useState(false);
  const [showExceptions, setShowExceptions] = useState(false);
  const [showPaidFormat, setShowPaidFormat] = useState<"qbo" | "ofx" | null>(null);
  // Formats the visitor's plan allows, read from GET /api/pay/plan's
  // current.formats. Loading and failed are never "allowed": the buttons
  // stay off until a read succeeds and lists the format.
  const [planFormats, setPlanFormats] = useState<string[] | null>(null);
  const [planFormatsError, setPlanFormatsError] = useState<string | null>(null);
  const [planLoadAt, setPlanLoadAt] = useState(0);
  // Account details for QBO/OFX: state only — never sent anywhere, never in
  // the URL, analytics or logs; cleared on reset and on a new file.
  const [bankId, setBankId] = useState("");
  const [acctNumber, setAcctNumber] = useState("");
  const [acctType, setAcctType] = useState<AccountType | "">("");
  const [acctCurrency, setAcctCurrency] = useState("");
  const [exportFormError, setExportFormError] = useState<string | null>(null);
  const [exportFormTouched, setExportFormTouched] = useState(false);
  // The account details of the export being prepared. They live only in this
  // component's memory: never uploaded, never stored, never in the URL, and
  // never printed anywhere but the generated file.
  const [exportForm, setExportForm] = useState<ExportAccountForm | null>(null);
  // Account details never leave this component: no storage, no network, no
  // analytics, nothing in the URL. They live in this closure and in the two
  // input elements while the form is open, and are dropped with it.
  const seq=useRef(0), reads=useRef(0);
  const bankIdRef = useRef<HTMLInputElement | null>(null);
  const acctIdRef = useRef<HTMLInputElement>(null);
  // Paywall visibility: report each card once per visible episode, never on re-renders.
  const paywallSeen = useRef<{ export: boolean; limit: boolean }>({ export: false, limit: false });
  const exportPaywallOpen = showPaidFormat !== null;
  const limitPaywallOpen = remaining !== null && remaining <= 0 && !showPaidFormat && (showLimit || phase === "done");
  useEffect(() => {
    if (exportPaywallOpen && !paywallSeen.current.export) {
      paywallSeen.current.export = true;
      track("paywall_shown", { moment: "export", offer_id: ENTRY_OFFER.id });
    } else if (!exportPaywallOpen) {
      paywallSeen.current.export = false;
    }
    if (limitPaywallOpen && !paywallSeen.current.limit) {
      paywallSeen.current.limit = true;
      track("paywall_shown", { moment: "limit", offer_id: ENTRY_OFFER.id });
    } else if (!limitPaywallOpen) {
      paywallSeen.current.limit = false;
    }
  }, [exportPaywallOpen, limitPaywallOpen]);

  const clearAccountFields = useCallback(() => {
    setBankId("");
    setAcctNumber("");
    setAcctType("" as AccountType | "");
    setAcctCurrency("");
    setExportFormError(null);
    setExportFormTouched(false);
    ++seq.current;setExportForm(null);setShowPaidFormat(null);
    setExportError(null);
  }, []);

  const applyExportForm=async()=>{
    if(!outcome||!exportForm)return;
    if(blocked){gateExport();return}
    setExportFormTouched(true);
    const b=bankId.trim(),a=acctNumber.trim(),c=acctCurrency.trim().toUpperCase();
    const id=(s:string)=>/^[A-Za-z0-9_.-]{1,64}$/.test(s)&&/[A-Za-z0-9]/.test(s);
    if(!b||!a||!c)return setExportFormError(null);
    if(!id(b))return setExportFormError(t.exportFieldBankIdError);
    if(!id(a))return setExportFormError(t.exportFieldAccountError);
    if(!acctType||!ACCOUNT_TYPES.includes(acctType))return setExportFormError(t.exportFieldAccountTypeRequired);
    if(!/^[A-Z]{3}$/.test(c))return setExportFormError(t.exportFieldCurrencyError);
    const {f}=exportForm;
    if(!await allowed(f))return;
    const body=buildOfx(f==="qbo",{bankId:b,acct:a,type:acctType,currency:c});
    if(!body)return setExportFormError(t.exportDateRangeError);
    saveBlob(new Blob([body],{type:f==="qbo"?"application/vnd.intu.QBO":"application/x-ofx"}),"."+f);
    clearAccountFields();
  };

  const readPlanFormats = useCallback(async (): Promise<string[] | null> => {
    const n=++reads.current;try{
      const res = await fetch("/api/pay/plan", { credentials: "same-origin" });
      if (!res.ok) throw new Error(String(res.status));
      const j: unknown = await res.json();
      // The worker answers {plans, current}; the allowed formats are on
      // current.formats — never a top-level formats key.
      const cur = j && typeof j === "object" ? (j as { current?: unknown }).current : undefined;
      const formats = cur && typeof cur === "object" ? (cur as { formats?: unknown }).formats : undefined;
      if (!Array.isArray(formats)) throw new Error("bad-shape");
      const list = formats.filter((x): x is string => typeof x === "string" && x.length > 0);
      if(!list.length||list.length!==formats.length)throw new Error("bad-shape");
      if(n!==reads.current)return null;setPlanFormats(list);
      setPlanFormatsError(null);
      return list;
    } catch {
      // Nothing is allowed until a read succeeds: no silent pass on failure.
      if(n!==reads.current)return null;setPlanFormats(null);
      setPlanFormatsError(t.formatsCheckFailed);
      return null;
    }
  }, [t]);

  useEffect(() => {
    void readPlanFormats();
  }, [readPlanFormats, planLoadAt]);
  const retryPlanFormats = () => setPlanLoadAt((n) => n + 1);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  // The file behind a failed first read is kept so the retry button can
  // re-run it without asking the visitor to pick it again.
  const lastFileRef = useRef<File | null>(null);
  // True while the statement on screen came from "Try a sample": its result
  // and exports are the site's own example, so they never count toward the
  // visitor's usage or the analytics totals (SiteEvents marks the same runs
  // via data-shipsite-sample).
  const sampleRef = useRef(false);
  const [exportError, setExportError] = useState<string | null>(null);
  // The parser module chunk and the 1.2 MB pdf.js worker script are fetched
  // cold at click time otherwise; on a slow connection that pushes the run
  // past the visitor's patience. Warm both while the browser is idle so the
  // first conversion starts parsing immediately.
  const workerUrlRef = useRef<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const warm = () => {
      if (cancelled) return;
      void import("pdfjs-dist/build/pdf.mjs").catch(() => {});
      fetch("/pdf.worker.min.mjs")
        .then((r) => (r.ok ? r.blob() : null))
        .then((b) => {
          if (!cancelled && b) workerUrlRef.current = URL.createObjectURL(b);
        })
        .catch(() => {});
    };
    // Warm on mount, not on idle: a 1.2 MB worker fetch must be under way
    // (ideally done) before the first click, or a slow connection turns the
    // first conversion into a multi-second wait with the button disabled.
    warm();
    return () => {
      cancelled = true;
    };
  }, []);

  const planLoading = planFormats === null && planFormatsError === null;
  // A chunk or fetch failure loading the parser or the exporter must not read
  // as "this file is unreadable": it keeps the visitor's file and work.
  const isNetworkError = (e: unknown) => {
    const s = `${(e as Error | null)?.name ?? ""} ${(e as Error | null)?.message ?? String(e)}`;
    return /ChunkLoadError|Loading chunk|Failed to fetch|NetworkError|Load failed|dynamically imported module|fetch failed|worker_load_failed/i.test(s);
  };

  useEffect(() => {
    let alive = true;
    fetch("/api/usage", { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { pages_remaining?: number } | null) => {
        if (alive && j && typeof j.pages_remaining === "number") setRemaining(j.pages_remaining);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const convert = useCallback(
    async (file: File | null, sample = file === null) => {
      const id = ++selection.current;
      const current = () => id === selection.current;
      setOutcome(null);
      setShowExceptions(false);
      lastFileRef.current = file;
      sampleRef.current = sample;
      setShowLimit(false);
      setError(null);
      setPhase("working");
      if (!sample) track("task_start");
      setProgress({ done: 0, total: 0 });
      try {
        // A new file clears the QBO/OFX account fields: what was typed for
        // the previous statement is never applied to this one.
        clearAccountFields();
        if (!file) {
          const response = await fetch("/sample-statement.pdf");
          if (!current()) return;
          if (!response.ok) throw new Error("sample_unavailable");
          const blob = await response.blob();
          if (!current()) return;
          file = new File([blob], "sample-statement.pdf", { type: "application/pdf" });
          lastFileRef.current = file;
        }
        if (file.size > MAX_BYTES) throw new Error("too_large");
        const buf = await file.arrayBuffer();
        if (!current()) return;
        const pdfjs = await import("pdfjs-dist/build/pdf.mjs");
        if (!current()) return;
        // One fresh browser module Worker per attempt, handed to pdf.js as an
        // explicit PDFWorker({ port }). A blocked worker load poisons pdf.js's
        // shared worker singleton (it caches the rejected promise and keeps
        // falling back to a fake worker), so after the network recovers the
        // retry would never re-fetch the worker script. An isolated worker
        // per read makes every attempt real and retryable.
        const worker = new Worker(workerUrlRef.current ?? "/pdf.worker.min.mjs", { type: "module" });
        const pdfWorker = new pdfjs.PDFWorker({ port: worker });
        let rejectWorkerFailure: (e: Error) => void = () => {};
        const workerFailure = new Promise<never>((_, reject) => {
          rejectWorkerFailure = reject;
        });
        workerFailure.catch(() => {});
        const onWorkerFailure = () =>
          rejectWorkerFailure(new Error("worker_load_failed"));
        worker.addEventListener("error", onWorkerFailure);
        worker.addEventListener("messageerror", onWorkerFailure);
        const raceRead = <T,>(p: Promise<T>): Promise<T> =>
          Promise.race([p, workerFailure]) as Promise<T>;
        let doc: import("pdfjs-dist").PDFDocumentProxy | undefined;
        try {
          doc = await raceRead<import("pdfjs-dist").PDFDocumentProxy>(
            pdfjs.getDocument({ data: buf, worker: pdfWorker, cMapUrl: "/pdfjs/cmaps/", cMapPacked: true }).promise,
          );
          if (!current()) return;
          const totalPages = doc.numPages;
          const allowed = Math.min(
            totalPages,
            sample ? FREE_PAGES : remaining === null ? FREE_PAGES : Math.max(0, remaining),
          );
          const lines: Line[] = [];
          let unreadCount = 0;
          for (let i = 1; i <= allowed; i++) {
            setProgress({ done: i, total: allowed });
            const page = await raceRead(doc.getPage(i));
            if (!current()) return;
            const content = await raceRead(page.getTextContent());
            if (!current()) return;
            const words = content.items.map((item) => {
              const tr = "transform" in item ? item.transform : [0, 0, 0, 0, 0, 0];
              return {
                str: "str" in item ? item.str : "",
                x: tr[4],
                y: tr[5],
              };
            });
            const pageLines = groupLines(words);
            const parsed = parseStatement(pageLines);
            unreadCount += parsed.unread.length;
            lines.push(...pageLines);
          }
          const card = cardPage && !sample;
          const result = parseStatement(lines, card);
          const headers = card ? new Set(lines.filter(l => /^date description\b/i.test(l.text)).map(l => l.text.toLowerCase())) : new Set<string>();
          const header = [...headers][0] ?? "";
          const signedCard = /^date description amount(?: balance)?$/.test(header);
          const reviewable = card && headers.size === 1 && (signedCard || /^date description debits? credits?(?: balance)?$/.test(header)) &&
            allowed === totalPages && !result.unread.length &&
            result.opening !== null && result.closing !== null && result.rows.length > 0 &&
            lines.filter(l => /^previous balance\b/i.test(l.text)).length === 1 &&
            lines.filter(l => /^new balance\b/i.test(l.text)).length === 1;
          setOutcome({
            selection: id,
            name: file.name,
            signedCard,
            cardBasis: card ? (reviewable ? "confirm" : "unsupported") : undefined,
            rows: result.rows,
            unreadCount,
            totalPages,
            pagesShown: allowed,
            opening: result.opening,
            closing: result.closing,
            agree: result.agree,
            diff: result.diff,
            badRows: result.badRows,
          });
          setPhase("done");
          if (!sample) track("task_complete");
          if (!sample) {
            fetch("/api/usage/pages", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ pages: allowed }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((j: { pages_remaining?: number } | null) => {
              if (j && typeof j.pages_remaining === "number") setRemaining(j.pages_remaining);
            })
            .catch(() => {});
          }
          requestAnimationFrame(() => { if (current()) resultRef.current?.scrollIntoView({ block: "nearest" }); });
        } finally {
          // Every attempt cleans up its own worker: listeners off, document
          // and PDFWorker destroyed, browser worker terminated. Nothing of
          // this attempt survives to poison the next one.
          worker.removeEventListener("error", onWorkerFailure);
          worker.removeEventListener("messageerror", onWorkerFailure);
          try { if (doc) await (doc as unknown as { destroy(): Promise<void> }).destroy(); } catch {}
          try { pdfWorker.destroy(); } catch {}
          worker.terminate();
        }
      } catch (e) {
        if (!current()) return;
        if (isNetworkError(e)) {
          // A failed download of the reader script is not a bad file: keep it
          // and offer the retry button. Usage is charged only on success.
          setError(t.errorNetwork);
        } else {
          setError(
            e instanceof Error && e.message === "too_large"
              ? t.errorTooLarge
              : e instanceof Error && e.message === "unsupported_format"
                ? t.errorFormat
                : t.errorUnreadable,
          );
          if (!(e instanceof Error && (e.message === "too_large" || e.message === "unsupported_format"))) {
            lastFileRef.current = null;
          }
        }
        setPhase("error");
        if (!sample) track("task_error");
      }
    },
    [remaining, t, cardPage, clearAccountFields],
  );

  // A cell edited in the preview updates the row and re-runs the balance check,
  // so the visitor can fix a misread figure before the workbook leaves the page.
  const updateRow = useCallback(
    (index: number, field: "date" | "description" | "debit" | "credit" | "balance", raw: string) => {
      ++seq.current;setOutcome((prev)=>{
        if (!prev) return prev;
        const rows = prev.rows.map((r, i) => {
          if (i !== index) return r;
          if (field === "date" || field === "description") return { ...r, [field]: raw };
          const n = Number(raw.replace(/[,$\s]/g, ""));
          return { ...r, [field]: raw.trim() === "" || !Number.isFinite(n) ? null : n };
        });
        const check = prev.cardBasis ? checkCard(rows, prev.opening, prev.closing, prev.cardBasis)
          : reconcileBalances(rows, prev.opening, prev.closing);
        return { ...prev, rows, ...check };
      });
    },
    [],
  );

  const saveBlob = (blob: Blob, suffix: string) => {
    if (!outcome || outcome.selection !== selection.current) return;
    if (!sampleRef.current) {
      track("export", { format: suffix.replace(/^\./, "").toLowerCase() });
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = outcome.name.replace(/\.pdf$/i, "") + suffix;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  // No export until the result reconciles: a wrong file is worse than none.
  const blocked =
    outcome !== null && (outcome.agree === false || outcome.badRows.length > 0 || (outcome.cardBasis !== undefined && outcome.agree !== true));
  const gateExport = () => {
    setShowExceptions(true);
    setShowPaidFormat(null);
  };
  // The plan boundary sits in the download itself: a paid format never leaves
  // the free tier, and the visitor is shown the one fitting paid offer.
  // The entitlement is re-read at the click; a failed read blocks the file
  // (no silent pass), and a format outside the plan is refused outright.
  // Paid formats are decided by one reader only: readPlanFormats. Both
  // QBO and OFX buttons go through this single async flow, which awaits a
  // valid array that contains the format before the form opens. A failed
  // read, a stale closure or a format outside the plan never passes.
  const allowed=async(f:ExportAccountForm["f"])=>{
    const n=++seq.current;
    const list=await readPlanFormats();
    if(n!==seq.current||!list)return false;
    if(!list.includes(f)){clearAccountFields();setShowPaidFormat(f);return false}
    setShowPaidFormat(null);return true;
  };
  const openPaidFormat=async(f:ExportAccountForm["f"])=>{
    if(blocked)return gateExport();
    if(await allowed(f)){setExportFormTouched(false);setExportFormError(null);setExportForm({f});requestAnimationFrame(()=>bankIdRef.current?.scrollIntoView({block:"center"}))}
  };

  const downloadXlsx = useCallback(async () => {
    if (!outcome) return;
    if (blocked) {
      gateExport();
      return;
    }
    const revision = seq.current;
    const current = () => outcome.selection === selection.current && revision === seq.current;
    if (!current()) return;
    setExportError(null);
    try {
      const XLSX = await import("xlsx");
      if (!current()) return;
      const aoa: (string | number | null)[][] = [
        [t.colDate, t.colDescription, t.colDebit, t.colCredit, t.colBalance],
        ...outcome.rows.map((r) => [r.date, r.description, r.debit, r.credit, r.balance]),
      ];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Statement");
      const out = XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
      saveBlob(new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), ".xlsx");
    } catch (e) {
      if (!current()) return;
      if (isNetworkError(e)) {
        // A failed download of the exporter chunk keeps the statement, the
        // table and every edit; pressing Download Excel again retries it.
        setExportError(t.exportRetry);
        return;
      }
      throw e;
    }
  }, [outcome, t, blocked]);

  // --- Strict date reading -------------------------------------------------
  // Every date in the table must be a real calendar date. Two forms are
  // accepted: ISO YYYY-MM-DD (unambiguous), or a day-first/month-first form
  // only when every row in the table agrees on the same direction; a table
  // that mixes the two, or holds an impossible date, is refused with a hint
  // to rewrite the rows as YYYY-MM-DD. Returns null on any invalid row.
  const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const MONTHS_LONG = ["january","february","march","april","may","june","july","august","september","october","november","december"];
  const realDate = (y: number, mo: number, d: number) =>
    new Date(Date.UTC(y, mo - 1, d)).getUTCFullYear() === y &&
    new Date(Date.UTC(y, mo - 1, d)).getUTCMonth() === mo - 1 &&
    new Date(Date.UTC(y, mo - 1, d)).getUTCDate() === d;

  /** One row's date → "YYYYMMDD", or null when it is not a real date. */
  const readDate = (raw: string, dir: "iso" | "dmy" | "mdy" | null): string | null => {
    const s = raw.trim();
    if (!s) return null;
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (m) {
      const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
      return realDate(y, mo, d) ? `${m[1]}${m[2].padStart(2, "0")}${m[3].padStart(2, "0")}` : null;
    }
    // Day + month name + year, e.g. "3 September 2025" or "3 Sep 2025"
    m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,})\.?\s+(\d{4})$/);
    if (m) {
      const idx = MONTHS_LONG.findIndex((x) => x === m?.[2].toLowerCase());
      const short=MONTHS.findIndex(x=>x.toLowerCase()===m?.[2].toLowerCase());
      const mo = idx >= 0 ? idx + 1 : short >= 0 ? short + 1 : 0;
      if (mo === 0) return null;
      const y = Number(m[3]), d = Number(m[1]);
      return realDate(y, mo, d) ? `${m[3]}${String(mo).padStart(2, "0")}${m[1].padStart(2, "0")}` : null;
    }
    m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (m) {
      const a = Number(m[1]), b = Number(m[2]), y = Number(m[3]);
      if (dir === null) return null;
      if (dir === "dmy") return realDate(y, b, a) ? `${m[3]}${m[2].padStart(2, "0")}${m[1].padStart(2, "0")}` : null;
      return realDate(y, a, b) ? `${m[3]}${m[1].padStart(2, "0")}${m[2].padStart(2, "0")}` : null;
    }
    return null;
  };

  /** The statement's dates, or null when any row is unusable. */
  const statementDates = (): { dates: string[]; min: string; max: string } | null => {
    if (!outcome) return null;
    const raw = outcome.rows.map((r) => r.date.trim());
    let dir:"dmy"|"mdy"|null=null;
    for(const s of raw){
      const x=s.match(/^(\d{1,2})[/-](\d{1,2})[/-]\d{4}$/);if(!x)continue;
      const d=+x[1]>12?"dmy":+x[2]>12?"mdy":null;
      if(dir&&d&&dir!==d)return null;if(d)dir=d;
    }
    const dates: string[] = [];
    for (const s of raw) {
      const iso = readDate(s, s.match(/^\d{4}[-/.]/) ? "iso" : dir);
      if (iso === null) return null;
      dates.push(iso);
    }
    if (dates.length === 0) return null;
    const sorted = [...dates].sort();
    return { dates, min: sorted[0], max: sorted[sorted.length - 1] };
  };

  // FITID must be stable across exports and identical for the same row, but
  // must never expose the account number: it is a local hash of the account
  // (as a salt, never written out), the date, the amount, the description and
  // the running index of that same value in the table.
  const fitid = (acct: string, date: string, amount: string, desc: string, dup: number): string => {
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    const mix = (s: string) => {
      for (let i = 0; i < s.length; i++) {
        h1 = Math.imul(h1 ^ s.charCodeAt(i), 0x01000193) >>> 0;
        h2 = Math.imul(h2 + s.charCodeAt(i) + (h1 & 0xff), 0x85ebca6b) >>> 0;
      }
    };
    mix(acct);
    mix(date);
    mix(amount);
    mix(desc);
    mix(String(dup));
    return `${h1.toString(36)}${h2.toString(36)}${dup}`;
  };

  /** Escape one field for the OFX SGML body. */
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\r?\n/g, " ").trim();

  const buildOfx = useCallback(
    (qbo: boolean, fields: ExportAccount) => {
      if (!outcome) return "";
      const range = statementDates();
      if (!range) return "";
      const bankId = esc(fields.bankId);
      const acct = esc(fields.acct);
      const cur = esc(fields.currency).toUpperCase();
      const type=fields.type;
      const header = qbo
        ? "OFXHEADER:100\r\nDATA:OFXSGML\r\nVERSION:102\r\nSECURITY:NONE\r\nENCODING:UTF-8\r\nCHARSET:1252\r\nCOMPRESSION:NONE\r\nOLDFILEUID:NONE\r\nNEWFILEUID:NONE\r\n\r\n"
        : "OFXHEADER:100\r\nDATA:OFXSGML\r\nVERSION:102\r\nSECURITY:NONE\r\nENCODING:UTF-8\r\nCOMPRESSION:NONE\r\nOLDFILEUID:NONE\r\nNEWFILEUID:NONE\r\n\r\n";
      const seen = new Map<string, number>();
      const rows = outcome.rows
        .map((r, i) => {
          const amount = round2((r.credit ?? 0) - (r.debit ?? 0));
          const amt = amount.toFixed(2);
          const desc = esc(r.description);
          const key = `${range.dates[i]}|${amt}|${desc}`;
          const dup = (seen.get(key) ?? 0) + 1;
          seen.set(key, dup);
          const type2 = amount < 0 ? "DEBIT" : "CREDIT";
          return [
            "<STMTTRN>",
            `<TRNTYPE>${type2}`,
            `<DTPOSTED>${range.dates[i]}`,
            `<TRNAMT>${amt}`,
            `<FITID>${fitid(acct, range.dates[i], amt, desc, dup)}`,
            `<NAME>${desc}`,
            "</STMTTRN>",
          ].join("\r\n");
        })
        .join("\r\n");
      return (
        header +
        [
          "<OFX>",
          "<BANKMSGSRSV1><STMTTRNRS><TRNUID>1",
          "<STATUS><CODE>0<SEVERITY>INFO</STATUS>",
          `<STMTRS><CURDEF>${cur}`,
          `<BANKACCTFROM><BANKID>${bankId}<ACCTID>${acct}<ACCTTYPE>${type}</BANKACCTFROM>`,
          "<BANKTRANLIST>",
          `<DTSTART>${range.min}`,
          `<DTEND>${range.max}`,
          rows,
          "</BANKTRANLIST>",
          outcome.closing !== null ? `<BALAMT>${round2(outcome.closing).toFixed(2)}` : "",
          "</STMTRS></STMTTRNRS></BANKMSGSRSV1>",
          "</OFX>",
        ].join("\r\n") +
        "\r\n"
      );
    },
    [outcome],
  );

  const downloadQbo = useCallback(() => {
    void openPaidFormat("qbo");
  }, [openPaidFormat]);

  const downloadOfx = useCallback(() => {
    void openPaidFormat("ofx");
  }, [openPaidFormat]);

  const downloadCsv = useCallback(() => {
    if (!outcome) return;
    if (blocked) {
      gateExport();
      return;
    }
    const delim = csvDelimiter === "semicolon" ? ";" : csvDelimiter === "tab" ? "\t" : ",";
    const cell = (v: string | number | null) => {
      const s = v === null ? "" : String(v);
      return /["\n]/.test(s) || s.includes(delim) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = [
      [t.colDate, t.colDescription, t.colDebit, t.colCredit, t.colBalance].map(cell).join(delim),
      ...outcome.rows.map((r) =>
        [r.date, r.description, r.debit, r.credit, r.balance].map(cell).join(delim),
      ),
    ];
    const body = (csvBom ? "\uFEFF" : "") + lines.join("\r\n");
    saveBlob(new Blob([body], { type: "text/csv;charset=utf-8" }), ".csv");
  }, [outcome, t, csvDelimiter, csvBom, blocked]);

  const loadSample = useCallback(() => convert(null), [convert]);

  const exhausted = remaining !== null && remaining <= 0;
  const ready = phase !== "working";
  const limitHit = outcome !== null && outcome.totalPages > outcome.pagesShown;
  // The rows whose printed balance breaks opening + credits − debits = closing.
  const exceptionRows: { index: number; expected: number; balance: number | null }[] = [];
  if (blocked && outcome !== null && !outcome.cardBasis) {
    let prev = outcome.opening ?? 0;
    outcome.rows.forEach((r, i) => {
      const expected = round2(prev + (r.credit ?? 0) - (r.debit ?? 0));
      if (r.balance !== null && round2(r.balance - expected) !== 0) {
        exceptionRows.push({ index: i, expected, balance: r.balance });
      }
      prev = r.balance ?? expected;
    });
  }

  return (
    <div
      className="st-tool"
      data-capability="statement-converter"
      data-operation="convert"
      data-state={outcome ? "success" : undefined}
    >
      <div className="st-input">
        <div
          className={"st-drop" + (dragOver ? " st-drop-over" : "")}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const file = e.dataTransfer.files?.[0];
            if (file) convert(file);
          }}
        >
          <svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 16V4m0 0L7 9m5-5 5 5" />
            <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
          </svg>
          <p className="st-drop-hint">{t.dropHint}</p>
          <input
            ref={inputRef}
            id="st-file"
            data-tool-input="statement"
            type="file"
            aria-label={t.chooseFile}
            aria-describedby="statement-page-note"
            accept="application/pdf,.pdf"
            className="st-file-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) convert(file);
              e.target.value = "";
            }}
          />
          <button type="button" className="st-choose" aria-describedby="statement-page-note" onClick={() => inputRef.current?.click()}>
            {t.chooseFile}
          </button>
        </div>
        {/* The first screen's only explanatory line: what the free plan gives
            and what a paid plan adds, said once for every visitor (it also
            describes the controls to screen readers). */}
        {!outcome ? (
          <p id="statement-page-note" className="st-note" style={{ margin: 0, textAlign: "center", fontSize: "0.9375rem", lineHeight: 1.45 }}>
            Free converts PDFs to Excel and CSV with a balance check; a <a href="/pricing/">paid plan</a> adds higher limits and QBO/OFX exports.
          </p>
        ) : null}
        <button type="button" className="st-sample" data-shipsite-sample data-demo-sample aria-describedby="statement-page-note" onClick={loadSample}>
          {t.trySample}
        </button>
        <div className="capability-actions">
          <button
            type="button"
            className={"st-primary primary" + (ready ? " st-primary-ready" : " st-primary-wait")}
            data-operation="convert"
            data-jtbd-action="convert"
            aria-disabled={!ready}
            aria-busy={phase === "working"}
            onClick={() => {
              if (phase === "working") return;
              if (exhausted) {
                setShowLimit(true);
                return;
              }
              inputRef.current?.click();
            }}
          >
          {phase === "working"
            ? formatMessage(t.convertWorking, { page: String(progress.done), total: String(progress.total || 1) })
            : outcome && limitHit
              ? t.convertAgain
              : t.convertReady}
        </button>
        {phase === "working" ? (
          <div
            className="st-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={progress.total || 1}
            aria-valuenow={progress.done}
          >
            <div className="st-progress-fill" style={{ width: `${((progress.done / (progress.total || 1)) * 100).toFixed(1)}%` }} />
          </div>
        ) : null}
        </div>
        {error ? (
          <p className="st-error" role="alert">
            {error}
          </p>
        ) : null}
        {error === t.errorNetwork && lastFileRef.current ? (
          <button
            type="button"
            className="st-choose"
            onClick={() => lastFileRef.current && convert(lastFileRef.current, sampleRef.current)}
          >
            {t.retryConvert}
          </button>
        ) : null}
      </div>

      {phase === "idle" ? (
        <figure className="st-example" data-product-demo="public-sample" data-demo-result>
          {/* Counters, lanes and figures live after the run or on the pricing
              page, so only this caption is left above the tool's bottom. */}
          <figcaption className="st-status">Example output — sample-statement.pdf.</figcaption>
          <div className="st-tablewrap st-example-output" data-demo-result>
            <table className="st-table">
              <thead>
                <tr>
                  <th scope="col">{t.colDate}</th>
                  <th scope="col">{t.colDescription}</th>
                  <th scope="col">{t.colDebit}</th>
                  <th scope="col">{t.colCredit}</th>
                  <th scope="col">{t.colBalance}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>01 Jun 2026</td>
                  <td>Salary deposit</td>
                  <td className="st-money"></td>
                  <td className="st-money">2,400.00</td>
                  <td className="st-money">3,650.00</td>
                </tr>
                <tr>
                  <td>03 Jun 2026</td>
                  <td>Grocery Store</td>
                  <td className="st-money">86.40</td>
                  <td className="st-money"></td>
                  <td className="st-money">3,563.60</td>
                </tr>
                <tr>
                  <td>26 Jun 2026</td>
                  <td>Transfer to savings</td>
                  <td className="st-money">500.00</td>
                  <td className="st-money"></td>
                  <td className="st-money">3,058.80</td>
                </tr>
              </tbody>
            </table>
          </div>
        </figure>
      ) : null}

      {outcome ? (
        <div className="st-result" ref={resultRef} data-tool-output data-demo-result>
          {sampleRef.current ? (
            <p className="st-status st-sample-note">Sample result — this is the site's own example file; it does not count toward your allowance. You can download the sample CSV. Choose your own PDF to check your transactions.</p>
          ) : null}
          <p className="st-status">
            {formatMessage(t.rowsLabel, { count: String(outcome.rows.length) })}
            {outcome.pagesShown < outcome.totalPages
              ? ` · ${formatMessage(t.pagesShown, { shown: String(outcome.pagesShown), total: String(outcome.totalPages) })}`
              : ""}
          </p>
          <div className="st-tablewrap">
            <table className="st-table">
              <thead>
                <tr>
                  <th scope="col">{t.colDate}</th>
                  <th scope="col">{t.colDescription}</th>
                  <th scope="col">{t.colDebit}</th>
                  <th scope="col">{t.colCredit}</th>
                  <th scope="col">{t.colBalance}</th>
                </tr>
              </thead>
              <tbody>
                {outcome.rows.map((r, i) => (
                  <tr
                    key={i}
                    data-row={String(i)}
                    className={outcome.badRows.includes(i) ? "st-row-bad" : undefined}
                  >
                    <td>
                      <input
                        className="st-cell"
                        type="text"
                        value={r.date}
                        aria-label={`${t.colDate} ${i + 1}`}
                        onChange={(e) => updateRow(i, "date", e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        className="st-cell"
                        type="text"
                        value={r.description}
                        aria-label={`${t.colDescription} ${i + 1}`}
                        onChange={(e) => updateRow(i, "description", e.target.value)}
                      />
                    </td>
                    <td className="st-money">
                      <input
                        className="st-cell"
                        type="text"
                        inputMode="decimal"
                        value={r.debit === null ? "" : String(r.debit)}
                        aria-label={`${t.colDebit} ${i + 1}`}
                        onChange={(e) => updateRow(i, "debit", e.target.value)}
                      />
                    </td>
                    <td className="st-money">
                      <input
                        className="st-cell"
                        type="text"
                        inputMode="decimal"
                        value={r.credit === null ? "" : String(r.credit)}
                        aria-label={`${t.colCredit} ${i + 1}`}
                        onChange={(e) => updateRow(i, "credit", e.target.value)}
                      />
                    </td>
                    <td className="st-money">
                      <input
                        className="st-cell"
                        type="text"
                        inputMode="decimal"
                        value={r.balance === null ? "" : String(r.balance)}
                        aria-label={`${t.colBalance} ${i + 1}`}
                        onChange={(e) => updateRow(i, "balance", e.target.value)}
                      />
                    </td>
                  </tr>
                ))}
                {outcome.rows.length === 0 ? (
                  <tr>
                    <td colSpan={5}>{t.noRows}</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          {outcome.cardBasis && outcome.cardBasis !== "unsupported" ? (
            <label className="st-status">
              <input type="checkbox" checked={outcome.cardBasis === "owed"} onChange={event => {
                ++seq.current;
                const basis = event.currentTarget.checked ? "owed" : "confirm";
                setOutcome(prev => prev ? { ...prev, cardBasis: basis, ...checkCard(prev.rows, prev.opening, prev.closing, basis) } : prev);
              }} /> I checked my statement. {outcome.signedCard ? "Positive amounts are charges and negative amounts reduce the amount owed." : "Debits increase the amount owed and credits reduce it."}
            </label>
          ) : null}
          {outcome.unreadCount > 0 ? (
            <p className="st-unread">
              {formatMessage(t.unreadNote, { count: String(outcome.unreadCount) })}
            </p>
          ) : null}
          <div
            className={
              "st-check" +
              (outcome.agree === true ? " st-check-agree" : outcome.agree === false ? " st-check-gap" : "")
            }
          >
            {outcome.cardBasis === "unsupported" ? "Card check unavailable. Use a complete PDF with Date, Description, Debit and Credit or signed Amount, Previous balance and New balance. Exports are locked."
              : outcome.cardBasis === "confirm" ? "Check the column direction before exporting."
              : outcome.cardBasis === "owed" && outcome.agree ? "Card balance agrees. Previous balance plus debits minus credits equals new balance."
              : outcome.cardBasis === "owed" && outcome.badRows.length ? "Check the highlighted rows against the PDF. Each needs one movement and any printed balance must agree."
              : outcome.agree === true ? t.checkAgree : outcome.agree === false
              ? (outcome.diff ? formatMessage(t.checkGap, { diff: formatMoney(outcome.diff) }) : t.exceptionsTitle)
              : t.checkUnknown}
          </div>
          {outcome.opening !== null && outcome.closing !== null ? (
            <p className="st-figures">
              {formatMessage(t.openingClosing, {
                opening: formatMoney(outcome.opening),
                closing: formatMoney(outcome.closing),
              })}
            </p>
          ) : null}
          {blocked && showExceptions && exceptionRows.length > 0 ? (
            <div className="st-exceptions" role="alert">
              <p className="st-exceptions-title">{t.exceptionsTitle}</p>
              <p>{t.exceptionsNote}</p>
              <ul>
                {exceptionRows.map((x) => (
                  <li key={x.index}>
                    {formatMessage(t.exceptionRow, {
                      row: String(x.index + 1),
                      shown: x.balance === null ? t.exceptionNoBalance : formatMoney(x.balance),
                      expected: formatMoney(x.expected),
                    })}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {showPaidFormat ? (
            <div className="st-limit st-paid" role="status" data-shipsite-paywall data-shipsite-moment="export" data-shipsite-offer={ENTRY_OFFER.id}>
              <p className="st-limit-title">
                {formatMessage(t.paidFormatTitle, { format: showPaidFormat.toUpperCase() })}
              </p>
              <p>{t.paidFormatPlus}</p>
              <p>{t.paidFormatPack}</p>
              <a
                className="fx-btn fx-btn-primary st-plan-cta"
                  data-shipsite-cta
                  data-shipsite-moment="export"
                  data-shipsite-offer={ENTRY_OFFER.id}
                data-shipsite-checkout
                data-product="plus"
                href="/api/pay/checkout?plan=plus"
              >
                {t.paidFormatCta}
              </a>
              <p className="st-paid-alt">
                <a href="/pricing/">{t.seePlans}</a>
              </p>
            </div>
          ) : null}
          {/* Only after the entitlement is confirmed AND a paid format is
              chosen: a compact local-only form for the account details the
              QBO/OFX file needs. Never prefilled, never sent anywhere. */}
          {planLoading&&<p role="status">{t.formatsCheckLoading}</p>}
          {planFormatsError&&<div role="status" className="st-format-retry">{planFormatsError}<button type="button" onClick={retryPlanFormats}>{t.formatsRetry}</button></div>}
          {exportForm&&planFormats?.includes(exportForm.f)?(
            <form
              className="st-form st-export-fields"
              data-shipsite-export
                autoComplete="off"
                onChange={()=>{++seq.current;setExportFormError(null)}}
                onSubmit={(e) => {
                e.preventDefault();
                applyExportForm();
              }}
            >
              <p className="st-export-fields-title">{t.exportFormTitle}</p>
              <p className="st-export-fields-hint">{t.exportFormHint}</p>
              <div className="st-export-fields-grid">
                <div className="st-field">
                  <label className="st-field-label" htmlFor="st-export-bank">
                    {t.exportFieldBankId}
                  </label>
                  <input
                    id="st-export-bank"
                    ref={bankIdRef}
                    type="text"
                    value={bankId}
                    aria-invalid={exportFormTouched && bankId.trim() === "" ? true : undefined}
                    aria-describedby={exportFormTouched && bankId.trim() === "" ? "st-export-bank-err" : undefined}
                    placeholder={t.exportBankIdPlaceholder}
                    onChange={(e) => setBankId(e.target.value)}
                  />
                  {exportFormTouched && bankId.trim() === "" ? (
                    <p className="st-field-error" id="st-export-bank-err" role="alert">
                      {t.exportFieldBankIdError}
                    </p>
                  ) : null}
                </div>
                <div className="st-field">
                  <label className="st-field-label" htmlFor="st-export-acct">
                    {t.exportFieldAccount}
                  </label>
                  <input
                    id="st-export-acct"
                    ref={acctIdRef}
                    type="text"
                    value={acctNumber}
                    aria-invalid={exportFormTouched && acctNumber.trim() === "" ? true : undefined}
                    aria-describedby={exportFormTouched && acctNumber.trim() === "" ? "st-export-acct-err" : undefined}
                    onChange={(e) => setAcctNumber(e.target.value)}
                    autoComplete="off"
                  />
                  {exportFormTouched && acctNumber.trim() === "" ? (
                    <p className="st-field-error" id="st-export-acct-err" role="alert">
                      {t.exportFieldAccountError}
                    </p>
                  ) : null}
                </div>
                <div className="st-field">
                  <label className="st-field-label" htmlFor="st-export-type">
                    {t.exportFieldAccountType}
                  </label>
                  <select
                    id="st-export-type"
                    value={acctType}
                    onChange={(e) =>
                      setAcctType((e.target.value || "") as AccountType | "")
                    }
                  >
                    <option value="">{t.exportFieldAccountType}</option>
                    <option value="CHECKING">{t.exportAccountTypeChecking}</option>
                    <option value="SAVINGS">{t.exportAccountTypeSavings}</option>
                    <option value="MONEYMRKT">{t.exportAccountTypeMoneyMarket}</option>
                    <option value="CD">{t.exportAccountTypeCertificate}</option>
                    <option value="CREDITCARD">{t.exportAccountTypeCredit}</option>
                  </select>
                </div>
                <div className="st-field">
                  <label className="st-field-label" htmlFor="st-export-cur">
                    {t.exportFieldCurrency}
                  </label>
                  <input
                    id="st-export-cur"
                    type="text"
                    value={acctCurrency}
                    aria-invalid={exportFormTouched && acctCurrency.trim() === "" ? true : undefined}
                    aria-describedby={exportFormTouched && acctCurrency.trim() === "" ? "st-export-cur-err" : undefined}
                    placeholder="USD"
                    onChange={(e) => setAcctCurrency(e.target.value)}
                    autoComplete="off"
                  />
                  {exportFormTouched && acctCurrency.trim() === "" ? (
                    <p className="st-field-error" id="st-export-cur-err" role="alert">
                      {t.exportFieldCurrencyError}
                    </p>
                  ) : null}
                </div>
              </div>
              {exportFormError ? (
                <p className="st-field-error" role="alert">
                  {exportFormError}
                </p>
              ) : null}
              <div className="st-export-fields-actions">
                <button type="submit" className="st-download st-export-apply">
                  {t.exportFormApply}
                </button>
                <button type="button" className="st-choose" onClick={clearAccountFields}>
                  {t.exportFormCancel}
                </button>
              </div>
            </form>
          ) : null}
          <div className="st-exportbar">
          <div className="st-csv-options">
            <label>
              CSV delimiter{" "}
              <select
                aria-label="CSV delimiter"
                value={csvDelimiter}
                onChange={(e) => setCsvDelimiter(e.target.value as "comma" | "semicolon" | "tab")}
              >
                <option value="comma">Comma ( , )</option>
                <option value="semicolon">Semicolon ( ; )</option>
                <option value="tab">Tab</option>
              </select>
            </label>
            <label>
              Encoding{" "}
              <select
                aria-label="CSV encoding"
                value={csvBom ? "utf8-bom" : "utf8"}
                onChange={(e) => setCsvBom(e.target.value === "utf8-bom")}
              >
                <option value="utf8-bom">UTF-8 with BOM (Excel-safe)</option>
                <option value="utf8">UTF-8</option>
              </select>
            </label>
          </div>
          <div className="st-downloads">
            <button type="button" className="st-download" data-tool-excel onClick={downloadXlsx}>
              {t.downloadExcel}
            </button>
            <button type="button" className="st-download" data-tool-csv onClick={downloadCsv}>
              {t.downloadCsv}
            </button>
            <button type="button" className="st-download" data-tool-qbo onClick={downloadQbo}>
              {t.downloadQbo}
            </button>
            <button type="button" className="st-download" data-tool-ofx onClick={downloadOfx}>
              {t.downloadOfx}
            </button>
          </div>
          {exportError ? (
            <p className="st-error" role="alert">
              {exportError}
            </p>
          ) : null}
          </div>
        </div>
      ) : null}

      {exhausted && !showPaidFormat && (showLimit || phase === "done") ? (
        <OfferCard
          moment="limit"
          offer={ENTRY_OFFER}
          title={
            outcome
              ? formatMessage(t.paywallTitle, { total: String(outcome.totalPages) })
              : t.paywallTitleGeneric
          }
          bullets={[t.paywallBulletFree, t.paywallBulletPlusPages, t.paywallBulletPlusExport]}
          workaround={t.paywallWorkaround}
        />
      ) : null}
    </div>
  );
}
