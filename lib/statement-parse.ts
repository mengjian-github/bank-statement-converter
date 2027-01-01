// Parsing a bank or card statement's text layer into rows, and the balance
// check that runs on every result. Runs entirely in the browser: the PDF's
// words come from PDF.js, and nothing here sends a byte anywhere.

export type PdfWord = {
  str: string;
  /** The PDF.js transform: [a, b, c, d, e, f]; x = e, y = f. */
  x: number;
  y: number;
};

export type Line = { y: number; text: string; words: PdfWord[] };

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
        const needsSpace =
          text.length > 0 &&
          !/\s$/.test(text) &&
          (prevEnd === null || w.x - prevEnd > 4);
        text += (needsSpace ? " " : "") + w.str;
        prevEnd = w.x + w.str.length * 4.4;
      }
      return { y: l.y, text: text.replace(/\s+/g, " ").trim(), words: ws };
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
  /** true when opening − debits + credits equals closing to the cent. */
  agree: boolean | null;
  /** closing − (opening − debits + credits), when both balances are known. */
  diff: number | null;
  /** Indexes of rows that break the reconciliation — the editable exceptions. */
  badRows: number[];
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
/** A whole word that is one money figure. */
const WORD_MONEY_RE = /^\(?\$?\s?-?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}\)?$/;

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

/** The x centres of a statement's Debit / Credit / Balance column headers. */
type Cols = { debit: number; credit: number; balance: number | null };

function headerColumns(line: Line): Cols | null {
  const d = line.words.find((w) => /^debits?$/i.test(w.str.trim()));
  const c = line.words.find((w) => /^credits?$/i.test(w.str.trim()));
  if (!d || !c) return null;
  const b = line.words.find((w) => /^(balance)$/i.test(w.str.trim()));
  return { debit: d.x, credit: c.x, balance: b ? b.x : null };
}

function nearestCol(x: number, cols: Cols): "debit" | "credit" | "balance" | null {
  const entries: ["debit" | "credit" | "balance", number][] = [
    ["debit", cols.debit],
    ["credit", cols.credit],
  ];
  if (cols.balance !== null) entries.push(["balance", cols.balance]);
  entries.sort((a, b) => Math.abs(a[1] - x) - Math.abs(b[1] - x));
  return entries[0][0];
}

/** The rows whose printed balance (or, failing that, movement) breaks the
 * check — the exact rows the visitor can edit to fix the result. */
export function findBadRows(rows: Row[], opening: number | null, agree: boolean | null): number[] {
  const bad: number[] = [];
  let prev = opening;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.balance !== null) {
      if (prev !== null) {
        const expected = round2(prev + (r.credit ?? 0) - (r.debit ?? 0));
        if (round2(r.balance - expected) !== 0) bad.push(i);
      }
      prev = r.balance;
    }
  }
  if (agree === false && bad.length === 0) {
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].debit !== null || rows[i].credit !== null) bad.push(i);
    }
  }
  return bad;
}

