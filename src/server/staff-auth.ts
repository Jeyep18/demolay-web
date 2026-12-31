// Phase 2 staff authentication for the admin Worker: Better Auth (Google only) on Neon,
// with every assurance decision made by the SQL gate in db/migrations/0003 and 0007.
import { Pool } from "@neondatabase/serverless";
import { betterAuth } from "better-auth";
import { makeSignature, symmetricDecrypt } from "better-auth/crypto";
import { twoFactor } from "better-auth/plugins/two-factor";
import { z } from "zod";
import { staffSchema } from "../lib/cms-schema.ts";
import { logAuthLibrary, logFailure } from "./failure-log.ts";
import { HttpError, boundedJson, cookiesFrom, json, validMutation } from "./http.ts";
import { matchTotpStep } from "./totp.ts";

export type StaffAuthEnv = {
  APP_ORIGIN?: string;
  BETTER_AUTH_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  DATABASE_URL_AUTH?: string;
  DATABASE_URL_ADMIN?: string;
  AUTH_LIMITER?: { limit(input: { key: string }): Promise<{ success: boolean }> };
};
export type WaitUntil = { waitUntil(promise: Promise<unknown>): void };
type Db = {
  query(text: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
  end(): Promise<void>;
};
export type PoolFactory = (connectionString: string) => Db;
// A signed-in staff request that has passed the session, method and CSRF checks.
// Authorisation (role, capability, fresh MFA) stays in the SQL function each route calls.
export type StaffRequest = {
  request: Request;
  path: string;
  method: "GET" | "POST";
  token: string;
  call: (fn: string, ...args: unknown[]) => Promise<unknown>;
};
// Returns undefined when the route does not match, so the next one is tried; unmatched paths end in 404.
export type StaffRoute = (staff: StaffRequest) => Promise<Response | undefined>;

const SESSION_SECONDS = 8 * 60 * 60;
// Workers forbid sharing sockets between requests, so each request opens and closes its own pool.
// Connections open lazily; the user-creation hook needs a second one while Better Auth holds a transaction.
const neonPool: PoolFactory = (connectionString) => new Pool({ connectionString });
const encoder = new TextEncoder();

// Raised only by app.authenticate (0003): the session itself is unusable, so the answer is a new sign-in.
const endedSession = new Set([
  "Staff authentication required",
  "Session expired or revoked",
  "Active staff membership required",
  "Sign-in was not completed",
  "Session idle timeout",
]);

function dbError(error: unknown, operation: string): never {
  const { code, message } = error as { code?: string; message?: string };
  if (code === "42501" && endedSession.has(message ?? ""))
    throw new HttpError(401, "Your session has ended. Sign in again.");
  if (code === "42501")
    throw new HttpError(
      403,
      "Access denied. Sign in again or verify your authenticator.",
      message?.startsWith("permission denied for ") ? { cause: error, operation } : {},
    );
  if (code === "P0001") throw new HttpError(429, "Too many attempts. Wait a minute and try again.");
  // PT409 is the conflict code used by the 0005 finance triggers.
  if (code === "40001" || code === "PT409")
    throw new HttpError(
      409,
      "This record changed. Reload it before saving; keep a copy of your text.",
    );
  if (
    ["22023", "23514", "23503", "23505", "23502", "23P01", "22P02", "22007", "22008"].includes(
      code ?? "",
    )
  )
    throw new HttpError(400, "The request was not accepted. Check the details and try again.");
  throw new HttpError(503, "The service is unavailable. Please try again.", {
    cause: error,
    operation,
  });
}
const equal = (a: string, b: string) => {
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= b.charCodeAt(i) ^ (a.charCodeAt(i) || 0);
  return diff === 0;
};

function createAuth(
  env: Required<Omit<StaffAuthEnv, "AUTH_LIMITER">>,
  origin: string,
  pool: Db,
  onSession: (token: string) => void,
) {
  return betterAuth({
    appName: "Naga City Chapter No. 120",
    baseURL: origin,
    basePath: "/api/auth",
    secret: env.BETTER_AUTH_SECRET,
    database: pool as never,
    trustedOrigins: [origin],
    telemetry: { enabled: false },
    logger: { log: logAuthLibrary },
    onAPIError: { throw: true },
    // The AUTH_LIMITER binding and app.rate_limit replace the in-memory limiter, which is per-isolate on Workers.
    rateLimit: { enabled: false },
    emailAndPassword: { enabled: false },
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        prompt: "select_account",
      },
    },
    // Revocation must take effect at once, so no refresh and no cookie cache.
    session: {
      expiresIn: SESSION_SECONDS,
      disableSessionRefresh: true,
      cookieCache: { enabled: false },
    },
    // No trustedProviders: a matching email never links a second identity.
    account: { accountLinking: { disableImplicitLinking: true } },
    advanced: { cookiePrefix: "demolay" },
    plugins: [twoFactor({ allowPasswordless: true, issuer: "Naga City DeMolay" })],
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const { rows } = await pool.query("select app.can_create_user($1, $2) as ok", [
              user.email,
              user.emailVerified,
            ]);
            if ((rows[0] as { ok?: boolean } | undefined)?.ok !== true) return false;
            return undefined;
          },
        },
      },
      session: { create: { after: async (session) => onSession(session.token) } },
    },
  });
}

