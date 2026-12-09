#!/usr/bin/env node
// CI status for a commit, through GitHub's public REST API (the repo is public: no login, 60 requests/hour per IP).
//   node ci-status.js <sha>          one check; exit 0 green, 1 failed, 3 still running (or not started)
//   node ci-status.js <sha> --wait   poll every 3 minutes until every run finishes (max 45 minutes; exit 4 on timeout)
// On a failure it prints each failed job and step and the run's link (full logs need a login).
const { execSync } = require("child_process");

const [sha, ...flags] = process.argv.slice(2);
if (!sha) {
  console.error("usage: ci-status.js <sha> [--wait]");
  process.exit(2);
}
const wait = flags.includes("--wait");
const INTERVAL_MS = 180_000;
const MAX_MS = 45 * 60_000;

const remote = execSync("git remote get-url origin", { encoding: "utf8" }).trim();
const match = remote.match(/github\.com[:/]([^/]+)\/([^/.]+?)(\.git)?$/);
if (!match) {
  console.error(`origin is not a GitHub repository: ${remote}`);
  process.exit(2);
}
const api = `https://api.github.com/repos/${match[1]}/${match[2]}`;
const headers = { Accept: "application/vnd.github+json", "User-Agent": "ci-status-check" };

async function get(path) {
  const res = await fetch(api + path, { headers });
  if (!res.ok) throw new Error(`GitHub API ${res.status} for ${path}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function check() {
  const { workflow_runs: runs = [] } = await get(`/actions/runs?head_sha=${sha}`);
  if (runs.length === 0) return { state: "pending", lines: ["No CI run yet for this commit."] };
  const lines = runs.map((r) => `${r.name} (run ${r.id}): ${r.status}${r.conclusion ? ", " + r.conclusion : ""}`);
  if (runs.some((r) => r.status !== "completed")) return { state: "pending", lines };
  const failed = runs.filter((r) => r.conclusion !== "success" && r.conclusion !== "skipped");
  if (failed.length === 0) return { state: "green", lines };
  for (const run of failed) {
    const { jobs = [] } = await get(`/actions/runs/${run.id}/jobs`);
    for (const job of jobs.filter((j) => j.conclusion === "failure" || j.conclusion === "cancelled")) {
      const steps = (job.steps || []).filter((s) => s.conclusion === "failure").map((s) => s.name);
      lines.push(`  failed job: ${job.name}${steps.length ? ` (step: ${steps.join(", ")})` : ""}`);
    }
    lines.push(`  ${run.html_url}`);
  }
  return { state: "failed", lines };
}

(async () => {
  const started = Date.now();
  for (;;) {
    const { state, lines } = await check();
    if (state !== "pending" || !wait) {
      console.log([`CI ${state.toUpperCase()} for ${sha.slice(0, 7)}`, ...lines].join("\n"));
      process.exit({ green: 0, failed: 1, pending: 3 }[state]);
    }
    if (Date.now() - started > MAX_MS) {
      console.log([`CI still running after 45 minutes for ${sha.slice(0, 7)}`, ...lines].join("\n"));
      process.exit(4);
    }
    await new Promise((r) => setTimeout(r, INTERVAL_MS));
  }
})().catch((err) => {
  console.error(err.message);
  process.exit(2);
});
