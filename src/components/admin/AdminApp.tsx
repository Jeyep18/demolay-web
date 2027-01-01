import { useState } from "react";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { visitorOrigin } from "@/lib/visitor-site";
import { AdminSection } from "./AdminSection";
import { AdminSidebar } from "./AdminSidebar";
import { DiscardDialog } from "./DiscardDialog";
import { NeonMfaPanel } from "./MfaPanel";
import { GoContext } from "./navigation";
import { Notice, UnsavedContext, apiMessage, useReturnFocus } from "./shared";
import { useAdminPlace } from "./use-admin-place.ts";
import { useSignOut } from "./use-sign-out.ts";
import { useAdminSession } from "./useAdminSession";

export function AdminApp() {
  const admin = useAdminSession();
  const { session, api } = admin;
  const [dirty, setDirty] = useState(false);
  const place = useAdminPlace(admin.entered && !!session, dirty);
  const { search, location, go, leaving, rememberPlace } = place;
  const signOut = useSignOut(admin.signOut, dirty);
  const { signingOut, signOutError, confirmSignOut } = signOut;
  const focus = useReturnFocus();
  const signOutButton = (
    <Button variant="outline" disabled={signingOut} onClick={signOut.request}>
      <LogOut aria-hidden="true" />
      {signingOut ? "Signing out…" : "Sign out"}
    </Button>
  );

  if (!admin.entered || !session)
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
                  That Google account has not been invited. Use the email address an owner invited,
                  or ask an owner for access.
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

  return (
    <GoContext.Provider value={go}>
      <UnsavedContext.Provider value={setDirty}>
        <div className="admin-app admin-layout">
          <a className="admin-skip" href="#admin-main">
            Skip to content
          </a>
          <AdminSidebar
            session={session}
            section={location.section}
            menu={place.menu}
            setMenu={place.setMenu}
            signOutButton={signOutButton}
          />
          <main id="admin-main" className="admin-main">
            <div className="admin-page-body">
              {signOutError && <Notice error>{signOutError}</Notice>}
              {admin.expired && (
                <Notice error>
                  <strong>Your session has ended. Nothing you typed is lost.</strong> Keep this tab
                  open,{" "}
                  <a href="/api/auth/google" target="_blank" rel="noopener">
                    sign in again in a new tab
                  </a>
                  , then come back here and repeat your last action.{" "}
                  <Button variant="outline" onClick={() => void admin.load()}>
                    I have signed in
                  </Button>
                </Notice>
              )}
              <AdminSection session={session} api={api} location={location} />
            </div>
          </main>
          <Dialog open={admin.codeNeeded} onOpenChange={(open) => !open && admin.cancelCode()}>
            <DialogContent {...focus} className="admin-app admin-dialog">
              <DialogTitle>Enter your authenticator code</DialogTitle>
              <DialogDescription>
                {session.aal === "aal2"
                  ? "This action needs a code from the last five minutes. It continues as soon as the code is accepted."
                  : "Finish signing in to continue. Your work is still open behind this message."}
              </DialogDescription>
              <NeonMfaPanel
                api={api}
                compact
                enrolled={session.mfa_enrolled === true}
                verified={() => void admin.verified()}
              />
            </DialogContent>
          </Dialog>
          <DiscardDialog
            open={leaving.status === "blocked"}
            title="Leave without saving?"
            action="Discard changes"
            keep={() => leaving.reset?.()}
            discard={() => leaving.proceed?.()}
          />
          <DiscardDialog
            open={confirmSignOut}
            title="Sign out without saving?"
            action="Discard and sign out"
            keep={signOut.cancel}
            discard={signOut.confirm}
          />
        </div>
      </UnsavedContext.Provider>
    </GoContext.Provider>
  );
}
