// Renders the small markdown the approved copy uses inside a body string:
// [text](/href/) links, `code` and **bold** emphasis. Everything else passes through
// as plain text, so the frozen copy is shown word for word.
import type { ReactNode } from "react";

const LINK_OR_CODE = /\[([^\]]+)\]\(([^)\s]+)\)|`([^`\r\n]+)`/g;
const BOLD = /\*\*([^*]+)\*\*/g;

function appendInline(text: string, out: ReactNode[]) {
  let last = 0;
  for (const match of text.matchAll(LINK_OR_CODE)) {
    const start = match.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    if (match[3] !== undefined) {
      out.push(<code key={out.length} className="st-code">{match[3]}</code>);
    } else {
      out.push(<a key={out.length} href={match[2]}>{match[1]}</a>);
    }
    last = start + match[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
}

export function Inline({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let key = 0;
  // A blank line in the copy starts a new scannable line of the same block.
  const paragraphs = text.split("\n\n");
  for (const paragraph of paragraphs) {
    if (key > 0) out.push(<br key={`br${key++}`} />);
    renderLine(paragraph, out, key);
    key += 1;
  }
  return <>{out}</>;
}

function renderLine(text: string, out: ReactNode[], key: number) {
  let last = 0;
  for (const match of text.matchAll(BOLD)) {
    const start = match.index ?? 0;
    if (start > last) appendInline(text.slice(last, start), out);
    const inner: ReactNode[] = [];
    appendInline(match[1], inner);
    out.push(<strong key={`b${key}-${out.length}`}>{inner}</strong>);
    last = start + match[0].length;
  }
  if (last < text.length) appendInline(text.slice(last), out);
}
