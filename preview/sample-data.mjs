// Fictional records only. They are created through the same database functions the real admin uses,
// so every sample record is one that staff could really have made.
import { samplePhoto } from "./images.mjs";

export const people = {
  editor: { email: "sample.editor@example.test", role: "editor", capabilities: [] },
  treasurer: {
    email: "sample.treasurer@example.test",
    role: "editor",
    capabilities: ["treasurer"],
  },
  reviewer: {
    email: "sample.reviewer@example.test",
    role: "editor",
    capabilities: ["financial_reviewer"],
  },
  owner: { email: "sample.owner@example.test", role: "owner", capabilities: [] },
  newcomer: { email: "sample.newcomer@example.test", role: "editor", capabilities: [], new: true },
};

const DAY = 86_400_000;
const iso = (date) => date.toISOString().slice(0, 10);
const story = [
  "This is a made-up record for practising with the chapter admin. No real person, place or event is described.",
  "Members met at the sample hall, agreed on the work for the day and thanked everyone who helped.",
];

export async function seed({ sql, session, call, upload, publish }) {
  const now = Date.now();
  const inDays = (days) => iso(new Date(now + days * DAY));
  const as = {};
  for (const name of ["editor", "treasurer", "reviewer", "owner"]) as[name] = await session(name);
  // Sample records arrive faster than one person could type them.
  const unlimited = () => sql("delete from app.quota");

  // ---- Photos ----
  const photos = [];
  for (const [i, [alt, caption]] of [
    ["A drawn sunrise over two green hills", "Sample photo 1"],
    ["A drawn tan landscape with a pale sun", "Sample photo 2"],
    ["A drawn blue evening landscape", "Sample photo 3"],
    [
      "A drawn rose-coloured landscape used to check how a long photo description wraps in the library",
      "Sample photo 4, with a caption long enough to need more than one line on a phone",
    ],
  ].entries())
    photos.push((await upload(as.editor, samplePhoto(i), alt, caption)).id);

  // ---- Website records ----
  const save = async (who, kind, slug, title, payload, media = [], previous) => {
    await unlimited();
    return call(
      "save_content",
      as[who],
      previous?.id ?? null,
      kind,
      slug,
      title,
      JSON.stringify(payload),
      media,
      previous?.version ?? null,
    );
  };
  const act = async (who, record, action, reason = "") => {
    await unlimited();
    return call("transition_content", as[who], record.id, record.version, action, reason);
  };
  const approve = async (record) =>
    act("owner", await act("editor", record, "submit"), "publish", "Checked for the sample data");
  const age = (record, hours) =>
    sql("update app.content set updated_at = now() - make_interval(hours => $2) where id = $1", [
      record.id,
      hours,
    ]);
  const event = (days, extra = {}) => ({
    iso: inDays(days),
    time: "09:00",
    place: "Sample Community Hall",
    state: days < 0 ? "completed" : "planned",
    host: "Sample Chapter",
    lead: "Alex Example",
    summary: "A practice event with fictional details.",
    sections: [{ id: "what-happened", title: "What happened", paragraphs: story }],
    ...extra,
  });
  const article = (days, extra = {}) => ({
    date: inDays(days),
    kicker: "Chapter news",
    excerpt: "A short, fictional introduction to this practice article.",
    body: story,
    ...extra,
  });

  // Live records, enough for more than one page.
  const older = [];
  for (let i = 1; i <= 22; i++) {
    const record = await approve(
      await save(
        "editor",
        "event",
        `sample-service-day-${i}`,
        `Sample service day ${i}`,
        event(-20 - i * 9),
        i % 3 ? [] : [photos[i % 4]],
      ),
    );
    older.push(record);
    await age(record, 24 * (6 + i));
  }
  const installation = await approve(
    await save("owner", "event", "sample-installation", "Sample officer installation", event(-15), [
      photos[2],
      photos[0],
    ]),
  );
  const fellowship = await approve(
    await save("editor", "event", "sample-fellowship", "Sample basketball fellowship", event(-12), [
      photos[1],
    ]),
  );
  const welcome = await approve(
    await save(
      "editor",
      "article",
      "sample-welcome",
      "Welcome to the sample journal",
      article(-30),
    ),
  );
  for (const [slug, title, year] of [
    ["sample-founding", "The sample chapter begins", "1990"],
    ["sample-first-project", "A first sample project", "1996"],
  ])
    await approve(
      await save("owner", "history", slug, title, {
        year,
        label: title,
        snippet: "A fictional milestone for practice.",
        body: story,
      }),
    );
  await approve(
    await save("owner", "officer", "sample-officer", "Jamie Sample", {
      name: "Jamie Sample",
      term: "2025–2026 sample term",
      eventSlug: "sample-installation",
      summary: "Led the fictional chapter through a practice term.",
      lesson: "Clear notes make the next term easier.",
    }),
  );
  for (const slug of ["chapter", "contact", "home", "history-intro"])
    await approve(await save("owner", "settings", slug, `Sample ${slug} text`, { body: story }));
  for (const slug of ["privacy", "cookies", "terms"])
    await approve(await save("owner", "policy", slug, `Sample ${slug} notice`, { body: story }));
  await publish(true);
  for (const [i, record] of [installation, fellowship, welcome].entries())
    await age(record, 30 + i * 20);

  // An update that failed, one still waiting, and one edited again after approval.
  const failed = await approve(
    await save(
      "editor",
      "event",
      "sample-lodge-anniversary",
      "Sample lodge anniversary",
      event(-3),
    ),
  );
  await publish(false);
  await age(failed, 27);
  await age(
    await approve(
      await save("editor", "event", "sample-tree-planting", "Sample tree planting", event(9), [
        photos[3],
      ]),
    ),
    5,
  );
  await age(await act("owner", older[21], "archive", "Duplicate of another sample"), 4);
  await age(
    await save(
      "editor",
      "event",
      "sample-fellowship",
      "Sample basketball fellowship",
      event(-12, { summary: "Corrected summary that has not been approved yet." }),
      [photos[1]],
      fellowship,
    ),
    3,
  );

  // Work in progress.
  await age(
    await save("editor", "event", "sample-coastal-clean-up", "Sample coastal clean-up", event(16)),
    26,
  );
  await age(
    await save(
      "owner",
      "article",
      "sample-long-title",
      "A deliberately long sample article title that shows how the admin handles headings that wrap over several lines on a small phone without hiding the status or the next step",
      article(-1),
    ),
    50,
  );
  await age(
    await act(
      "editor",
      await save(
        "editor",
        "event",
        "sample-reading-day",
        "Sample community reading day",
        event(6),
        [photos[0], photos[1]],
      ),
      "submit",
    ),
    2,
  );
  await age(
    await act(
      "treasurer",
      await save(
        "treasurer",
        "article",
        "sample-thank-you",
        "Thank you, sample sponsors",
        article(0),
      ),
      "submit",
    ),
    20,
  );

  // ---- Finances: one closed term with a report, one open term ----
  const start = new Date(now - 183 * DAY).getUTCFullYear();
  const cents = (pesos) => Math.round(pesos * 100);
  const wallet = await call("fin.save_account", as.owner, null, "GCash", "e_wallet", true);
  const cash = await call("fin.save_account", as.owner, null, "Cash on hand", "cash", true);
  let key = 0;
  const entry = async (who, kind, date, pesos, description, extra = {}) => {
    await unlimited();
    return call(
      "fin.record_entry",
      as[who],
      `sample-entry-key-${String(++key).padStart(6, "0")}`,
      kind,
      date,
      cents(pesos),
      description,
      extra.category ?? null,
      extra.account ?? wallet.id,
      extra.project ?? null,
      null,
      null,
      null,
    );
  };
  const verify = (record, decision = "verified", reason = null) =>
    call("fin.review_entry", as.reviewer, record.id, decision, reason);

  const first = await call(
    "fin.open_term",
    as.owner,
    `${start - 1}–${start} sample term`,
    `${start - 1}-07-01`,
    cents(12500),
  );
  await verify(
    await entry("treasurer", "dues", `${start - 1}-08-10`, 8400, "Sample membership dues"),
  );
  await verify(
    await entry("treasurer", "expense", `${start}-02-14`, 3150.75, "Sample venue rental", {
      category: "Venue",
    }),
  );
  const balance = await call(
    "fin.record_reconciliation",
    as.treasurer,
    first.id,
    wallet.id,
    `${start}-06-30`,
    cents(12500 + 8400 - 3150.75),
    "Matches the sample statement",
  );
  await call("fin.review_reconciliation", as.reviewer, balance.id);
  await call("fin.close_term", as.owner, first.id, `${start}-06-30`);
  const report = await call("fin.prepare_report", as.treasurer, first.id, null);
  await call("fin.approve_report", as.reviewer, report.id);
  // The report is confirmed on its own, so the other sample updates keep their states.
  await sql("select ops.record_report_publication($1, 'published', 'sample')", [report.id]);
  await sql(
    "update ops.publication_job set status = 'success', completed_at = now() where record_id = $1",
    [report.id],
  );
  await call("fin.prepare_report", as.treasurer, first.id, "Corrected a sample description");

  const term = await call(
    "fin.open_term",
    as.owner,
    `${start}–${start + 1} sample term`,
    `${start}-07-01`,
    null,
  );
  const recent = (days) => {
    const date = inDays(-days);
    return date < `${start}-07-01` ? `${start}-07-01` : date;
  };
  const project = await call(
    "fin.save_project",
    as.treasurer,
    null,
    term.id,
    "Sample coastal clean-up",
    null,
    "Prepared by the sample service committee",
  );
  await call(
    "fin.propose_budget",
    as.treasurer,
    project.id,
    cents(25000),
    "Supplies and transport",
  );
  await verify(
    await entry("treasurer", "sponsor", recent(40), 1234567.89, "Large sample sponsorship", {
      category: "Sponsorship",
    }),
  );
  await verify(
    await entry("treasurer", "expense", recent(30), 987654.32, "Large sample equipment purchase", {
      category: "Equipment",
    }),
  );
  await verify(
    await entry("treasurer", "expense", recent(20), 450, "Sample entry without a receipt"),
    "rejected",
    "Receipt does not match the amount",
  );
  await entry("treasurer", "expense", recent(6), 2750.5, "Sample gloves and sacks", {
    category: "Supplies",
    project: project.id,
    account: cash.id,
  });
  await entry("treasurer", "fundraising", recent(4), 18300, "Sample bake sale");
  await entry("owner", "donation", recent(2), 5000, "Sample alumni donation");
  await call(
    "fin.record_reconciliation",
    as.treasurer,
    term.id,
    wallet.id,
    inDays(0),
    cents(12500 + 8400 - 3150.75 + 1234567.89 - 987654.32 - 100),
    "Sample statement is ₱100.00 lower than the ledger",
  );
  // The chapter chose to let one trusted person record and confirm.
  await call("fin.set_independent_review", as.owner, false);
  await unlimited();
}
