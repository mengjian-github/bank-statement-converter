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
  findBadRows,
  formatMoney,
  round2,
  type Line,
  type Row,
} from "@/lib/statement-parse";

const FREE_PAGES = 3;
const MAX_BYTES = 8 * 1024 * 1024;

type Phase = "idle" | "working" | "done" | "error";

type Outcome = {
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

function statementDay(input: string, order: "mdy" | "dmy" | null = null) {
  const d = input.trim().replace(/\s+/g, " ");
  const iso = d.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/);
  const local = d.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  const named = d.match(/^([a-z]+)\.? (\d{1,2}),? (\d{4})$/i) ?? d.match(/^(\d{1,2}) ([a-z]+)\.?,? (\d{4})$/i);
  let y = 0, m = 0, day = 0;
  if (iso) {
    [y, m, day] = iso.slice(1).map(Number);
  } else if (local) {
    const a = Number(local[1]), b = Number(local[2]);
    if (a !== b && !order && a <= 12 && b <= 12) return "";
    const monthFirst = order ? order === "mdy" : a <= 12;
    y = Number(local[3]);
    m = monthFirst ? a : b;
    day = monthFirst ? b : a;
  } else if (named) {
    const names = ["january","february","march","april","may","june","july","august","september","october","november","december"];
    const name = (/^\d/.test(d) ? named[2] : named[1]).toLowerCase();
    m = names.findIndex(x => name === x || name === x.slice(0,3) || x === "september" && name === "sept") + 1;
    day = Number(/^\d/.test(d) ? named[1] : named[2]);
    y = Number(named[3]);
  }
  if (y < 1000 || m < 1 || m > 12 || day < 1 || day > new Date(Date.UTC(y, m, 0)).getUTCDate()) return "";
  return String(y) + String(m).padStart(2,"0") + String(day).padStart(2,"0");
}
function statementDates(rows: {date:string}[]) {
  let order: "mdy" | "dmy" | null = null;
  for (const {date} of rows) {
    const pair = date.trim().match(/^(\d{1,2})[./-](\d{1,2})[./-]\d{4}$/);
    if (!pair) continue;
    const hint = Number(pair[1]) > 12 ? "dmy" : Number(pair[2]) > 12 ? "mdy" : null;
    if (hint && order && hint !== order) return [];
    if (hint) order = hint;
  }
  const days = rows.map(r => statementDay(r.date,order));
  return days.every(Boolean) ? days : [];
}

