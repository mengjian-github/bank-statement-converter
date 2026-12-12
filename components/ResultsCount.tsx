"use client";
// The trust line's real number: this week's conversions, counted by the
// site's own event log (/api/stats/week, worker.mjs). It renders only once
// the count is known, and only when it is above zero — a "0 statements"
// line is not social proof, and an invented number is worse than none.
import { useEffect, useState } from "react";

export default function ResultsCount() {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/stats/week")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: unknown) => {
        const n = (d as { results_7d?: unknown } | null)?.results_7d;
        if (alive && typeof n === "number") setCount(n);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  if (count === null || count === 0) return null;
  return (
    <span data-shipsite-week-results>
      {count === 1 ? "1 statement" : `${count} statements`} converted here in the last 7 days.
    </span>
  );
}
