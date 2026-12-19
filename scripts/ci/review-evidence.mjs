#!/usr/bin/env node

// scripts/review-evidence/cli.ts
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve as resolve2 } from "node:path";

// scripts/review-evidence/perf.ts
import { existsSync, readFileSync } from "node:fs";
function parsePerfInput(rawJson, filePath) {
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid perf JSON at ${filePath}: ${msg}`);
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error(`Perf JSON at ${filePath} must be an object`);
  }
  const rec = parsed;
  if (!Array.isArray(rec.metrics)) {
    throw new Error(`Perf JSON at ${filePath} must provide a metrics array`);
  }
  const metrics = [];
  for (const m of rec.metrics) {
    if (!m || typeof m !== "object") {
      throw new Error(`Perf JSON at ${filePath} has an invalid metric entry`);
    }
    if (typeof m.name !== "string" || typeof m.unit !== "string") {
      throw new Error(`Perf metric in ${filePath} requires string name and unit`);
    }
    if (
      typeof m.base !== "number" ||
      typeof m.head !== "number" ||
      !Number.isFinite(m.base) ||
      !Number.isFinite(m.head)
    ) {
      throw new Error(`Perf metric "${m.name}" requires finite numeric base and head`);
    }
    const lowerIsBetter = m.lowerIsBetter ?? true;
    const thresholdPct = m.thresholdPct ?? 5;
    const deltaPct = m.base === 0 ? 0 : Number((((m.head - m.base) / m.base) * 100).toFixed(2));
    let status = "neutral";
    if (lowerIsBetter) {
      if (deltaPct > thresholdPct) status = "regressed";
      else if (deltaPct < -thresholdPct) status = "improved";
    } else {
      if (deltaPct < -thresholdPct) status = "regressed";
      else if (deltaPct > thresholdPct) status = "improved";
    }
    metrics.push({
      name: m.name,
      unit: m.unit,
      base: m.base,
      head: m.head,
      deltaPct,
      status,
    });
  }
  return {
    suite: typeof rec.suite === "string" && rec.suite.length > 0 ? rec.suite : "benchmark",
    runner: typeof rec.runner === "string" && rec.runner.length > 0 ? rec.runner : "ci",
    metrics,
    regressedCount: metrics.filter((x) => x.status === "regressed").length,
    improvedCount: metrics.filter((x) => x.status === "improved").length,
  };
}
function loadPerfSummary(filePath) {
  if (!filePath || !existsSync(filePath)) {
    return null;
  }
  return parsePerfInput(readFileSync(filePath, "utf8"), filePath);
}

// scripts/review-evidence/render-card.ts
function statusBadge(status) {
  if (status === "pass") return "PASS";
  if (status === "warn") return "WARN";
  return "FAIL";
}
function formatTlaRow(m) {
  const driftLabel = m.drift ? "DRIFT (code changed, spec unchanged)" : "-";
  const states = m.status === "skipped" ? "-" : String(m.distinctStates);
  const generated = m.status === "skipped" ? "-" : String(m.generatedStates);
  const depth = m.status === "skipped" ? "-" : String(m.depth);
  const ms = m.status === "skipped" ? "-" : `${m.durationMs}ms`;
  return `| \`${m.id}\` | ${m.status.toUpperCase()} | ${states} | ${generated} | ${depth} | ${ms} | ${driftLabel} |`;
}
function renderStickyCard(report) {
  const lines = [
    report.marker,
    `## Review Evidence (${statusBadge(report.overallStatus)})`,
    "",
    "| Surface | Result | Details |",
    "| --- | --- | --- |",
    `| Commit | \`${report.headSha.slice(0, 12)}\` | tree \`${report.treeSha.slice(0, 12)}\` vs \`${report.baseRef}\` |`,
  ];
  const tlaSummary =
    report.tla.totalModels === 0
      ? "No `specs/tla/manifest.json` models registered"
      : `${report.tla.passed} pass, ${report.tla.violations} violation, ${report.tla.errors} error, ${report.tla.skipped} skipped (${report.tla.totalDistinctStates} distinct states, ${report.tla.driftCount} drift)`;
  const tlaState =
    report.tla.violations > 0 || report.tla.errors > 0
      ? "FAIL"
      : report.tla.driftCount > 0
        ? "WARN"
        : report.tla.totalModels === 0
          ? "NONE"
          : "PASS";
  lines.push(`| TLA-ts Formal Check | ${tlaState} | ${tlaSummary} |`);
  if (report.perf) {
    const perfState = report.perf.regressedCount > 0 ? "WARN" : "PASS";
    lines.push(
      `| Perf Diff (${report.perf.suite}) | ${perfState} | ${report.perf.metrics.length} metric(s): ${report.perf.improvedCount} improved, ${report.perf.regressedCount} regressed |`,
    );
  }
  if (report.tla.totalModels > 0) {
    lines.push("", "### TLA-ts Models", "");
    lines.push("| Model | Status | Distinct States | Generated | Depth | Time | Drift |");
    lines.push("| --- | --- | ---: | ---: | ---: | ---: | --- |");
    for (const m of report.tla.models) {
      lines.push(formatTlaRow(m));
    }
    const violated = report.tla.models.filter((m) => m.status === "violation" && m.violation);
    for (const m of violated) {
      if (!m.violation) continue;
      lines.push(
        "",
        `<details open><summary>Counterexample: <code>${m.id}</code> (${m.violation.kind}: ${m.violation.name})</summary>`,
        "",
      );
      if (m.mermaid) {
        lines.push(m.mermaid, "");
      }
      lines.push("| Step | Action | State Changes |");
      lines.push("| ---: | --- | --- |");
      for (const s of m.violation.trace) {
        const diff = Object.entries(s.changes)
          .map(([k, v]) =>
            v.before === null ? `${k}=${v.after}` : `${k}: ${v.before} -> ${v.after}`,
          )
          .join(", ");
        lines.push(`| ${s.step} | \`${s.action}\` | \`${diff || "-"}\` |`);
      }
      lines.push("", "</details>");
    }
    const errored = report.tla.models.filter((m) => m.status === "error" && m.error);
    for (const m of errored) {
      lines.push("", `> TLA-ts error in \`${m.id}\`: ${m.error}`);
    }
  }
  if (report.perf && report.perf.metrics.length > 0) {
    lines.push("", `### Performance Diff (${report.perf.suite} on ${report.perf.runner})`, "");
    lines.push("| Metric | Base | Head | Delta | Status |");
    lines.push("| --- | ---: | ---: | ---: | --- |");
    for (const m of report.perf.metrics) {
      const sign = m.deltaPct > 0 ? "+" : "";
      lines.push(
        `| ${m.name} | ${m.base} ${m.unit} | ${m.head} ${m.unit} | ${sign}${m.deltaPct}% | ${m.status.toUpperCase()} |`,
      );
    }
  }
  const compactJson = JSON.stringify({
    schemaVersion: report.schemaVersion,
    repo: report.repo,
    headSha: report.headSha,
    treeSha: report.treeSha,
    baseRef: report.baseRef,
    overallStatus: report.overallStatus,
    tla: {
      scope: report.tla.scope,
      passed: report.tla.passed,
      violations: report.tla.violations,
      errors: report.tla.errors,
      skipped: report.tla.skipped,
      driftCount: report.tla.driftCount,
      totalDistinctStates: report.tla.totalDistinctStates,
    },
    perf: report.perf
      ? {
          suite: report.perf.suite,
          improvedCount: report.perf.improvedCount,
          regressedCount: report.perf.regressedCount,
        }
      : null,
  });
  lines.push(
    "",
    "<details><summary>Commit-bound evidence JSON</summary>",
    "",
    "```json",
    compactJson,
    "```",
    "",
    "</details>",
    "",
  );
  return lines.join(`
`);
}

