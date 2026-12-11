// Parsing a bank or card statement's text layer into rows, and the balance
// check that runs on every result. Runs entirely in the browser: the PDF's
// words come from PDF.js, and nothing here sends a byte anywhere.

export type PdfWord = {
  str: string;
  /** The PDF.js transform: [a, b, c, d, e, f]; x = e, y = f. */
  x: number;
  y: number;
};

export type Line = { y: number; text: string };

/** Group the words of one page into visual lines, top of the page first. */
export function groupLines(words: PdfWord[]): Line[] {
  const sorted = [...words].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; words: PdfWord[] }[] = [];
  const TOLERANCE = 2.5;
  for (const w of sorted) {
    const line = lines.find((l) => Math.abs(l.y - w.y) <= TOLERANCE);
    if (line) line.words.push(w);
    else lines.push({ y: w.y, words: [w] });
  }
  return lines
    .map((l) => {
      const ws = l.words.sort((a, b) => a.x - b.x);
      let text = "";
      let prevEnd: number | null = null;
      for (const w of ws) {
        const prev = text ? ws[ws.indexOf(w) - 1] : null;
        void prev;
        const needsSpace =
          text.length > 0 &&
          !/\s$/.test(text) &&
          (prevEnd === null || w.x - prevEnd > 4);
        text += (needsSpace ? " " : "") + w.str;
        prevEnd = w.x + w.str.length * 4.4;
      }
      return { y: l.y, text: text.replace(/\s+/g, " ").trim() };
    })
    .filter((l) => l.text.length > 0);
}

export type Row = {
  date: string;
  description: string;
  debit: number | null;
  credit: number | null;
  balance: number | null;
  /** false when the line had figures this parser could not place. */
  ok: boolean;
};

export type ParseResult = {
  rows: Row[];
  /** Lines that clearly hold money but could not be read as a row. */
  unread: string[];
  opening: number | null;
  closing: number | null;
  /** true when opening − debits + credits equals closing (±0.05). */
  agree: boolean | null;
  /** closing − (opening − debits + credits), when both balances are known. */
  diff: number | null;
};

const DATE_RE =
  /^\d{1,2}[\/\-.]\d{1,2}([\/\-.]\d{2,4})?$|^\d{4}[\/\-.]\d{1,2}[\/\-.]\d{1,2}$|^Jan?[a-z]*\s+\d{1,2}(,\s*\d{2,4})?$|^\d{1,2}\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?,?\s+\d{2,4}$/i;
const DATE_PREFIX_RE = new RegExp(
  "^\\d{1,2}[\\/\\-.]\\d{1,2}(?:[\\/\\-.]\\d{2,4})?" +
    "|^\\d{4}[\\/\\-.]\\d{1,2}[\\/\\-.]\\d{1,2}" +
    "|^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?\\s+\\d{1,2}(?:,\\s*\\d{2,4})?" +
    "|^\\d{1,2}\\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?,?\\s+\\d{2,4}",
  "i",
);
const MONEY_RE = /\(?\$?\s?-?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}\)?/g;

function moneyValue(raw: string): number {
  const negative = raw.includes("(") || raw.includes("-");
  const num = Number(raw.replace(/[()$,\s-]/g, ""));
  return negative ? -num : num;
}

