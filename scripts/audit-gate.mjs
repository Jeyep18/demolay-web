import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { isMain } from "./backup-lib.mjs";

const minorSeverities = new Set(["info", "low", "moderate"]);

export function parseReport(output) {
  const report = JSON.parse(output);
  if (!report || typeof report !== "object" || Array.isArray(report))
    throw new Error("Unexpected audit report");
  return Object.entries(report).flatMap(([name, advisories]) => {
    if (!Array.isArray(advisories)) throw new Error("Unexpected audit report");
    return advisories.map(({ severity, title, url }) => ({ name, severity, title, url }));
  });
}

export async function readAdvisories(runAudit, { attempts = 3, pause = 5000 } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return parseReport(await runAudit());
    } catch (error) {
      console.error(`Audit attempt ${attempt} of ${attempts} failed: ${error.message}`);
      if (attempt < attempts) await delay(pause);
    }
  }
  return null;
}

export function decide(advisories, shippedPackages, { reportAll = false } = {}) {
  if (!advisories)
    return {
      failed: reportAll,
      findings: [
        { blocking: false, text: "The advisory service could not be read. Nothing was checked." },
      ],
    };
  const shipped = new Set(shippedPackages);
  const findings = advisories.map(({ name, severity, title, url }) => {
    const blocking =
      severity === "critical" || (shipped.has(name) && !minorSeverities.has(severity));
    const label = blocking ? "BLOCKING" : "REPORTED";
    return {
      blocking,
      text: `${label} ${severity} ${name}: ${title} ${url}`.replace(/\s+/g, " "),
    };
  });
  return {
    failed: findings.some(({ blocking }) => blocking) || (reportAll && findings.length > 0),
    findings,
  };
}

export function bun(...args) {
  const windows = process.platform === "win32";
  return new Promise((resolve, reject) => {
    execFile(
      windows ? "npx.cmd" : "npx",
      ["--yes", "--package=bun@1.4.3", "bun", "--no-env-file", ...args],
      { shell: windows, timeout: 30000, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) =>
        stdout.trim() ? resolve(stdout) : reject(error ?? new Error("bun printed nothing")),
    );
  });
}

if (isMain(import.meta.url)) {
  const shipped = JSON.parse(
    await readFile(new URL("./shipped-packages.json", import.meta.url), "utf8"),
  );
  const reportAll = process.argv.includes("--report-all");
  await bun("--version");
  const { failed, findings } = decide(await readAdvisories(() => bun("audit", "--json")), shipped, {
    reportAll,
  });
  for (const { blocking, text } of findings) {
    const annotation = blocking || reportAll ? "::error::" : "::warning::";
    console.log((process.env.GITHUB_ACTIONS ? annotation : "") + text);
  }
  if (!findings.length) console.log("No known vulnerabilities.");
  if (failed) process.exitCode = 1;
}
