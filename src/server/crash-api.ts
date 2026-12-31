import { z } from "zod";
import { logAdminCrash } from "./failure-log.ts";
import { boundedJson, json } from "./http.ts";
import type { StaffRoute } from "./staff-auth.ts";

const crashSchema = z
  .object({
    section: z.enum([
      "home",
      "events",
      "articles",
      "history",
      "officers",
      "photos",
      "page-text",
      "finances",
      "staff",
      "policies",
      "updates",
    ]),
    source: z.enum(["screen", "script", "promise"]),
    type: z.string().regex(/^[A-Za-z]{1,40}$/),
    reactError: z.number().int().min(1).max(9999).optional(),
    places: z.array(z.string().regex(/^[\w.-]{1,80}\.js:\d{1,7}:\d{1,7}$/)).max(5),
  })
  .strict();
export type AdminCrashReport = z.infer<typeof crashSchema>;

export const crashRoutes: StaffRoute[] = [
  async ({ path, method, request, token, call }) => {
    if (path !== "/api/admin/crash" || method !== "POST") return undefined;
    const report = crashSchema.parse(await boundedJson(request));
    await call("session_status", token);
    logAdminCrash(report);
    return json({ success: true });
  },
];