export default function StatementConverter({ t }: { t: UiStrings }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [csvDelimiter, setCsvDelimiter] = useState<"comma" | "semicolon" | "tab">("comma");
  const [csvBom, setCsvBom] = useState(true);
  const [showLimit, setShowLimit] = useState(false);
  const [showExceptions, setShowExceptions] = useState(false);
  const [showPaidFormat, setShowPaidFormat] = useState<"qbo" | "ofx" | null>(null);
  // Formats the visitor's plan allows, from the contract read (null while it
  // loads, and on the offline fallback the free tier's own formats).
  const [planFormats, setPlanFormats] = useState<string[] | null>(null);
  const [showRetry, setShowRetry] = useState(false);
  const [formatError, setFormatError] = useState("");
  const planRequest = useRef(0);
  const checkFormats = useCallback(async () => {
    const id = ++planRequest.current;
    setPlanFormats(null);
    setShowRetry(false);
    setShowPaidFormat(null);
    try {
      const response = await fetch("/api/pay/plan", { headers: { Accept: "application/json" }, cache: "no-store" });
      if (!response.ok) return;
      const plan = await response.json() as { current?: { formats?: unknown } };
      const list = plan?.current?.formats;
      if (planRequest.current === id && Array.isArray(list) && list.every(v => typeof v === "string")) {
        setPlanFormats(list);
        setShowRetry(false);
      }
    } catch { /* Only the confirmed formats can be used. */ }
  }, []);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/usage", { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { pages_remaining?: number } | null) => {
        if (alive && j && typeof j.pages_remaining === "number") setRemaining(j.pages_remaining);
      })
      .catch(() => {});
    void checkFormats();
    return () => {
      alive = false;
      planRequest.current += 1;
    };
  }, [checkFormats]);

  const convert = useCallback(
    async (file: File) => {
      setFileName(file.name);
      setFormatError("");
      setShowPaidFormat(null);
      setShowRetry(false);
      setShowLimit(false);
      setError(null);
      setPhase("working");
      track("task_start");
      setProgress({ done: 0, total: 0 });
      try {
        if (file.size > MAX_BYTES) throw new Error("too_large");
        if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") throw new Error("unsupported_format");
        const buf = await file.arrayBuffer();
        const pdfjs = await import("pdfjs-dist/build/pdf.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const doc = await pdfjs.getDocument({ data: buf }).promise;
        const totalPages = doc.numPages;
        const allowed = Math.min(totalPages, remaining === null ? FREE_PAGES : Math.max(0, remaining));
        const lines: Line[] = [];
        let unreadCount = 0;
        for (let i = 1; i <= allowed; i++) {
          setProgress({ done: i, total: allowed });
          const page = await doc.getPage(i);
          const content = await page.getTextContent();
          const words = content.items.map((item) => ({
            str: "str" in item ? item.str : "",
            x: item.transform[4],
            y: item.transform[5],
          }));
          const pageLines = groupLines(words);
          const parsed = parseStatement(pageLines);
          unreadCount += parsed.unread.length;
          lines.push(...pageLines);
        }
        const result = parseStatement(lines);
        setOutcome({
          name: file.name,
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
        track("task_complete");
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
        requestAnimationFrame(() => resultRef.current?.scrollIntoView({ block: "nearest" }));
      } catch (e) {
        setError(
          e instanceof Error && e.message === "too_large"
            ? t.errorTooLarge
            : e instanceof Error && e.message === "unsupported_format"
              ? t.errorFormat
              : t.errorUnreadable,
        );
        setPhase("error");
        track("task_error");
      }
    },
    [remaining, t],
  );

  // A cell edited in the preview updates the row and re-runs the balance check,
  // so the visitor can fix a misread figure before the workbook leaves the page.
  const updateRow = useCallback(
    (index: number, field: "date" | "description" | "debit" | "credit" | "balance", raw: string) => {
      setOutcome((prev) => {
        if (!prev) return prev;
        const rows = prev.rows.map((r, i) => {
          if (i !== index) return r;
          if (field === "date" || field === "description") return { ...r, [field]: raw };
          const n = Number(raw.replace(/[,$\s]/g, ""));
          return { ...r, [field]: raw.trim() === "" || !Number.isFinite(n) ? null : n };
        });
        let agree = prev.agree;
        let diff = prev.diff;
        if (prev.opening !== null && prev.closing !== null) {
          const movements = rows.reduce((sum, r) => sum + (r.credit ?? 0) - (r.debit ?? 0), 0);
          diff = round2(prev.closing - (prev.opening + movements));
          agree = Math.abs(diff) <= 0.05;
        }
        const badRows = findBadRows(rows, prev.opening, agree);
        return { ...prev, rows, agree, diff, badRows };
      });
    },
    [],
  );

  const saveBlob = (blob: Blob, suffix: string) => {
    track("export", { format: suffix.replace(/^\./, "").toLowerCase() });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = (fileName ?? "statement").replace(/\.pdf$/i, "") + suffix;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  // No export until the result reconciles: a wrong file is worse than none.
  const blocked =
    outcome !== null && (outcome.agree === false || outcome.badRows.length > 0);
  const gateExport = () => {
    setShowExceptions(true);
    setShowPaidFormat(null);
  };
  // The plan boundary sits in the download itself: a paid format never leaves
  // the free tier, and the visitor is shown the one fitting paid offer.
  const gatePaidFormat = useCallback((f: "qbo" | "ofx") => {
    setFormatError("");
    if (!planFormats) {
      setShowRetry(true);
      return true;
    }
    if (!planFormats.includes(f)) {
      setShowPaidFormat(f);
      return true;
    }
    return false;
  }, [planFormats]);

  const downloadXlsx = useCallback(async () => {
    if (!outcome) return;
    if (blocked) {
      gateExport();
      return;
    }
    const XLSX = await import("xlsx");
    const aoa: (string | number | null)[][] = [
      [t.colDate, t.colDescription, t.colDebit, t.colCredit, t.colBalance],
      ...outcome.rows.map((r) => [r.date, r.description, r.debit, r.credit, r.balance]),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Statement");
    const out = XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
    saveBlob(new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), ".xlsx");
  }, [outcome, t, blocked]);

  const buildOfx = useCallback(
    (qbo: boolean) => {
      if (!outcome) return "";
      const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const dates = statementDates(outcome.rows);
      if (!dates.length) return "";
      const ordered = [...dates].sort();
      const header = qbo
        ? "OFXHEADER:100\r\nDATA:OFXSGML\r\nVERSION:102\r\nSECURITY:NONE\r\nENCODING:UTF-8\r\nCHARSET:1252\r\nCOMPRESSION:NONE\r\nOLDFILEUID:NONE\r\nNEWFILEUID:NONE\r\n\r\n"
        : "OFXHEADER:100\r\nDATA:OFXSGML\r\nVERSION:102\r\nSECURITY:NONE\r\nENCODING:UTF-8\r\nCOMPRESSION:NONE\r\nOLDFILEUID:NONE\r\nNEWFILEUID:NONE\r\n\r\n";
      const rows = outcome.rows
        .map((r, i) => {
          const amount = (r.credit ?? 0) - (r.debit ?? 0);
          const type = amount < 0 ? "DEBIT" : "CREDIT";
          return [
            "<STMTTRN>",
            `<TRNTYPE>${type}`,
            `<DTPOSTED>${dates[i]}`,
            `<TRNAMT>${amount.toFixed(2)}`,
            `<FITID>${i + 1}`,
            `<NAME>${esc(r.description)}`,
            "</STMTTRN>",
          ].join("\r\n");
        })
        .join("\r\n");
      const acct = "12345678";
      const bankId = qbo ? "123456789" : "FIRSTNATIONAL";
      return (
        header +
        [
          "<OFX>",
          "<BANKMSGSRSV1><STMTTRNRS><TRNUID>1",
          "<STATUS><CODE>0<SEVERITY>INFO</STATUS>",
          "<STMTRS><CURDEF>USD",
          `<BANKACCTFROM><BANKID>${bankId}<ACCTID>${acct}<ACCTTYPE>CHECKING</BANKACCTFROM>`,
          "<BANKTRANLIST>",
          `<DTSTART>${ordered[0]}`,
          `<DTEND>${ordered[ordered.length - 1]}`,
          rows,
          "</BANKTRANLIST>",
          outcome.closing !== null ? `<BALAMT>${outcome.closing.toFixed(2)}` : "",
          "</STMTRS></STMTTRNRS></BANKMSGSRSV1>",
          "</OFX>",
        ].join("\r\n") +
        "\r\n"
      );
    },
    [outcome],
  );

  const downloadQbo = useCallback(() => {
    if (!outcome) return;
    if (blocked) {
      gateExport();
      return;
    }
    if (gatePaidFormat("qbo")) return;
    if (!outcome.rows.length || !statementDates(outcome.rows).length) {
      setFormatError("Check the dates in the table. Use YYYY-MM-DD for any missing or unclear dates.");
      return;
    }
    saveBlob(new Blob([buildOfx(true)], { type: "application/vnd.intu.QBO" }), ".qbo");
  }, [outcome, buildOfx, blocked, gatePaidFormat]);

  const downloadOfx = useCallback(() => {
    if (!outcome) return;
    if (blocked) {
      gateExport();
      return;
    }
    if (gatePaidFormat("ofx")) return;
    if (!outcome.rows.length || !statementDates(outcome.rows).length) {
      setFormatError("Check the dates in the table. Use YYYY-MM-DD for any missing or unclear dates.");
      return;
    }
    saveBlob(new Blob([buildOfx(false)], { type: "application/x-ofx" }), ".ofx");
  }, [outcome, buildOfx, blocked, gatePaidFormat]);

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

  const loadSample = useCallback(async () => {
    try {
      const res = await fetch("/sample-statement.pdf");
      const blob = await res.blob();
      await convert(new File([blob], "sample-statement.pdf", { type: "application/pdf" }));
    } catch {
      setError(t.errorUnreadable);
      setPhase("error");
    }
  }, [convert, t]);

  const exhausted = remaining !== null && remaining <= 0;
  const ready = phase !== "working";
  const limitHit = outcome !== null && outcome.totalPages > outcome.pagesShown;
  // The rows whose printed balance breaks opening + credits − debits = closing.
  const exceptionRows: { index: number; expected: number; balance: number | null }[] = [];
  if (blocked && outcome !== null) {
    let prev = outcome.opening ?? 0;
    outcome.rows.forEach((r, i) => {
      const expected = round2(prev + (r.credit ?? 0) - (r.debit ?? 0));
      if (r.balance !== null && Math.abs(r.balance - expected) > 0.05) {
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
        <p id="statement-page-note" style={{ margin: 0, textAlign: "center", fontSize: "0.9375rem", lineHeight: 1.45 }}>
          Each page read counts toward your allowance, including the sample and pages with no transactions.
        </p>
        <button type="button" className="st-sample" aria-describedby="statement-page-note" onClick={loadSample}>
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
      </div>

      {outcome ? (
        <div className="st-result" ref={resultRef} data-tool-output>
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
            {outcome.agree === true ? t.checkAgree : outcome.agree === false
              ? formatMessage(t.checkGap, { diff: formatMoney(outcome.diff ?? 0) })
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
          {showRetry ? (
            <div role="status" className="st-format-retry">
              <p>Check your plan to use this format. Excel and CSV still work offline.</p>
              <button className="st-download" type="button" onClick={() => void checkFormats()}>Try again</button>
            </div>
          ) : null}
          {formatError ? <p role="alert">{formatError}</p> : null}
          {showPaidFormat ? (
            <div className="st-limit st-paid" role="status">
              <p className="st-limit-title">
                {formatMessage(t.paidFormatTitle, { format: showPaidFormat.toUpperCase() })}
              </p>
              <p>{t.paidFormatPlus}</p>
              <p>{t.paidFormatPack}</p>
              <a
                className="fx-btn fx-btn-primary st-plan-cta"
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
          <div className="st-exportbar">
          <div className="st-csv-options" style={{minWidth:0, maxWidth:"100%"}}>
            <label style={{minWidth:0, maxWidth:"100%"}}>
              CSV delimiter{" "}
              <select
                aria-label="CSV delimiter"
                style={{maxWidth:"100%",minWidth:0,boxSizing:"border-box"}}
                value={csvDelimiter}
                onChange={(e) => setCsvDelimiter(e.target.value as "comma" | "semicolon" | "tab")}
              >
                <option value="comma">Comma ( , )</option>
                <option value="semicolon">Semicolon ( ; )</option>
                <option value="tab">Tab</option>
              </select>
            </label>
            <label style={{minWidth:0, maxWidth:"100%"}}>
              Encoding{" "}
              <select
                aria-label="CSV encoding"
                style={{width:"100%",maxWidth:"100%",minWidth:0,boxSizing:"border-box"}}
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
          </div>
        </div>
      ) : null}

      {exhausted && (showLimit || phase === "done") ? (
        <OfferCard
          moment="result"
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