// scripts/review-evidence/tla.ts
import { execFile } from "node:child_process";
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
var execFileAsync = promisify(execFile);
function globToRegex(pattern) {
  const normalized = pattern.replace(/\\/g, "/").replace(/^\.\//, "");
  let out = "^";
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i] ?? "";
    if (ch === "*") {
      if (normalized[i + 1] === "*") {
        if (normalized[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 3;
          continue;
        }
        out += ".*";
        i += 2;
        continue;
      }
      out += "[^/]*";
      i += 1;
      continue;
    }
    if (ch === "?") {
      out += "[^/]";
      i += 1;
      continue;
    }
    if (/[.+^$()|[\]{}\\]/.test(ch)) {
      out += "\\" + ch;
    } else {
      out += ch;
    }
    i += 1;
  }
  out += "$";
  return new RegExp(out);
}
function matchesAnyGlob(filePath, globs) {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  return globs.some((pattern) => globToRegex(pattern).test(normalized));
}
function parseTlaManifest(rawJson, manifestPath) {
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid TLA manifest JSON at ${manifestPath}: ${msg}`);
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error(`TLA manifest at ${manifestPath} must be an object`);
  }
  const rec = parsed;
  if (rec.version !== 1) {
    throw new Error(`TLA manifest at ${manifestPath} must set version: 1`);
  }
  if (!Array.isArray(rec.models)) {
    throw new Error(`TLA manifest at ${manifestPath} must provide a models array`);
  }
  const models = [];
  const seenIds = new Set();
  for (const item of rec.models) {
    if (!item || typeof item !== "object") {
      throw new Error(`TLA manifest at ${manifestPath} contains a non-object model entry`);
    }
    const m = item;
    if (typeof m.id !== "string" || m.id.trim().length === 0) {
      throw new Error(`TLA manifest at ${manifestPath} has a model without a non-empty string id`);
    }
    if (seenIds.has(m.id)) {
      throw new Error(`TLA manifest at ${manifestPath} has duplicate model id: ${m.id}`);
    }
    seenIds.add(m.id);
    if (typeof m.spec !== "string" || m.spec.trim().length === 0) {
      throw new Error(`TLA manifest model "${m.id}" must specify a non-empty spec path`);
    }
    if (!Array.isArray(m.watch) || !m.watch.every((w) => typeof w === "string")) {
      throw new Error(`TLA manifest model "${m.id}" must specify a string[] watch array`);
    }
    const entry = {
      id: m.id.trim(),
      spec: m.spec.trim().replace(/\\/g, "/").replace(/^\.\//, ""),
      watch: m.watch.map((w) => w.trim()),
    };
    if (typeof m.checkDeadlock === "boolean") {
      entry.checkDeadlock = m.checkDeadlock;
    }
    if (typeof m.workers === "number" && Number.isInteger(m.workers) && m.workers >= 1) {
      entry.workers = m.workers;
    }
    if (typeof m.description === "string" && m.description.trim().length > 0) {
      entry.description = m.description.trim();
    }
    models.push(entry);
  }
  return { version: 1, models };
}
function renderMermaidCounterexample(modelId, violation) {
  const safeId = modelId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const lines = [
    "```mermaid",
    "sequenceDiagram",
    `  participant Actor as Actor (${safeId})`,
    "  participant State as StateMachine",
  ];
  for (const step of violation.trace) {
    const label = step.action || "Init";
    const diffPairs = Object.entries(step.changes)
      .slice(0, 6)
      .map(([k, v]) => (v.before === null ? `${k}=${v.after}` : `${k}: ${v.before} -> ${v.after}`));
    const summary =
      diffPairs.length > 0
        ? diffPairs.join(", ")
        : Object.entries(step.state)
            .slice(0, 4)
            .map(([k, v]) => `${k}=${v}`)
            .join(", ");
    const cleanSummary = summary.replace(/["`;\r\n]/g, " ").slice(0, 140);
    if (step.step === 0) {
      lines.push(`  Note over State: [0] Init (${cleanSummary})`);
    } else {
      lines.push(`  Actor->>State: [${step.step}] ${label.replace(/["`;\r\n]/g, " ")}`);
      if (cleanSummary.length > 0) {
        lines.push(`  Note right of State: ${cleanSummary}`);
      }
    }
  }
  lines.push(`  Note over Actor,State: VIOLATION (${violation.kind}): ${violation.name}`);
  lines.push("```");
  return lines.join(`
`);
}
function buildTraceSteps(rawTrace) {
  const steps = [];
  let prev = null;
  for (let idx = 0; idx < rawTrace.length; idx += 1) {
    const item = rawTrace[idx];
    if (!item) continue;
    const state = item.state ?? {};
    const changes = {};
    for (const [k, v] of Object.entries(state)) {
      const before = prev ? (prev[k] ?? null) : null;
      if (prev === null || before !== v) {
        changes[k] = { before, after: v };
      }
    }
    steps.push({
      step: idx,
      action: idx === 0 ? "Init" : (item.action ?? "Step"),
      state,
      changes,
    });
    prev = state;
  }
  return steps;
}
function isTlaApiModule(mod) {
  if (!mod || typeof mod !== "object") return false;
  const r = mod;
  return (
    typeof r.compile === "function" &&
    typeof r.check === "function" &&
    typeof r.formatValue === "function"
  );
}
async function runSingleTlaModelViaNode(specPath, tlaModulePath, opts) {
  const runnerCode = `
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const specPath = process.argv[1];
const tlaModPath = process.argv[2];
const checkDeadlock = process.argv[3] === "true";
const workers = Number(process.argv[4] || "1");
const mod = await import(tlaModPath.startsWith("/") ? pathToFileURL(tlaModPath).href : tlaModPath);
const source = readFileSync(specPath, "utf8");
const compiled = await mod.compile({ source, fileName: specPath });
const checkOpts = { ...compiled, workers };
if (checkDeadlock) checkOpts.checkDeadlock = true;
const res = await mod.check(checkOpts);
const out = {
  status: String(res.status ?? "error"),
  generatedStates: Number(res.generatedStates ?? 0),
  distinctStates: Number(res.distinctStates ?? 0),
  depth: Number(res.depth ?? 0),
};
if (res.violation) {
  out.violationName = String(res.violation.name ?? "invariant");
  out.violationTrace = (res.violation.trace ?? []).map((s) => {
    const state = {};
    for (const [k, v] of Object.entries(s.state ?? {})) {
      state[k] = mod.formatValue(v);
    }
    return { action: String(s.action ?? "Init"), state };
  });
}
if (res.failure?.message) {
  out.error = String(res.failure.message);
}
process.stdout.write(JSON.stringify(out));
`;
  const { stdout } = await execFileAsync(
    "node",
    [
      "--input-type=module",
      "-e",
      runnerCode,
      specPath,
      tlaModulePath,
      String(Boolean(opts.checkDeadlock)),
      String(opts.workers ?? 1),
    ],
    { maxBuffer: 10 * 1024 * 1024, timeout: 120000 },
  );
  return JSON.parse(stdout);
}
async function runSingleTlaModelDirect(specPath, tlaModulePath, opts) {
  const specifier = tlaModulePath.startsWith("/")
    ? pathToFileURL(tlaModulePath).href
    : tlaModulePath;
  const mod = await import(specifier);
  if (!isTlaApiModule(mod)) {
    throw new Error(`Module at ${tlaModulePath} does not export compile, check, and formatValue`);
  }
  const source = readFileSync2(specPath, "utf8");
  const compiled = await mod.compile({ source, fileName: specPath });
  const checkOpts = { ...compiled, workers: opts.workers ?? 1 };
  if (opts.checkDeadlock) {
    checkOpts.checkDeadlock = true;
  }
  const res = await mod.check(checkOpts);
  const out = {
    status: String(res.status ?? "error"),
    generatedStates: Number(res.generatedStates ?? 0),
    distinctStates: Number(res.distinctStates ?? 0),
    depth: Number(res.depth ?? 0),
  };
  if (res.violation) {
    out.violationName = String(res.violation.name ?? "invariant");
    out.violationTrace = (res.violation.trace ?? []).map((s) => {
      const state = {};
      for (const [k, v] of Object.entries(s.state ?? {})) {
        state[k] = mod.formatValue(v);
      }
      return { action: String(s.action ?? "Init"), state };
    });
  }
  if (res.failure?.message) {
    out.error = String(res.failure.message);
  }
  return out;
}
async function runTlaVerification(params) {
  const absManifest = resolve(params.cwd, params.manifestPath);
  if (!existsSync2(absManifest)) {
    return {
      manifestPath: params.manifestPath,
      scope: "none",
      models: [],
      totalModels: 0,
      passed: 0,
      violations: 0,
      errors: 0,
      skipped: 0,
      driftCount: 0,
      totalDistinctStates: 0,
    };
  }
  const manifest = parseTlaManifest(readFileSync2(absManifest, "utf8"), params.manifestPath);
  const normalizedChanged = params.changedFiles.map((f) =>
    f.replace(/\\/g, "/").replace(/^\.\//, ""),
  );
  const changedSet = new Set(normalizedChanged);
  const tlaMod = params.tlaModulePath ?? process.env.TLA_PACKAGE_PATH ?? "tla";
  const isBun = typeof process.versions.bun === "string";
  const outcomes = [];
  for (const entry of manifest.models) {
    const specChanged = changedSet.has(entry.spec);
    const matchedFiles = normalizedChanged.filter(
      (f) => f !== entry.spec && matchesAnyGlob(f, entry.watch),
    );
    const shouldRun = params.runAll || specChanged || matchedFiles.length > 0;
    const drift = !params.runAll && matchedFiles.length > 0 && !specChanged;
    if (!shouldRun) {
      outcomes.push({
        id: entry.id,
        spec: entry.spec,
        description: entry.description,
        status: "skipped",
        generatedStates: 0,
        distinctStates: 0,
        depth: 0,
        durationMs: 0,
        drift: false,
        matchedFiles: [],
      });
      continue;
    }
    const absSpec = resolve(params.cwd, entry.spec);
    const t0 = Date.now();
    if (!existsSync2(absSpec)) {
      outcomes.push({
        id: entry.id,
        spec: entry.spec,
        description: entry.description,
        status: "error",
        generatedStates: 0,
        distinctStates: 0,
        depth: 0,
        durationMs: Date.now() - t0,
        drift,
        matchedFiles,
        error: `Spec file not found: ${entry.spec}`,
      });
      continue;
    }
    try {
      const result = isBun
        ? await runSingleTlaModelViaNode(absSpec, tlaMod, {
            checkDeadlock: entry.checkDeadlock,
            workers: entry.workers,
          })
        : await runSingleTlaModelDirect(absSpec, tlaMod, {
            checkDeadlock: entry.checkDeadlock,
            workers: entry.workers,
          });
      const durationMs = Date.now() - t0;
      if (result.status === "success") {
        outcomes.push({
          id: entry.id,
          spec: entry.spec,
          description: entry.description,
          status: "pass",
          generatedStates: result.generatedStates,
          distinctStates: result.distinctStates,
          depth: result.depth,
          durationMs,
          drift,
          matchedFiles,
        });
      } else if (result.violationTrace) {
        const violation = {
          kind: result.status,
          name: result.violationName ?? result.status,
          trace: buildTraceSteps(result.violationTrace),
        };
        outcomes.push({
          id: entry.id,
          spec: entry.spec,
          description: entry.description,
          status: "violation",
          generatedStates: result.generatedStates,
          distinctStates: result.distinctStates,
          depth: result.depth,
          durationMs,
          drift,
          matchedFiles,
          violation,
          mermaid: renderMermaidCounterexample(entry.id, violation),
        });
      } else {
        outcomes.push({
          id: entry.id,
          spec: entry.spec,
          description: entry.description,
          status: "error",
          generatedStates: result.generatedStates,
          distinctStates: result.distinctStates,
          depth: result.depth,
          durationMs,
          drift,
          matchedFiles,
          error: result.error ?? `TLA-ts exited with status: ${result.status}`,
        });
      }
    } catch (err) {
      outcomes.push({
        id: entry.id,
        spec: entry.spec,
        description: entry.description,
        status: "error",
        generatedStates: 0,
        distinctStates: 0,
        depth: 0,
        durationMs: Date.now() - t0,
        drift,
        matchedFiles,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return {
    manifestPath: params.manifestPath,
    scope: params.runAll ? "all" : "changed",
    models: outcomes,
    totalModels: outcomes.length,
    passed: outcomes.filter((m) => m.status === "pass").length,
    violations: outcomes.filter((m) => m.status === "violation").length,
    errors: outcomes.filter((m) => m.status === "error").length,
    skipped: outcomes.filter((m) => m.status === "skipped").length,
    driftCount: outcomes.filter((m) => m.drift).length,
    totalDistinctStates: outcomes.reduce((acc, m) => acc + m.distinctStates, 0),
  };
}

// scripts/review-evidence/types.ts
var STICKY_MARKER = "<!-- sisyphus-verify-card -->";

// scripts/review-evidence/cli.ts
function parseCliArgs(argv) {
  const opts = {
    cwd: process.cwd(),
    repo: process.env.GITHUB_REPOSITORY ?? "local/repo",
    base: "HEAD~1",
    head: "HEAD",
    event: process.env.GITHUB_EVENT_NAME ?? "pull_request",
    manifest: "specs/tla/manifest.json",
    runAll: false,
    advisory: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--cwd" && next) {
      opts.cwd = resolve2(next);
      i += 1;
    } else if (arg === "--repo" && next) {
      opts.repo = next;
      i += 1;
    } else if (arg === "--base" && next) {
      opts.base = next;
      i += 1;
    } else if (arg === "--head" && next) {
      opts.head = next;
      i += 1;
    } else if (arg === "--event" && next) {
      opts.event = next;
      i += 1;
    } else if (arg === "--manifest" && next) {
      opts.manifest = next;
      i += 1;
    } else if (arg === "--perf-json" && next) {
      opts.perfJson = next;
      i += 1;
    } else if (arg === "--out-md" && next) {
      opts.outMd = next;
      i += 1;
    } else if (arg === "--out-json" && next) {
      opts.outJson = next;
      i += 1;
    } else if (arg === "--tla-module" && next) {
      opts.tlaModule = next;
      i += 1;
    } else if (arg === "--all") {
      opts.runAll = true;
    } else if (arg === "--advisory") {
      opts.advisory = true;
    }
  }
  return opts;
}
function runGit(cwd, args) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    return "";
  }
}
function getChangedFiles(cwd, base, head) {
  const range = `${base}...${head}`;
  let filesOut = runGit(cwd, ["diff", "--name-only", range]);
  if (!filesOut) {
    filesOut = runGit(cwd, ["diff", "--name-only", base, head]);
  }
  return filesOut
    .split(`
`)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}
async function runReviewEvidence(opts) {
  const headSha = runGit(opts.cwd, ["rev-parse", opts.head]) || opts.head;
  const treeSha = runGit(opts.cwd, ["rev-parse", `${opts.head}^{tree}`]) || "unknown";
  const changedFiles = getChangedFiles(opts.cwd, opts.base, opts.head);
  const runAll =
    opts.runAll ||
    opts.event === "push" ||
    opts.event === "schedule" ||
    opts.event === "workflow_dispatch";
  const tla = await runTlaVerification({
    cwd: opts.cwd,
    manifestPath: opts.manifest,
    changedFiles,
    runAll,
    tlaModulePath: opts.tlaModule,
  });
  const perf = loadPerfSummary(opts.perfJson ? resolve2(opts.cwd, opts.perfJson) : undefined);
  const hasHardFailure = tla.violations > 0 || tla.errors > 0;
  const hasWarn = tla.driftCount > 0 || (perf?.regressedCount ?? 0) > 0;
  const overallStatus = hasHardFailure ? "fail" : hasWarn ? "warn" : "pass";
  const report = {
    schemaVersion: 1,
    marker: STICKY_MARKER,
    repo: opts.repo,
    headSha,
    treeSha,
    baseRef: opts.base,
    eventName: opts.event,
    generatedAt: new Date().toISOString(),
    tla,
    perf,
    overallStatus,
  };
  const markdown = renderStickyCard(report);
  if (opts.outMd) {
    const absMd = resolve2(opts.cwd, opts.outMd);
    mkdirSync(dirname(absMd), { recursive: true });
    writeFileSync(absMd, markdown, "utf8");
  }
  if (opts.outJson) {
    const absJson = resolve2(opts.cwd, opts.outJson);
    mkdirSync(dirname(absJson), { recursive: true });
    writeFileSync(
      absJson,
      JSON.stringify(report, null, 2) +
        `
`,
      "utf8",
    );
  }
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    appendFileSync(
      summaryPath,
      markdown +
        `
`,
      "utf8",
    );
  }
  const exitCode = opts.advisory ? 0 : tla.violations > 0 || tla.errors > 0 ? 1 : 0;
  return { report, markdown, exitCode };
}
var invokedDirectly =
  typeof process.argv[1] === "string" &&
  (process.argv[1].endsWith("/cli.ts") || process.argv[1].endsWith("/review-evidence.mjs"));
if (invokedDirectly) {
  const opts = parseCliArgs(process.argv.slice(2));
  runReviewEvidence(opts)
    .then(({ report, exitCode }) => {
      console.log(
        `review-evidence: status=${report.overallStatus} tla=${report.tla.passed}/${report.tla.totalModels} drift=${report.tla.driftCount}`,
      );
      process.exitCode = exitCode;
    })
    .catch((err) => {
      console.error(`review-evidence failed: ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 1;
    });
}
export { parseCliArgs, runReviewEvidence };