/** Turn a page's lines (several pages of lines, in order) into rows and the check. */
export function parseStatement(lines: Line[], printedOnly = false): ParseResult {
  const rows: Row[] = [];
  const unread: string[] = [];
  let opening: number | null = null;
  let closing: number | null = null;

  // Column layout: when the statement prints separate Debit and Credit
  // columns, the column a figure sits in decides its sign — never the sign
  // printed on the number (a debit of $25.00 is positive in the Debit column).
  const amountHeader = printedOnly && lines.find(l => /^date description amount(?: balance)?$/i.test(l.text));
  const hasBalance = amountHeader && /\bbalance$/i.test(amountHeader.text);
  let cols: Cols | null = null;
  for (const line of lines) {
    const h = headerColumns(line);
    if (h) {
      cols = h;
      break;
    }
  }

  for (const line of lines) {
    const { text } = line;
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

    // Column-aware rows: each money word goes to its nearest column, and the
    // column decides debit or credit. Magnitudes are always taken positive.
    if (cols && dateMatch && line.words.some((w) => WORD_MONEY_RE.test(w.str.trim()))) {
      const buckets: { debit: number | null; credit: number | null; balance: number | null } = {
        debit: null,
        credit: null,
        balance: null,
      };
      for (const w of line.words) {
        const s = w.str.trim();
        if (!WORD_MONEY_RE.test(s)) continue;
        const col = nearestCol(w.x, cols);
        if (!col) continue;
        const v = moneyValue(s);
        if (col === "balance") {
          if (buckets.balance === null) buckets.balance = Math.abs(v);
        } else if (buckets[col] === null && Math.abs(v) > 0.0001) {
          buckets[col] = Math.abs(v);
        }
      }
      if (buckets.debit === null && buckets.credit === null && buckets.balance === null) {
        unread.push(text);
        continue;
      }
      const rest = text.slice(dateMatch[0].length).trim();
      const firstMoney = rest.search(MONEY_RE);
      const description = (firstMoney >= 0 ? rest.slice(0, firstMoney) : rest)
        .replace(/\s{2,}/g, " ")
        .trim();
      rows.push({
        date: dateMatch[0],
        description,
        debit: buckets.debit,
        credit: buckets.credit,
        balance: buckets.balance,
        ok: true,
      });
      continue;
    }

    if (printedOnly && !cols && dateMatch) {
      // Only the card route calls this path. The owner confirms the sign convention in the preview.
      const figures = [...text.slice(dateMatch[0].length).matchAll(MONEY_RE)];
      if (amountHeader && figures.length === (hasBalance ? 2 : 1)) {
        const amount = moneyValue(figures[0][0]);
        rows.push({
          date: dateMatch[0],
          description: text.slice(dateMatch[0].length, dateMatch[0].length + (figures[0].index ?? 0)).trim(),
          debit: amount > 0 ? amount : null,
          credit: amount < 0 ? -amount : null,
          balance: hasBalance ? moneyValue(figures[1][0]) : null,
          ok: true,
        });
        continue;
      }
    }
    if (cols || printedOnly) {
      // A money-bearing line this layout cannot place (no date, wrapped text).
      unread.push(text);
      continue;
    }

    // No Debit/Credit header on the statement: infer the movement from the
    // figure's own sign or the running balance, as before.
    const start = dateMatch ? dateMatch[0].length : 0;
    const rest = text.slice(start).trim();
    const matches = [...rest.matchAll(MONEY_RE)];

    // Description: the text between the date and the first money figure.
    let description = "";
    if (matches.length) {
      description = rest.slice(0, Math.max(0, rest.indexOf(matches[0][0]))).trim();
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
      const goingUp = prevBalance !== null ? balance > prevBalance + 0.004 : m < 0 ? false : true;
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

  // The card page requires actual columns and both printed totals before review.
  if (printedOnly) return { rows, unread, opening, closing, agree: null, diff: null, badRows: [] };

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

  return { rows, unread, opening, closing, ...reconcileBalances(rows, opening, closing) };
}

/** Keep initial parsing and edits on the same cent-level check. */
export function reconcileBalances(rows: Row[], opening: number | null, closing: number | null) {
  let agree: boolean | null = null;
  let diff: number | null = null;
  if (opening !== null && closing !== null) {
    const movements = rows.reduce((sum, r) => sum + (r.credit ?? 0) - (r.debit ?? 0), 0);
    diff = round2(closing - (opening + movements));
    agree = diff === 0;
  } else {
    // Reconcile row by row: each printed balance must follow the one above.
    let ok = true;
    let prev: number | null = null;
    for (const r of rows) {
      if (r.balance === null) continue;
      if (prev !== null) {
        const delta = round2(r.balance - prev);
        const move = round2((r.credit ?? 0) - (r.debit ?? 0));
        if (delta !== move) ok = false;
      }
      prev = r.balance;
    }
    agree = rows.length > 1 ? ok : null;
  }

  const badRows = findBadRows(rows, opening, agree);
  return { agree: badRows.length ? false : agree, diff, badRows };
}

export function formatMoney(n: number): string {
  const abs = Math.abs(n).toFixed(2);
  return n < 0 ? `-${abs}` : abs;
}

export type StatementParse = ParseResult;
