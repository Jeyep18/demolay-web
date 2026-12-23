import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { unstable_dev } from "wrangler";
import { visitorOrigin } from "../src/lib/visitor-site.ts";
import { readPublicSnapshot, snapshotSchema } from "../src/lib/public-snapshot.ts";
import { installationEventSlug, manilaDate, sortChapterEvents } from "../src/lib/chapter-events.ts";
import { closingLabel, formatMoney } from "../src/lib/finance.ts";

const privateOrigin =
  /supabase\.co|\.neon\.tech|\.r2\.cloudflarestorage\.com|postgres(?:ql)?:\/\//i;

export async function verifyVisitor(request, expectedPages) {
  const snapshot = snapshotSchema.parse(
    JSON.parse(await readFile("src/data/published-content.json", "utf8")),
  );
  const stories = snapshot.content.flatMap((record) => {
    if (record.kind === "event") return [`/events/${record.slug}`];
    if (record.kind === "article") return [`/articles/${record.slug}`];
    return [];
  });
  const discovery = ["/", "/chapter", "/history", "/events", "/contact", ...stories];
  const hasJournal = stories.some((path) => path.startsWith("/articles/"));
  if (hasJournal) discovery.push("/articles");
  const hasInstallation = snapshot.content.some(
    (record) =>
      record.kind === "event" &&
      record.slug === installationEventSlug &&
      record.payload?.state === "completed",
  );

  async function get(path, status, type, method = "GET") {
    const response = await request(path, {
      method,
      redirect: "manual",
      signal: AbortSignal.timeout(12000),
    });
    assert.equal(response.status, status, path);
    assert.match(response.headers.get("content-type") ?? "", type, path);
    return response;
  }

  const policies = ["/privacy", "/cookies", "/terms"];
  const published = readPublicSnapshot(snapshot);
  const { events } = published;
  const reports = new Map(published.reports.map((r) => [`/transparency?term=${r.slug}`, r]));
  if (published.reports.length) reports.set("/transparency", published.reports.at(-1));
  // Expense pages exist for projects whose event is published.
  const live = (p) => p.event && events.some((e) => e.slug === p.event.slug);
  const projects = published.reports.flatMap((r) => r.projects.filter(live));
  const details = projects.map((project) => `/transparency/${project.event.slug}`);
  const paths = new Set([
    ...discovery,
    ...policies,
    "/articles",
    "/transparency",
    ...reports.keys(),
    ...details,
  ]);
  const pages = new Map();
  await Promise.all(
    [...paths].map(async (path) => {
      const response = await get(path, 200, /text\/html/);
      assert.match(
        response.headers.get("content-security-policy") ?? "",
        /frame-ancestors 'none'/,
        path,
      );
      assert.doesNotMatch(
        response.headers.get("content-security-policy") ?? "",
        privateOrigin,
        `${path} CSP must not allow private services`,
      );
      const html = await response.text();
      assert.doesNotMatch(html, privateOrigin, `${path} HTML must not reference private services`);
      const digest = createHash("sha256").update(html).digest("hex");
      if (expectedPages)
        assert.equal(
          digest,
          expectedPages.get(path),
          path + " does not match the verified package",
        );
      pages.set(path, digest);
      assert.match(html, /<main id="main-content"/);
      assert.match(html, /<title>[^<]*DeMolay[^<]*<\/title>/, `${path} title names DeMolay`);
      const searchData = [
        ...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g),
      ].map((match) => JSON.parse(match[1]));
      const planned = events.find((e) => path === `/events/${e.slug}` && e.state === "planned");
      if (path === "/")
        assert.deepEqual(
          searchData[0]?.["@graph"].map((item) => item["@type"]),
          ["WebSite", "Organization"],
        );
      else if (planned) assert.equal(searchData[0]?.name, planned.title, path);
      else assert.equal(searchData.length, 0, path);
      if (discovery.includes(path)) {
        assert.ok(
          html.includes(`<link rel="canonical" href="${visitorOrigin}${path}"`),
          `${path} canonical`,
        );
        assert.match(html, /<meta property="og:image" content="https:\/\//, path);
      }
      if (path === "/") {
        assert.match(html, /<a\b[^>]*href="\/contact"[^>]*>Explore membership/);
        assert.doesNotMatch(html, /<a\b[^>]*href="\/admin(?:["/?#])/);
        const section = html.match(/<section[^>]*id="transparency".*?<\/section>/s)?.[0] ?? "";
        assert.match(section, /href="\/transparency"/, "Homepage link to the financial reports");
        const latest = published.reports.at(-1);
        if (latest) assert.ok(section.includes(formatMoney(latest.totals.closing)), path);
        if (!hasJournal) assert.doesNotMatch(html, /<a\b[^>]*href="\/articles"/);
        for (const policy of policies)
          assert.ok(html.includes(`href="${policy}"`), `${policy} link`);
      }
      if (path === "/contact") {
        const julian = html.indexOf("Bro. Julian Alberto M. Peña");
        const josh = html.indexOf("Bro. Josh Victor S. Quinao");
        assert.ok(
          julian >= 0 && josh > julian,
          "Julian appears before Josh in membership contacts",
        );
        assert.match(
          html,
          /class="chapter-button membership-facebook" href="https:\/\/www\.facebook\.com\//,
        );
        assert.equal((html.match(/href="tel:\+63\d{10}"/g) ?? []).length, 2);
        assert.equal(
          (
            html
              .match(/class="membership-contacts"[^>]*>.*?<\/ul>/s)?.[0]
              .match(/href="mailto:/g) ?? []
          ).length,
          2,
        );
      }
      if (path === "/events") {
        const { upcoming, pending } = sortChapterEvents(events, manilaDate());
        const marker = html.match(/name="chapter-calendar-upcoming-through" content="([^"]+)"/);
        assert.equal(marker?.[1], upcoming[0]?.iso, "Stale Manila calendar marker");
        assert.equal((html.match(/class="event-card"/g) ?? []).length, upcoming.length);
        const waiting = html.match(/<ul class="events-pending">([\s\S]*?)<\/ul>/)?.[1] ?? "";
        for (const event of pending)
          assert.ok(waiting.includes(`/events/${event.slug}`), event.slug);
      }
      const report = reports.get(path);
      if (report) {
        assert.ok(html.includes(`<h2>${report.label}</h2>`), path);
        assert.ok(
          html.includes(
            `${closingLabel(report)} <strong>${formatMoney(report.totals.closing)}</strong>`,
          ),
          path,
        );
        assert.equal(html.includes("Term in progress, as of"), !!report.as_of, path);
        for (const project of report.projects.filter(live))
          assert.ok(html.includes(`/transparency/${project.event.slug}`), path);
      }
      if (details.includes(path)) {
        for (const project of projects.filter((p) => path === `/transparency/${p.event.slug}`))
          assert.ok(html.includes(`id="${project.id}"`), path);
      }
      if (path === "/transparency" && snapshot.finance.length === 0) {
        assert.match(html, /Financial reports will be published here after chapter review/);
        assert.match(html, /<meta name="robots" content="noindex, follow"/);
      }
      if (hasInstallation && (path === "/" || path === "/events/" + installationEventSlug)) {
        assert.match(html, /<video[^>]*preload="none"/);
        assert.match(html, /id="installation-description"/);
      }
      if (path === "/chapter") assert.doesNotMatch(html, /<video|id="installation-film"/);
      if (path === "/") {
        const style = html.match(/<link rel="stylesheet" href="(\/assets\/[^"/]+\.css)"/)?.[1];
        assert.ok(style, "Homepage has a packaged stylesheet");
        await get(style, 200, /text\/css/, "HEAD");
      }
    }),
  );

  const sitemap = await (await get("/sitemap.xml", 200, /(?:application|text)\/xml/)).text();
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]).sort();
  assert.deepEqual(urls, discovery.map((path) => visitorOrigin + path).sort());
  const robots = await (await get("/robots.txt", 200, /text\/plain/)).text();
  assert.ok(robots.includes(`Sitemap: ${visitorOrigin}/sitemap.xml`));
  const missingPage = await (await get("/page-not-found", 404, /text\/html/)).text();
  await get("/404", 404, /text\/html/);
  assert.match(missingPage, /Naga City Chapter No\. 120/);
  assert.match(missingPage, /href="\/">Back to Home/);
  assert.match(missingPage, /href="\/events">Browse events/);
  const filmRange = await request("/media/installation-highlight.mp4", {
    headers: { Range: "bytes=1000000-1000099" },
    signal: AbortSignal.timeout(12000),
  });
  assert.equal(filmRange.status, 206, "The visitor film must be seekable");
  assert.match(filmRange.headers.get("Content-Range") ?? "", /^bytes 1000000-1000099\/\d+$/);
  assert.equal((await filmRange.arrayBuffer()).byteLength, 100);

  await Promise.all([
    get("/images/chapter-seal.webp", 200, /image\/webp/, "HEAD"),
    get("/images/placeholders/chapter-fellowship.webp", 200, /image\/webp/, "HEAD"),
    ...snapshot.media.map((item) =>
      get(`/images/cms/${item.public_path}`, 200, /image\/webp/, "HEAD"),
    ),
    get("/media/installation-highlight.mp4", 200, /video\/mp4/, "HEAD"),
    ...[
      "/admin",
      "/api/admin/session",
      "/api/auth/session",
      "/oauth/",
      "/_reports/unavailable",
      "/page-not-found",
    ].map(async (path) => {
      const response = await get(path, 404, /text\/html/, "HEAD");
      assert.match(response.headers.get("x-robots-tag") ?? "", /noindex/, path);
    }),
  ]);
  return pages;
}

