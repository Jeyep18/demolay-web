import { isMain, required } from "./backup-lib.mjs";

const HOURS = 36;
const API = "https://api.cloudflare.com/client/v4";
export const WORKERS = { "naga-demolay-web": "Staff site", nccdemolay: "Visitor site" };
const HEALTHY_RUNS = ["success", "clientDisconnected", "responseStreamDisconnected"];
const FAILED_RUNS = {
  scriptThrewException: "crashed",
  exceededResources: "stopped for using too much CPU or memory",
  internalError: "failed inside Cloudflare",
};
export const FAILED_EVENTS = {
  staff_request_failed: "failed staff requests",
  page_request_failed: "failed pages",
  admin_browser_error: "admin screen crashes",
};

const RUNS_QUERY = `query ($account: string!, $from: Time!, $to: Time!, $workers: [string!]) {
  viewer { accounts(filter: { accountTag: $account }) {
    workersInvocationsAdaptive(
      limit: 1000
      filter: { scriptName_in: $workers, datetime_geq: $from, datetime_leq: $to }
    ) { sum { requests } dimensions { scriptName status } }
  } }
}`;

async function ask(source, url, token, body, request) {
  const response = await request(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  }).catch((error) => {
    throw new Error(
      `Cloudflare ${source} could not be reached (${error.cause?.code ?? error.name}).`,
    );
  });
  if (!response.ok) throw new Error(`Cloudflare ${source} answered ${response.status}.`);
  const answer = await response.json().catch(() => {
    throw new Error(`Cloudflare ${source} sent an unreadable answer.`);
  });
  if (answer.errors?.length || answer.success === false) {
    const codes = (answer.errors ?? []).map(({ code, extensions }) => code ?? extensions?.code);
    throw new Error(
      `Cloudflare ${source} refused the question (${codes.join(", ") || "no code"}).`,
    );
  }
  return answer;
}

async function countRuns({ account, token, from, to, request }) {
  const answer = await ask(
    "metrics",
    `${API}/graphql`,
    token,
    {
      query: RUNS_QUERY,
      variables: {
        account,
        from: new Date(from).toISOString(),
        to: new Date(to).toISOString(),
        workers: Object.keys(WORKERS),
      },
    },
    request,
  );
  const rows = answer.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive;
  if (!Array.isArray(rows)) throw new Error("Cloudflare metrics sent an unexpected answer.");
  return rows.map(({ sum, dimensions }) => ({ ...dimensions, count: sum.requests }));
}

async function countEvents({ account, token, from, to, request }) {
  const answer = await ask(
    "logs",
    `${API}/accounts/${account}/workers/observability/telemetry/query`,
    token,
    {
      queryId: "daily-error-check",
      timeframe: { from, to },
      view: "calculations",
      parameters: {
        filters: [
          {
            key: "event",
            operation: "in",
            type: "string",
            value: Object.keys(FAILED_EVENTS).join(","),
          },
        ],
        calculations: [{ operator: "count" }],
        groupBys: [{ value: "event", type: "string" }],
        limit: 100,
      },
    },
    request,
  );
  const calculations = answer.result?.calculations;
  if (!Array.isArray(calculations)) throw new Error("Cloudflare logs sent an unexpected answer.");
  return calculations
    .flatMap(({ aggregates }) => aggregates)
    .map(({ groups, count }) => {
      const event = groups?.find(({ key }) => key === "event")?.value;
      if (!Object.hasOwn(FAILED_EVENTS, event))
        throw new Error("Cloudflare logs sent an unexpected answer.");
      return { event, count };
    });
}

export async function findErrors({ account, token, now = Date.now(), request = fetch }) {
  const range = { account, token, from: now - HOURS * 3600_000, to: now, request };
  const [runs, events] = await Promise.all([countRuns(range), countEvents(range)]);
  const requests = Object.fromEntries(Object.values(WORKERS).map((site) => [site, 0]));
  for (const { scriptName, count } of runs) requests[WORKERS[scriptName]] += count;
  // The daily publish reads the visitor site, so a day without requests means the count is wrong.
  if (!requests[WORKERS.nccdemolay])
    throw new Error("Cloudflare metrics show no visitor site requests, so nothing was checked.");
  const problems = [
    ...runs
      .filter(({ status }) => !HEALTHY_RUNS.includes(status))
      .map(
        ({ scriptName, status, count }) =>
          `${WORKERS[scriptName]}: ${count} requests ${FAILED_RUNS[status] ?? `ended as ${status}`}.`,
      ),
    ...events.map(({ event, count }) => `Logs: ${count} ${FAILED_EVENTS[event]}.`),
  ];
  return { problems, requests };
}

if (isMain(import.meta.url)) {
  try {
    const { problems, requests } = await findErrors({
      account: required(process.env, "CLOUDFLARE_ACCOUNT_ID"),
      token: required(process.env, "CLOUDFLARE_ANALYTICS_TOKEN"),
    });
    for (const [site, count] of Object.entries(requests))
      console.log(`${site}: checked ${count} requests from the last ${HOURS} hours.`);
    for (const problem of problems) console.error(problem);
    if (problems.length) process.exitCode = 1;
    else console.log("No errors found.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
