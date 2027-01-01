import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { visitorOrigin } from "@/lib/visitor-site";
import { NeonMfaPanel } from "./MfaPanel";
import { Notice, apiMessage, useReturnFocus, type Session } from "./shared";
import type { useAdminSession } from "./useAdminSession";
import type { AdminPlace } from "./use-admin-place.ts";

type Admin = ReturnType<typeof useAdminSession>;

export function AdminGate({
  admin,
  place,
  signOutButton,
  signOutError,
}: {
  admin: Admin;
  place: Pick<AdminPlace, "search" | "rememberPlace">;
  signOutButton: ReactNode;
  signOutError: string;
}) {
  const { search, rememberPlace } = place;
  const { session, api } = admin;
  return (
    <main className="admin-app admin-gate">
      <a href={visitorOrigin} className="admin-brand">
        Naga City Chapter<span>Chapter administration</span>
      </a>
      <div className="admin-gate-content">
        {admin.loading ? (
          <>
            <h1>Checking your session…</h1>
            <p role="status">Connecting securely to the chapter service.</p>
          </>
        ) : session ? (
          <>
            <p className="admin-account">Signed in as {session.email}</p>
            {signOutError && <Notice error>{signOutError}</Notice>}
            <NeonMfaPanel
              api={api}
              enrolled={session.mfa_enrolled === true}
              verified={() => void admin.verified()}
            />
            {signOutButton}
          </>
        ) : (
          <>
            <h1>
              {admin.status === 401 ? "Sign in to administration" : "Administration unavailable"}
            </h1>
            {admin.status === 401 && (search["signin"] === "denied" || search["error"]) && (
              <Notice error>
                That Google account has not been invited. Use the email address an owner invited, or
                ask an owner for access.
              </Notice>
            )}
            {admin.status === 401 && search["signin"] === "failed" && (
              <Notice error>Google sign-in did not finish. Try again.</Notice>
            )}
            <p>
              {admin.offline
                ? "The administration service could not be reached. Check your connection and try again."
                : admin.status === 401
                  ? "Use the Google account an owner invited. You also need a code from your authenticator app."
                  : apiMessage(admin.status || 503)}
            </p>
            {admin.status === 401 ? (
              <Button asChild>
                <a href="/api/auth/google" onClick={rememberPlace}>
                  Continue with Google
                </a>
              </Button>
            ) : (
              <Button onClick={() => void admin.load()}>Try again</Button>
            )}
            <a className="admin-return" href={visitorOrigin}>
              Return to the public website
            </a>
          </>
        )}
      </div>
    </main>
  );
}

export function SessionEnded({ admin }: { admin: Admin }) {
  return (
    <Notice error>
      <strong>Your session has ended. Nothing you typed is lost.</strong> Keep this tab open,{" "}
      <a href="/api/auth/google" target="_blank" rel="noopener">
        sign in again in a new tab
      </a>
      , then come back here and repeat your last action.{" "}
      <Button variant="outline" onClick={() => void admin.load()}>
        I have signed in
      </Button>
    </Notice>
  );
}

export function CodeDialog({ admin, session }: { admin: Admin; session: Session }) {
  const focus = useReturnFocus();
  return (
    <Dialog open={admin.codeNeeded} onOpenChange={(open) => !open && admin.cancelCode()}>
      <DialogContent {...focus} className="admin-app admin-dialog">
        <DialogTitle>Enter your authenticator code</DialogTitle>
        <DialogDescription>
          {session.aal === "aal2"
            ? "This action needs a code from the last five minutes. It continues as soon as the code is accepted."
            : "Finish signing in to continue. Your work is still open behind this message."}
        </DialogDescription>
        <NeonMfaPanel
          api={admin.api}
          compact
          enrolled={session.mfa_enrolled === true}
          verified={() => void admin.verified()}
        />
      </DialogContent>
    </Dialog>
  );
}