export async function verifyVisitorPackage(configPath) {
  const config = resolve(configPath);
  const assets = resolve(dirname(config), "public/assets");
  for (const file of await readdir(assets, { recursive: true })) {
    if (!file.endsWith(".js")) continue;
    const code = await readFile(resolve(assets, file), "utf8");
    assert.ok(
      !/\/api\/(admin|auth)\/|postgres(?:ql)?:\/\/|https?:\/\/[\w.-]+\.(supabase\.co|neon\.tech|r2\.cloudflarestorage\.com)\b/i.test(
        code,
      ),
      `Private endpoint in ${file}`,
    );
  }
  const worker = await unstable_dev(resolve(dirname(config), "worker.mjs"), {
    config,
    local: true,
    ip: "127.0.0.1",
    port: 0,
    inspectorPort: 0,
    logLevel: "error",
    experimental: {
      disableExperimentalWarning: true,
      disableDevRegistry: true,
      watch: false,
      showInteractiveDevSession: false,
    },
  });
  try {
    return await verifyVisitor((path, init) => worker.fetch(path, init));
  } finally {
    await worker.stop();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.ok(process.argv[2], "Provide the prepared visitor package configuration path.");
  await verifyVisitorPackage(process.argv[2]);
  console.log("Visitor package passed page, discovery, media and staff isolation checks.");
}
