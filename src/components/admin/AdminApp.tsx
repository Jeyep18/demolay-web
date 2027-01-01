import { useState } from "react";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AdminSection } from "./AdminSection";
import { AdminGate, CodeDialog, SessionEnded } from "./AdminSessionViews";
import { AdminSidebar } from "./AdminSidebar";
import { DiscardDialog } from "./DiscardDialog";
import { GoContext } from "./navigation";
import { Notice, UnsavedContext } from "./shared";
import { useAdminPlace } from "./use-admin-place.ts";
import { useSignOut } from "./use-sign-out.ts";
import { useAdminSession } from "./useAdminSession";

export function AdminApp() {
  const admin = useAdminSession();
  const { session, api } = admin;
  const [dirty, setDirty] = useState(false);
  const place = useAdminPlace(admin.entered && !!session, dirty);
  const { go, leaving, location } = place;
  const signOut = useSignOut(admin.signOut, dirty);
  const { signingOut, signOutError, confirmSignOut } = signOut;
  const signOutButton = (
    <Button variant="outline" disabled={signingOut} onClick={signOut.request}>
      <LogOut aria-hidden="true" />
      {signingOut ? "Signing out…" : "Sign out"}
    </Button>
  );

  if (!admin.entered || !session)
    return (
      <AdminGate
        admin={admin}
        place={place}
        signOutButton={signOutButton}
        signOutError={signOutError}
      />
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
              {admin.expired && <SessionEnded admin={admin} />}
              <AdminSection session={session} api={api} location={location} />
            </div>
          </main>
          <CodeDialog admin={admin} session={session} />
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
