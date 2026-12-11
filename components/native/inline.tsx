// Renders the small markdown the approved copy uses inside a body string:
// [text](/href/) links and **bold** emphasis. Everything else passes through
// as plain text, so the frozen copy is shown word for word.
import type { ReactNode } from "react";

const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;
const BOLD = /\*\*([^*]+)\*\*/g;

function withLinks(text: string, push: (node: ReactNode) => void) {
  let last = 0;
  for (const match of text.matchAll(LINK)) {
    const start = match.index ?? 0;
    if (start > last) push(text.slice(last, start));
    push(<a href={match[2]}>{match[1]}</a>);
    last = start + match[0].length;
  }
  if (last < text.length) push(text.slice(last));
}

export function Inline({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const match of text.matchAll(BOLD)) {
    const start = match.index ?? 0;
    if (start > last) withLinks(text.slice(last, start), (node) => out.push(node));
    const inner: ReactNode[] = [];
    withLinks(match[1], (node) => inner.push(node));
    out.push(<strong key={`b${key++}`}>{inner}</strong>);
    last = start + match[0].length;
  }
  if (last < text.length) withLinks(text.slice(last), (node) => out.push(node));
  return <>{out}</>;
}
