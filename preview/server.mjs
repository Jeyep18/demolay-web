// CHAPTER-LOCAL-PREVIEW: answers every /api request of the admin from an in-memory database.
// The repository's own migrations and request validation run here, so permissions, conflicts and the
// ledger behave as they do on the website. Sign-in, authenticator codes and image conversion are
// stand-ins. src/server/staff-auth.ts, which holds the real connection code, is never loaded.
import { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { applyMigrations } from "../db/migrate.mjs";
import { collect, recordOutcome } from "../scripts/neon-publisher.mjs";
import { contentRoutes } from "../src/server/content-api.ts";
import { crashRoutes } from "../src/server/crash-api.ts";
import { financeRoutes } from "../src/server/finance-api.ts";
import { HttpError, boundedJson, cookiesFrom, json, validMutation } from "../src/server/http.ts";
import { createStorage } from "./images.mjs";
import { people, seed } from "./sample-data.mjs";

export const sampleCode = "123456";
const cookieName = "chapter-preview";
const conditions = ["normal", "slow", "very-slow", "errors", "save-errors"];

// Same answers as dbError in src/server/staff-auth.ts, which cannot be imported here.
const ended = new Set([
  "Staff authentication required",
  "Session expired or revoked",
  "Active staff membership required",
  "Sign-in was not completed",
  "Session idle timeout",
]);
function dbError({ code, message }) {
  if (code === "42501" && ended.has(message)) return new HttpError(401, "Your session has ended.");
  if (code === "42501") return new HttpError(403, "Access denied.");
  if (code === "P0001") return new HttpError(429, "Too many attempts.");
  if (code === "40001" || code === "PT409") return new HttpError(409, "This record changed.");
  if (/^(22023|23514|23503|23505|23502|23P01|22P02|22007|22008)$/.test(code ?? ""))
    return new HttpError(400, "The request was not accepted.");
  return new HttpError(503, "The service is unavailable.");
}

export async function createPreviewApi() {
  const dumps = new Map();
  let db;
  let storage;
  let routes;
  let condition = "normal";
  let dataset = "sample";
  const csrf = new Map();

  const sql = (text, params = []) => db.query(text, params);
  // Runs as the Worker's restricted database role, so a missing permission shows up here too.
  const rawCall = (fn, ...args) =>
    db.transaction(async (tx) => {
      await tx.exec("set local role app_admin");
      const { rows } = await tx.query(
        `select ${fn.includes(".") ? fn : `app.${fn}`}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`,
        args,
      );
      return rows[0]?.r;
    });
  const call = (...args) =>
    rawCall(...args).catch((error) => {
      throw dbError(error);
    });

  async function addPeople() {
    for (const [name, person] of Object.entries(people)) {
      await sql("insert into app.staff(email, role, capabilities) values ($1, $2, $3)", [
        person.email,
        person.role,
        person.capabilities,
      ]);
      await sql(
        `insert into auth."user"(id, name, email, "emailVerified", "twoFactorEnabled") values ($1, $1, $2, true, $3)`,
        [name, person.email, !person.new],
      );
      await sql(
        `insert into auth.account(id, "accountId", "providerId", "userId") values ($1, $2, 'google', $1)`,
        [name, String(Object.keys(people).indexOf(name) + 1)],
      );
      if (!person.new)
        await sql(
          `insert into auth."twoFactor"(id, secret, "backupCodes", "userId", verified) values ($1, 'sample', 'sample', $1, true)`,
          [name],
        );
    }
    // The owner signs in first: the database refuses staff changes while no owner is active.
    await session("owner", false);
  }
  async function verifyMfa(token, name) {
    // The sample code never changes, so the replay guard is cleared before each use.
    await sql("delete from app.totp_step where user_id = $1", [name]);
    return rawCall("record_mfa", token, Math.floor(Date.now() / 30000));
  }
  async function session(name, verified = true) {
    const token = `preview-${name}-${randomUUID()}`;
    await sql(
      `insert into auth.session(id, token, "userId", "expiresAt") values ($1, $1, $2, now() + interval '8 hours')`,
      [token, name],
    );
    await rawCall("begin_session", token);
    if (verified && !people[name].new) await verifyMfa(token, name);
    return token;
  }
  async function publish(ok) {
    await recordOutcome(db, await collect(db), ok, "local-preview");
  }

  async function reset(next = dataset) {
    dataset = next;
    condition = "normal";
    csrf.clear();
    await db?.close();
    if (dumps.has(next)) {
      const saved = dumps.get(next);
      db = new PGlite({ loadDataDir: saved.data });
      storage = saved.storage;
    } else {
      db = new PGlite();
      storage = createStorage();
      await applyMigrations(db);
      await addPeople();
      const [content] = contentRoutes(storage);
      if (next === "sample")
        await seed({
          sql,
          session,
          call: rawCall,
          publish,
          async upload(token, file, alt, caption) {
            const body = new FormData();
            body.set("file", new File([file], "sample.png", { type: "image/png" }));
            body.set("alt", alt);
            body.set("caption", caption);
            body.set("rightsConfirmed", "true");
            const path = "/api/admin/media/upload";
            const request = new Request(`http://preview${path}`, { method: "POST", body });
            const answer = await content({ path, method: "POST", request, token, call: rawCall });
            return answer.json();
          },
        });
      for (const [status, hours] of [
        ["success", 5],
        ["success", 29],
        ["failure", 53],
        ["success", 77],
      ])
        if (next === "sample")
          await sql(
            "select ops.record_backup($1, $2, now() - make_interval(hours => $3), $4, 'Sample result')",
            [randomUUID(), status, hours, status === "success" ? `sample-${hours}` : null],
          );
      await sql("delete from auth.session");
      dumps.set(next, { data: await db.dumpDataDir("none"), storage });
    }
    routes = [...contentRoutes(storage), ...financeRoutes(storage), ...crashRoutes];
  }

  const cookie = (token) =>
    `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax${token ? "" : "; Max-Age=0"}`;
  const withCookie = (response, token) => {
    response.headers.append("Set-Cookie", cookie(token));
    return response;
  };
  const tokenOf = (request) => cookiesFrom(request).find((c) => c.name === cookieName)?.value;
  const nameOf = (token) => Object.keys(people).find((n) => token?.startsWith(`preview-${n}-`));

  // ---- Controls used by the preview bar ----
  async function control(request, url) {
    const token = tokenOf(request);
    if (request.method === "GET")
      return json({ role: nameOf(token) ?? null, condition, dataset, code: sampleCode });
    if (request.headers.get("origin") !== url.origin) throw new HttpError(403, "Not allowed.");
    const { action, value } = z
      .object({ action: z.string(), value: z.string().optional() })
      .strict()
      .parse(await boundedJson(request));
    const where = "where session_id = $1";
    if (action === "role" && Object.hasOwn(people, value))
      return withCookie(json({ reload: true }), await session(value));
    if (action === "signed-out") return withCookie(json({ reload: true }), "");
    if (action === "reset" && ["sample", "empty"].includes(value)) {
      await reset(value);
      return withCookie(json({ reload: true }), await session(nameOf(token) ?? "owner"));
    }
    if (action === "condition" && conditions.includes(value)) {
      condition = value;
      return json({ message: `Service condition: ${value}.` });
    }
    if (action === "expire") {
      await sql(`update auth.session set "createdAt" = now() - interval '9 hours' where id = $1`, [
        token ?? "",
      ]);
      return json({ message: "Session ended. The next request will ask for a new sign-in." });
    }
    if (action === "authenticator") {
      await sql(
        `update app.session_assurance set mfa_verified_at = now() - interval '6 minutes' ${where} and aal = 2`,
        [token ?? ""],
      );
      return json({ message: "The last authenticator check is now 6 minutes old." });
    }
    if (action === "conflict") {
      await sql("update app.content set version = version + 1");
      return json({ message: "Someone else has now changed every website record." });
    }
    if (action === "update") {
      await publish(value !== "failure");
      return json({
        message:
          value === "failure" ? "The website update failed." : "The website update succeeded.",
        refresh: true,
      });
    }
    throw new HttpError(400, "Unknown preview control.");
  }

  const signInPage = () =>
    new Response(
      `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Preview sign-in</title>
<body style="font:16px/1.6 system-ui;max-width:32rem;margin:3rem auto;padding:0 1rem"><h1>Preview sign-in</h1>
<p>This page stands in for Google. Choose a sample person. The authenticator code is always <strong>${sampleCode}</strong>.</p>
<ul>${Object.keys(people)
        .map(
          (n) =>
            `<li style="margin:.75rem 0"><a href="/api/auth/callback/google?as=${n}">${people[n].email}</a>${people[n].new ? " (has no authenticator yet)" : ""}</li>`,
        )
        .join("")}</ul></body></html>`,
      { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
    );

  async function api(request, url) {
    const path = url.pathname;
    const { method } = request;
    const wait = { slow: 2500, "very-slow": 15000 }[condition];
    if (wait) await new Promise((done) => setTimeout(done, wait));
    // The session stays readable, so a broken screen can be told apart from a sign-in problem.
    const failing = condition === "errors" || (condition === "save-errors" && method === "POST");
    if (failing && path.startsWith("/api/admin/") && path !== "/api/admin/session")
      throw new HttpError(503, "Simulated outage.");

    if (path === "/api/auth/google" && method === "GET") return signInPage();
    if (path === "/api/auth/callback/google" && method === "GET") {
      const name = url.searchParams.get("as");
      if (!Object.hasOwn(people, name ?? "")) throw new HttpError(400, "Unknown sample person.");
      return withCookie(
        new Response(null, { status: 303, headers: { Location: "/admin" } }),
        await session(name, false),
      );
    }
    const token = tokenOf(request);
    if (!token) throw new HttpError(401, "Sign in to administer the website.");
    if (method !== "GET" && method !== "POST") throw new HttpError(405, "Not supported.");
    if (method === "POST" && !validMutation(request, url.origin, csrf.get(token)))
      throw new HttpError(403, "This form expired or came from another website.");

    if (path === "/api/admin/session" && method === "GET") {
      const status = await call("session_status", token);
      if (!csrf.has(token)) csrf.set(token, randomUUID() + randomUUID());
      return json({ ...status, backend: "neon", configured: true, csrfToken: csrf.get(token) });
    }
    if (path === "/api/auth/logout" && method === "POST") {
      await call("end_session", token);
      return withCookie(json({ success: true }), "");
    }
    if (path === "/api/auth/mfa/enroll" && method === "POST") {
      if (!(await call("mfa_enrollment_allowed", token)))
        throw new HttpError(409, "An authenticator is already set up.");
      const name = nameOf(token);
      await sql(`delete from auth."twoFactor" where "userId" = $1`, [name]);
      await sql(
        `insert into auth."twoFactor"(id, secret, "backupCodes", "userId", verified) values ($1, 'sample', 'sample', $1, false)`,
        [name],
      );
      return json({
        totpURI: `otpauth://totp/Local%20preview:${name}?secret=SAMPLEPREVIEWKEY&issuer=Local%20preview`,
      });
    }
    if (path === "/api/auth/mfa/verify" && method === "POST") {
      const { code } = z
        .object({ code: z.string().regex(/^\d{6}$/) })
        .strict()
        .parse(await boundedJson(request));
      await call("mfa_attempt", token);
      if (code !== sampleCode) throw new HttpError(400, "That code is incorrect or expired.");
      const name = nameOf(token);
      await sql(`update auth."twoFactor" set verified = true where "userId" = $1`, [name]);
      await sql(`update auth."user" set "twoFactorEnabled" = true where id = $1`, [name]);
      return json(await verifyMfa(token, name));
    }
    if (path === "/api/admin/staff" && method === "GET")
      return json({ items: await call("list_staff", token) });
    if (path === "/api/admin/staff" && method === "POST") {
      const s = z
        .object({
          email: z.email().max(254),
          role: z.enum(["owner", "editor"]),
          active: z.boolean(),
          capabilities: z.array(z.enum(["treasurer", "financial_reviewer"])).max(2),
        })
        .strict()
        .parse(await boundedJson(request));
      return json(await call("save_staff", token, s.email, s.role, s.active, s.capabilities));
    }
    if (path === "/api/admin/staff/reset-mfa" && method === "POST") {
      const { staffId } = z
        .object({ staffId: z.uuid() })
        .strict()
        .parse(await boundedJson(request));
      await call("reset_mfa", token, staffId);
      return json({ success: true });
    }
    for (const route of routes) {
      const response = await route({ request, path, method, token, call });
      if (response) return response;
    }
    throw new HttpError(404, "Not found.");
  }

  await reset("sample");
  return {
    // Every /api and preview-control request is answered here, including unknown ones.
    async handle(request) {
      const url = new URL(request.url);
      try {
        return url.pathname.startsWith("/__preview/")
          ? await control(request, url)
          : await api(request, url);
      } catch (error) {
        if (error instanceof z.ZodError) return json({ error: "Check the form." }, 400);
        const status = Number.isInteger(error?.status) ? error.status : 503;
        if (status === 503 && condition === "normal") console.error("Preview API:", error);
        return json({ error: error?.message ?? "Unavailable." }, status);
      }
    },
    close: () => db.close(),
  };
}
