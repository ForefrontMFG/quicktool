#!/usr/bin/env node
// Dependency audit gate (CI and the pre-push check run it): fails on any
// high or critical advisory in what the app ships, except the ones listed
// below — each with a reason and a review-by date after which it fails again.
import { execFileSync } from "node:child_process";

// No exceptions today. Entry shape:
//   name: { reason: "why it can't reach us", until: "YYYY-MM-DD" },
const ACCEPTED = {};

// Fixed by "overrides" in package.json rather than excepted here: Prisma
// 7.10.1 pins an exact mysql2 with an advisory, so we move it to a
// patched release of the same major version. This app only uses Postgres. Drop
// the override once Prisma itself asks for mysql2 > 3.24.6.

let report;
try {
  report = JSON.parse(execFileSync("npm", ["audit", "--omit=dev", "--json"], { encoding: "utf8" }));
} catch (err) {
  // npm audit exits non-zero when it finds anything; the JSON is still on stdout.
  report = JSON.parse(err.stdout);
}

const today = new Date().toISOString().slice(0, 10);
const failures = [];
for (const [name, v] of Object.entries(report.vulnerabilities ?? {})) {
  if (v.severity !== "high" && v.severity !== "critical") continue;
  const ok = ACCEPTED[name];
  if (ok && today <= ok.until) {
    console.log(`audit: accepted ${name} (${v.severity}) until ${ok.until}: ${ok.reason}`);
  } else {
    failures.push(`${name} (${v.severity})${ok ? ` — acceptance expired ${ok.until}, review it` : ""}`);
  }
}

if (failures.length > 0) {
  console.error(`audit: ✗ ${failures.length} high/critical issue(s) in shipped dependencies:\n  ${failures.join("\n  ")}`);
  console.error("audit: run `npm audit` for details; update the package or record a reasoned exception here.");
  process.exit(1);
}
console.log("audit: ✓ no unaccepted high/critical issues in shipped dependencies.");
