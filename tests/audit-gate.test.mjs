import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { bun, decide, parseReport, readAdvisories } from "../scripts/audit-gate.mjs";
import { takeCredentials } from "../scripts/publish-credentials.mjs";

const advisory = (name, severity) => ({
  name,
  severity,
  title: "Synthetic",
  url: "https://a.test",
});
const shipped = ["zod"];
const fails = (advisories, options) => decide(advisories, shipped, options).failed;

test("publishing stops for serious advisories in shipped code and critical ones anywhere", () => {
  assert.equal(fails([advisory("zod", "high")]), true);
  assert.equal(fails([advisory("zod", "critical")]), true);
  assert.equal(fails([advisory("eslint", "critical")]), true);
});

test("publishing continues for lesser and build-only advisories, which the daily report raises", () => {
  for (const found of [advisory("zod", "moderate"), advisory("js-yaml", "high")]) {
    assert.equal(fails([found]), false);
    assert.match(decide([found], shipped).findings[0].text, /^REPORTED/);
    assert.equal(fails([found], { reportAll: true }), true);
  }
  assert.equal(fails([], { reportAll: true }), false);
});

test("an unreadable advisory service is retried, then raised only by the daily report", async () => {
  let calls = 0;
  const unavailable = await readAdvisories(
    async () => {
      calls += 1;
      throw new Error("offline");
    },
    { attempts: 3, pause: 0 },
  );
  assert.equal(calls, 3);
  assert.equal(fails(unavailable), false);
  assert.equal(fails(unavailable, { reportAll: true }), true);
});

test("a temporary failure recovers and unknown report shapes are never read as clean", async () => {
  const outputs = ["not json", '{"zod":[{"severity":"high","title":"t","url":"u"}]}'];
  const recovered = await readAdvisories(async () => outputs.shift(), { pause: 0 });
  assert.equal(fails(recovered), true);
  for (const output of ["[]", "null", '{"error":"x"}']) assert.throws(() => parseReport(output));
});

test("an unrecognised severity in shipped code blocks and never hides other advisories", () => {
  assert.equal(fails([advisory("zod", "severe")]), true);
  const report = { eslint: [{ severity: "unknown" }], zod: [{ severity: "critical" }] };
  assert.equal(fails(parseReport(JSON.stringify(report))), true);
});

test("bun starts inside a workflow step that already runs through npx --package", async (t) => {
  const outer = process.env.npm_config_package;
  t.after(() => {
    if (outer === undefined) delete process.env.npm_config_package;
    else process.env.npm_config_package = outer;
  });
  process.env.npm_config_package = "node@24.14.0";
  assert.equal((await bun("--version")).trim(), "1.4.3");
});

test("programs started by the publisher do not inherit its credentials", () => {
  const env = {
    ...process.env,
    NEON_PUBLISHER_URL: "synthetic-url",
    CLOUDFLARE_API_TOKEN: "synthetic-token",
  };
  assert.deepEqual(takeCredentials(env), {
    NEON_PUBLISHER_URL: "synthetic-url",
    CLOUDFLARE_API_TOKEN: "synthetic-token",
  });
  const child = execFileSync(process.execPath, ["-p", "JSON.stringify(process.env)"], { env });
  assert.doesNotMatch(child.toString(), /synthetic-(url|token)/);
});
