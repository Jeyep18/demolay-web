import type { Session } from "./shared";

// Sensitive actions need a check from the last five minutes. The server decides; this only tells
// "enter a new code" apart from "your role does not allow this". Its own clock is used for both times.
export function authenticatorIsStale(
  session: Pick<Session, "aal" | "mfa_verified_at">,
  response: Pick<Response, "headers">,
) {
  if (session.aal !== "aal2" || !session.mfa_verified_at) return true;
  const serverNow = Date.parse(response.headers.get("date") ?? "") || Date.now();
  return serverNow - Date.parse(session.mfa_verified_at) > 5 * 60_000 - 2_000;
}
