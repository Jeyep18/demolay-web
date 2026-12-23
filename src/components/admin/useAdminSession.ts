import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiMessage, type Api, type Session } from "./shared";
import { authenticatorIsStale } from "./authenticator.ts";

// Owns the signed-in session. Once the workspace has opened, a session problem never closes it:
// the screen stays, with everything typed, while the person signs in again or enters a code.
export function useAdminSession() {
  const [session, setSession] = useState<Session>();
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<number>();
  const [offline, setOffline] = useState(false);
  const [expired, setExpired] = useState(false);
  const [entered, setEntered] = useState(false);
  const [asking, setAsking] = useState(false);
  const current = useRef<Session | undefined>(undefined);
  const inside = useRef(false);
  const waiting = useRef<((verified: boolean) => void)[]>([]);

  const load = useCallback(async (): Promise<Session | undefined> => {
    setOffline(false);
    try {
      const response = await fetch("/api/admin/session", {
        credentials: "same-origin",
        cache: "no-store",
      });
      const next = response.ok ? ((await response.json()) as Session) : undefined;
      if (!next?.configured || !next.active || !next.csrfToken) {
        const code = !response.ok ? response.status : next?.configured ? 403 : 503;
        if (inside.current) {
          if (code === 401) setExpired(true);
          return undefined;
        }
        setStatus(code);
        setSession(undefined);
        return undefined;
      }
      current.current = next;
      setSession(next);
      setStatus(undefined);
      setExpired(false);
      if (next.aal === "aal2") {
        inside.current = true;
        setEntered(true);
      }
      return next;
    } catch {
      setOffline(true);
      return undefined;
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  // Signing in again happens in another tab; notice it when the person comes back.
  useEffect(() => {
    if (!expired) return;
    const check = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, [expired, load]);

  const answer = useCallback((verified: boolean) => {
    setAsking(false);
    for (const resolve of waiting.current.splice(0)) resolve(verified);
  }, []);

  const api: Api = useCallback(
    async <T>(path: string, body?: unknown): Promise<T> => {
      const send = () =>
        fetch(path, {
          credentials: "same-origin",
          cache: "no-store",
          ...(body === undefined
            ? {}
            : {
                method: "POST",
                headers: {
                  ...(body instanceof FormData ? {} : { "Content-Type": "application/json" }),
                  "X-CSRF-Token": current.current?.csrfToken ?? "",
                },
                body: body instanceof FormData ? body : JSON.stringify(body),
              }),
        });
      const token = current.current?.csrfToken;
      let response = await send();
      // A refusal changes nothing on the server, so the same request may be sent again once its
      // cause is fixed: a newer sign-in from another tab, or an authenticator check that is too old.
      if (response.status === 403 && !path.startsWith("/api/auth/") && inside.current) {
        const latest = await load();
        if (latest?.aal === "aal2" && body !== undefined && latest.csrfToken !== token)
          response = await send();
        if (response.status === 403 && latest && authenticatorIsStale(latest, response)) {
          setAsking(true);
          const verified = await new Promise<boolean>((resolve) => waiting.current.push(resolve));
          if (!verified)
            throw new ApiError(
              403,
              "Nothing was changed. This action needs a new authenticator code. Try again when you have it.",
            );
          response = await send();
        }
      }
      if (!response.ok) {
        if (response.status === 401) setExpired(true);
        throw new ApiError(response.status, apiMessage(response.status));
      }
      if (response.status === 204) return undefined as T;
      return (await response.json()) as T;
    },
    [load],
  );

  const signOut = useCallback(async () => {
    await api("/api/auth/logout", {});
    inside.current = false;
    current.current = undefined;
    setEntered(false);
    setExpired(false);
    setSession(undefined);
    setStatus(401);
  }, [api]);

  return {
    session,
    loading,
    status,
    offline,
    expired,
    entered,
    api,
    load,
    signOut,
    // Also true when a new sign-in still needs its code: the workspace waits behind the dialog.
    codeNeeded: asking || (entered && !expired && session?.aal !== "aal2"),
    verified: async () => {
      const latest = await load();
      if (latest?.aal === "aal2") answer(true);
    },
    cancelCode: () => answer(false),
  };
}
