import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { FAILED_EVENTS, WORKERS, findErrors } from "../scripts/error-check.mjs";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const run = (scriptName, status, requests) => ({
  sum: { requests },
  dimensions: { scriptName, status },
});
const metrics = (...rows) => ({
  data: { viewer: { accounts: [{ workersInvocationsAdaptive: rows }] } },
  errors: null,
});
const logs = (counts) => ({
  success: true,
  result: {
    calculations: [
      {
        calculation: "count",
        aggregates: Object.entries(counts).map(([value, count]) => ({
          count,
          value: count,
          groups: [{ key: "event", value }],
        })),
      },
    ],
  },
});

function check(metricsAnswer, logsAnswer) {
  const sent = [];
  const request = async (url, options) => {
    sent.push({ url, ...options, body: JSON.parse(options.body) });
    return url.endsWith("/graphql") ? metricsAnswer() : logsAnswer();
  };
  const now = Date.parse("2027-01-02T02:00:00Z");
  return { sent, result: findErrors({ account: "acct", token: "private-token", now, request }) };
}

test("a healthy day reports nothing and covers a day plus a 12-hour late start", async () => {
  const { sent, result } = check(
    () =>
      json(metrics(run("nccdemolay", "success", 40), run("nccdemolay", "clientDisconnected", 2))),
    () => json(logs({})),
  );
  assert.deepEqual(await result, {
    problems: [],
    requests: { "Staff site": 0, "Visitor site": 42 },
  });
  const { from, to } = sent.find(({ url }) => url.includes("telemetry")).body.timeframe;
  assert.equal((to - from) / 3600_000, 36);
});

test("crashes, CPU stops and logged failures are each reported as counts", async () => {
  const { result } = check(
    () =>
      json(
        metrics(
          run("naga-demolay-web", "exceededResources", 3),
          run("nccdemolay", "scriptThrewException", 1),
          run("nccdemolay", "somethingNew", 4),
        ),
      ),
    () => json(logs({ staff_request_failed: 2, admin_browser_error: 1 })),
  );
  assert.deepEqual((await result).problems, [
    "Staff site: 3 requests stopped for using too much CPU or memory.",
    "Visitor site: 1 requests crashed.",
    "Visitor site: 4 requests ended as somethingNew.",
    "Logs: 2 failed staff requests.",
    "Logs: 1 admin screen crashes.",
  ]);
});

test("every worker and logged failure it looks for still exists under that name", async () => {
  const read = (file) => readFile(new URL(`../${file}`, import.meta.url), "utf8");
  const configs = await Promise.all(["wrangler.jsonc", "wrangler.visitor.jsonc"].map(read));
  const names = configs.map((config) => /"name": "([^"]+)"/.exec(config)[1]);
  assert.deepEqual(Object.keys(WORKERS), names);
  const log = await read("src/server/failure-log.ts");
  for (const event of Object.keys(FAILED_EVENTS)) assert.ok(log.includes(`"${event}"`), event);
});

const healthy = {
  metrics: () => json(metrics(run("nccdemolay", "success", 1))),
  logs: () => json(logs({})),
};
for (const [name, broken, expected] of [
  ["a rejected token", { metrics: () => json({}, 403) }, /metrics answered 403/],
  [
    "a GraphQL error sent with status 200",
    { metrics: () => json({ data: null, errors: [{ message: "private-token" }] }) },
    /metrics refused/,
  ],
  ["a day without visitor requests", { metrics: () => json(metrics()) }, /nothing was checked/],
  ["an unreadable answer", { logs: () => new Response("<html>") }, /logs sent an unreadable/],
  ["an unknown log group", { logs: () => json(logs({ other: 9 })) }, /logs sent an unexpected/],
  ["an empty metrics answer", { metrics: () => json({ data: {} }) }, /metrics sent an unexpected/],
  ["an empty logs answer", { logs: () => json({ success: true }) }, /logs sent an unexpected/],
  [
    "a lost connection",
    { logs: () => Promise.reject(new Error("private-token")) },
    /logs could not be reached/,
  ],
])
  test(`${name} fails the check instead of looking healthy`, async () => {
    const answers = { ...healthy, ...broken };
    await assert.rejects(check(answers.metrics, answers.logs).result, (error) => {
      assert.match(error.message, expected);
      assert.doesNotMatch(error.message, /private-token/);
      return true;
    });
  });