const OPENING_LABEL = /(opening|beginning|brought forward|previous balance|balance from)/i;
const CLOSING_LABEL = /(closing|ending|final balance|new balance)/i;
const ROW_SKIP =
  /(page \d+ of|statement period|account number|account holder|customer service|member fdic|www\.|copyright|address:|phone:|date description|description.*balance)/i;

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Turn a page's lines (several pages of lines, in order) into rows and the check. */
export function parseStatement(lines: Line[]): ParseResult {
  const rows: Row[] = [];
  const unread: string[] = [];
  let opening: number | null = null;
  let closing: number | null = null;

  for (const { text } of lines) {
    const labelMoney = [...text.matchAll(MONEY_RE)];
    const labelValue = labelMoney.length
      ? moneyValue(labelMoney[labelMoney.length - 1][0])
      : null;

    if (OPENING_LABEL.test(text) && labelValue !== null && !/\d{1,2}[\/\-.]\d{1,2}/.test(text.slice(0, 12))) {
      if (opening === null) opening = labelValue;
      continue;
    }
    if (CLOSING_LABEL.test(text) && labelValue !== null && !DATE_RE.test(text.trim().split(/\s+/)[0] ?? "")) {
      if (closing === null) closing = labelValue;
      continue;
    }
    if (ROW_SKIP.test(text) || !labelMoney.length) continue;

    const dateMatch = text.match(DATE_PREFIX_RE);
    const start = dateMatch ? dateMatch[0].length : 0;
    const rest = text.slice(start).trim();
    const matches = [...rest.matchAll(MONEY_RE)];

    // Description: the text between the date and the first money figure.
    let description = "";
    if (matches.length) {
      const firstMoneyStart = rest.length - rest.replace(MONEY_RE, (m, off, s) => {
        void s;
        void off;
        return m;
      }).length;
      description = rest.slice(0, Math.max(0, rest.indexOf(matches[0][0]))).trim();
      void firstMoneyStart;
    } else {
      description = rest;
    }
    description = description.replace(/\s{2,}/g, " ").trim();

    const amounts = matches.map((m) => moneyValue(m[0]));

    if (amounts.length === 1) {
      // One figure on the line: the running balance after a movement row.
      const value = amounts[0];
      const prev = rows[rows.length - 1];
      if (prev && prev.balance !== null) {
        const delta = round2(value - prev.balance);
        if (delta > 0.004) prev.credit = delta;
        else if (delta < -0.004) prev.debit = -delta;
        prev.balance = value;
      } else {
        unread.push(text);
      }
      continue;
    }

    const balance = amounts[amounts.length - 1];
    const movements = amounts.slice(0, -1);
    let debit: number | null = null;
    let credit: number | null = null;
    const prevBalance = rows.length ? rows[rows.length - 1].balance : null;

    if (movements.length === 1) {
      const m = movements[0];
      const goingUp = prevBalance !== null ? balance > prevBalance + 0.004 : m >= 0;
      if (m < 0 || !goingUp) debit = Math.abs(m);
      else credit = Math.abs(m);
    } else {
      const nonZero = movements.filter((m) => Math.abs(m) > 0.004);
      if (nonZero.length === 1) {
        const m = nonZero[0];
        if (m < 0) debit = Math.abs(m);
        else credit = Math.abs(m);
      } else {
        debit = Math.abs(movements[0]);
        credit = Math.abs(movements[1]);
      }
    }
    rows.push({
      date: dateMatch ? dateMatch[0] : "",
      description,
      debit,
      credit,
      balance,
      ok: true,
    });
  }

  // Rows whose movement was only implied: recover it from the balance series.
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.debit === null && row.credit === null && row.balance !== null) {
      const prev = i > 0 ? rows[i - 1].balance : opening;
      if (prev !== null) {
        const delta = round2(row.balance - prev);
        if (delta > 0.004) row.credit = delta;
        else if (delta < -0.004) row.debit = -delta;
      }
    }
  }

  if (opening === null && rows.length) {
    const first = rows[0];
    if (first.balance !== null) {
      const move = (first.debit ?? 0) - (first.credit ?? 0);
      opening = round2(first.balance + move);
    }
  }
  if (closing === null && rows.length) {
    closing = rows[rows.length - 1].balance;
  }

  let agree: boolean | null = null;
  let diff: number | null = null;
  if (opening !== null && closing !== null) {
    const movements = rows.reduce((sum, r) => sum + (r.credit ?? 0) - (r.debit ?? 0), 0);
    diff = round2(closing - (opening + movements));
    agree = Math.abs(diff) <= 0.05;
  } else {
    // Reconcile row by row: each printed balance must follow the one above.
    let ok = true;
    let prev: number | null = null;
    for (const r of rows) {
      if (r.balance === null) continue;
      if (prev !== null) {
        const delta = round2(r.balance - prev);
        const move = round2((r.credit ?? 0) - (r.debit ?? 0));
        if (Math.abs(delta - move) > 0.05) ok = false;
      }
      prev = r.balance;
    }
    agree = rows.length > 1 ? ok : null;
  }

  return { rows, unread, opening, closing, agree, diff };
}

export function formatMoney(n: number): string {
  const abs = Math.abs(n).toFixed(2);
  return n < 0 ? `-${abs}` : abs;
}

export type StatementParse = ParseResult;
