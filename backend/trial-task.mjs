// Server-only trial_task settlement for this project's logical jobs.
//
// One row per logical job is written into the existing shipsite_events table
// at final task settlement, with a deterministic id so a replay of the same
// job (webhook retry, duplicated callback) is a no-op:
//   id = "evs_" + first 16 lowercase hex of SHA-256 of
//        the UTF-8 JSON array ["trial_task", projectId, stableJobId]
// Facts recorded come only from server evidence (the D1 entitlement and usage
// rows, the verified provider event). Unknowns stay null: access is taken from
// the entitlement actually reserved (packs included), outcome is "ok" only for
// usable delivery, cost_micros is the actual total USD millionths including
// retries, allowance is the free limit per 30 days, hit is 1 once per account
// reaching that limit, covered_from stays null unless continuous complete
// measurement under this policy is proven. Browsers can never write this row:
// worker.mjs keeps "trial_task" in WORKER_ONLY_EVENTS.

export async function trialTaskId(projectId, stableJobId) {
  const data = new TextEncoder().encode(JSON.stringify(["trial_task", projectId, stableJobId]));
  const digest = await crypto.subtle.digest("SHA-256", data);
  const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return "evs_" + hex.slice(0, 16);
}

// Never throws: settlement must not break the visitor path it measures.
export async function recordTrialTask(db, projectId, job) {
  try {
    if (!db || !projectId || !job?.stableJobId) return;
    const props = {
      access: job.access ?? null,
      outcome: job.outcome ?? null,
      cost_micros: job.costMicros ?? null,
      allowance: job.allowance ?? null,
      hit: job.hit ? 1 : 0,
      covered_from: job.coveredFrom ?? null,
      ...(job.scope ? { scope: job.scope } : {}),
    };
    const id = await trialTaskId(projectId, job.stableJobId);
    await db
      .prepare(
        "INSERT OR IGNORE INTO shipsite_events (id, name, probe, props, path, created_at) VALUES (?, 'trial_task', 1, ?, 'server', ?)",
      )
      .bind(id, JSON.stringify(props), new Date().toISOString())
      .run();
  } catch {
    // Settlement is measurement, never a visitor-facing failure.
  }
}

export function attemptJobId(scope, attemptId) {
  const aid = typeof attemptId === "string" ? attemptId.trim().slice(0, 80) : "";
  if (!/^[A-Za-z0-9_.:-]+$/.test(aid)) return null; // never trust a malformed browser token as a grouping key
  return `usage:${scope}:${aid}`;
}