const verifySchema = z.object({ code: z.string().regex(/^\d{6}$/) }).strict();
const saveStaffSchema = staffSchema.extend({
  capabilities: z.array(z.enum(["treasurer", "financial_reviewer"])).max(2),
});
const resetSchema = z.object({ staffId: z.string().uuid() }).strict();

const staffRoutes: StaffRoute[] = [
  async ({ path, method, request, token, call }) => {
    if (path === "/api/admin/staff" && method === "GET")
      return json({ items: await call("list_staff", token) });
    if (path === "/api/admin/staff" && method === "POST") {
      const staff = saveStaffSchema.parse(await boundedJson(request));
      return json(
        await call("save_staff", token, staff.email, staff.role, staff.active, staff.capabilities),
      );
    }
    if (path === "/api/admin/staff/reset-mfa" && method === "POST") {
      const { staffId } = resetSchema.parse(await boundedJson(request));
      await call("reset_mfa", token, staffId);
      return json({ success: true });
    }
    return undefined;
  },
];

export async function handleStaffApi(
  request: Request,
  env: StaffAuthEnv,
  ctx?: WaitUntil,
  makePool: PoolFactory = neonPool,
  routes: StaffRoute[] = [],
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const reportFailure = (status: number, error?: unknown) =>
    logFailure({ event: "staff_request_failed", request, status, error });
  const notConfigured = (operation: string, body: { configured?: false; error: string }) => {
    reportFailure(503, new HttpError(503, body.error, { operation }));
    return json(body, 503);
  };
  const {
    APP_ORIGIN,
    BETTER_AUTH_SECRET,
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    DATABASE_URL_AUTH,
    DATABASE_URL_ADMIN,
  } = env;
  if (
    !APP_ORIGIN ||
    !BETTER_AUTH_SECRET ||
    BETTER_AUTH_SECRET.length < 32 ||
    !GOOGLE_CLIENT_ID ||
    !GOOGLE_CLIENT_SECRET ||
    !DATABASE_URL_AUTH ||
    !DATABASE_URL_ADMIN
  )
    return notConfigured("staff_settings", {
      configured: false,
      error: "Administration is not configured. The site owner must complete the secure setup.",
    });
  const config = {
    APP_ORIGIN,
    BETTER_AUTH_SECRET,
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    DATABASE_URL_AUTH,
    DATABASE_URL_ADMIN,
  };
  const origin = new URL(APP_ORIGIN).origin;
  if (url.origin !== origin)
    return json({ error: "This address is not approved for administration." }, 403);
  const secure = url.protocol === "https:";
  if (!secure && !["localhost", "127.0.0.1"].includes(url.hostname))
    return json({ error: "A secure connection is required." }, 403);
  if (secure && !env.AUTH_LIMITER)
    return notConfigured("staff_rate_limiter", {
      error: "Administration security controls are not configured.",
    });
  if (env.AUTH_LIMITER) {
    const address = request.headers.get("CF-Connecting-IP") ?? "local";
    const digest = await crypto.subtle.digest(
      "SHA-256",
      encoder.encode(address + BETTER_AUTH_SECRET),
    );
    const key = [...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, "0")).join("");
    if (!(await env.AUTH_LIMITER.limit({ key })).success)
      return json({ error: "Too many requests. Wait a minute before trying again." }, 429);
  }

  const pools: Db[] = [];
  let authDb: Db | undefined;
  let adminDb: Db | undefined;
  const open = (connection: string) => {
    const pool = makePool(connection);
    pools.push(pool);
    return pool;
  };
  const authPool = () => (authDb ??= open(DATABASE_URL_AUTH));
  // Function names below are constants; only arguments are parameterised.
  const call = async (fn: string, ...args: unknown[]) => {
    try {
      const placeholders = args.map((_, i) => `$${i + 1}`).join(", ");
      const { rows } = await (adminDb ??= open(DATABASE_URL_ADMIN)).query(
        `select ${fn.includes(".") ? fn : `app.${fn}`}(${placeholders}) as r`,
        args,
      );
      return (rows[0] as { r?: unknown } | undefined)?.r;
    } catch (error) {
      dbError(error, fn);
    }
  };

  const cookies = cookiesFrom(request);
  const sessionName = `${secure ? "__Secure-" : ""}demolay.session_token`;
  const csrfName = `${secure ? "__Host-" : ""}demolay-csrf`;
  const pending: string[] = [];
  const setCookie = (name: string, value: string, age: number) =>
    pending.push(
      `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`,
    );
  const clearSession = () => {
    setCookie(sessionName, "", 0);
    setCookie(csrfName, "", 0);
  };
  const done = (response: Response) => {
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "no-store, private");
    for (const value of pending) headers.append("Set-Cookie", value);
    return new Response(response.body, { status: response.status, headers });
  };
  const redirect = (location: string) =>
    done(new Response(null, { status: 303, headers: { Location: location } }));
  // Better Auth signs the cookie as `token.base64(HMAC-SHA256)`; the database remains the authority.
  const sessionToken = async () => {
    const raw = cookies.find((c) => c.name === sessionName)?.value;
    const at = raw?.lastIndexOf(".") ?? -1;
    if (!raw || at < 16) return null;
    const token = raw.slice(0, at);
    return equal(raw.slice(at + 1), await makeSignature(token, BETTER_AUTH_SECRET)) ? token : null;
  };

  try {
    if (path === "/api/auth/google" && request.method === "GET") {
      const auth = createAuth(config, origin, authPool(), () => {});
      const { headers, response } = await auth.api.signInSocial({
        body: {
          provider: "google",
          callbackURL: `${origin}/admin`,
          errorCallbackURL: `${origin}/admin?signin=failed`,
        },
        headers: request.headers,
        returnHeaders: true,
      });
      if (!response?.url)
        throw new HttpError(503, "Google sign-in is unavailable.", { operation: "google_sign_in" });
      for (const value of headers.getSetCookie()) pending.push(value);
      return done(new Response(null, { status: 302, headers: { Location: response.url } }));
    }

    if (path === "/api/auth/callback/google" && request.method === "GET") {
      let created: string | undefined;
      const auth = createAuth(config, origin, authPool(), (token) => (created = token));
      const response = await auth.handler(request);
      // No session means Better Auth refused the sign-in (for example, no invitation); pass its redirect through.
      if (!created) {
        if (response.status >= 500) reportFailure(response.status);
        return done(response);
      }
      try {
        await call("begin_session", created);
      } catch (error) {
        if (error instanceof HttpError && error.cause) reportFailure(error.status, error);
        await call("end_session", created).catch(() => {});
        clearSession();
        return redirect(`${origin}/admin?signin=denied`);
      }
      setCookie(csrfName, crypto.randomUUID() + crypto.randomUUID(), SESSION_SECONDS);
      return done(response);
    }

    // Every other Better Auth route (backup codes, re-enrolment, linking, sign-up, ...) stays unreachable.
    const csrf = cookies.find((c) => c.name === csrfName)?.value;
    const requireStaff = async () => {
      const token = await sessionToken();
      if (!token) throw new HttpError(401, "Sign in to administer the website.");
      const method = request.method;
      if (method !== "GET" && method !== "POST")
        throw new HttpError(405, "This action is not supported.");
      if (method === "POST" && !validMutation(request, origin, csrf))
        throw new HttpError(
          403,
          "This form expired or came from another website. Reload and try again.",
        );
      return { request, path, method, token, call } satisfies StaffRequest;
    };
    const staff = await requireStaff();
    const { token } = staff;

    if (path === "/api/admin/session" && request.method === "GET") {
      const status = (await call("session_status", token)) as Record<string, unknown>;
      const csrfToken = csrf ?? crypto.randomUUID() + crypto.randomUUID();
      if (!csrf) setCookie(csrfName, csrfToken, SESSION_SECONDS);
      return done(json({ ...status, backend: "neon", configured: true, csrfToken }));
    }
    if (path === "/api/auth/logout" && request.method === "POST") {
      await call("end_session", token);
      clearSession();
      return done(json({ success: true }));
    }
    if (path === "/api/auth/mfa/enroll" && request.method === "POST") {
      if (!(await call("mfa_enrollment_allowed", token)))
        throw new HttpError(409, "An authenticator is already set up. Ask an owner to reset it.");
      const auth = createAuth(config, origin, authPool(), () => {});
      // Backup codes are generated by the plugin because the table requires them; they are never shown.
      const enabled = await auth.api.enableTwoFactor({
        body: { method: "totp" },
        headers: request.headers,
      });
      if (!("totpURI" in enabled))
        throw new HttpError(503, "Authenticator setup is unavailable.", {
          operation: "authenticator_setup",
        });
      return done(json({ totpURI: enabled.totpURI }));
    }
    if (path === "/api/auth/mfa/verify" && request.method === "POST") {
      const { code } = verifySchema.parse(await boundedJson(request));
      await call("mfa_attempt", token);
      const { rows } = await authPool().query(
        `select t.id, t.secret, t.verified, t."userId" from auth."twoFactor" t
         join auth.session s on s."userId" = t."userId" where s.token = $1`,
        [token],
      );
      const factor = rows[0] as
        { id: string; secret: string; verified: boolean | null; userId: string } | undefined;
      if (!factor) throw new HttpError(409, "Set up an authenticator first.");
      const secret = await symmetricDecrypt({ key: BETTER_AUTH_SECRET, data: factor.secret });
      const step = await matchTotpStep(secret, code);
      if (step === null) throw new HttpError(400, "That code is incorrect or expired.");
      if (factor.verified !== true)
        await authPool().query(
          `with t as (update auth."twoFactor" set verified = true where id = $1 and verified is not true returning "userId")
           update auth."user" u set "twoFactorEnabled" = true, "updatedAt" = now() from t where u.id = t."userId"`,
          [factor.id],
        );
      return done(json(await call("record_mfa", token, step)));
    }
    for (const route of [...staffRoutes, ...routes]) {
      const response = await route(staff);
      if (response) return done(response);
    }
    throw new HttpError(404, "Not found.");
  } catch (error) {
    if (error instanceof z.ZodError)
      return done(json({ error: "Check the form and try again." }, 400));
    const status = (error as { status?: unknown }).status;
    if (typeof status === "number" && status >= 400 && status < 600) {
      if (status >= 500 || (error instanceof HttpError && error.cause))
        reportFailure(status, error);
      return done(json({ error: (error as Error).message }, status));
    }
    reportFailure(503, error);
    return done(json({ error: "The service is unavailable. Please try again." }, 503));
  } finally {
    const closing = Promise.allSettled(pools.map((pool) => pool.end()));
    if (ctx) ctx.waitUntil(closing);
    else await closing;
  }
}
