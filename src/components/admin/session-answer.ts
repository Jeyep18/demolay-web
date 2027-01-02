import type { Session } from "./shared";

export type SessionAnswer = { session: Session } | { refused: number } | "offline";

export async function askForSession(): Promise<SessionAnswer> {
  try {
    const response = await fetch("/api/admin/session", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) return { refused: response.status };
    const session = (await response.json()) as Session | null;
    if (!session?.configured) return { refused: 503 };
    return session.active && session.csrfToken ? { session } : { refused: 403 };
  } catch {
    return "offline";
  }
}
