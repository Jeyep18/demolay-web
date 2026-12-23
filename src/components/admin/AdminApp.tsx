import { useCallback, useEffect, useRef, useState } from "react";
import { useBlocker, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Archive,
  CalendarDays,
  Home as HomeIcon,
  Images,
  Landmark,
  LogOut,
  Menu,
  Newspaper,
  ShieldCheck,
  TextCursorInput,
  UserRound,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { visitorOrigin } from "@/lib/visitor-site";
import {
  canOpen,
  parseLocation,
  sectionOf,
  sections,
  toSearch,
  type SectionId,
} from "./admin-url.ts";
import { ContentManager } from "./ContentManager";
import { Home } from "./Home";
import { MediaManager } from "./MediaManager";
import { NeonMfaPanel } from "./MfaPanel";
import { AdminLink, GoContext, type Go } from "./navigation";
import { FinanceManager } from "./finance/FinanceManager";
import { BackupStatus } from "./OwnerTools";
import { StaffManager } from "./Staff";
import { Notice, UnsavedContext, apiMessage, useReturnFocus, type Session } from "./shared";
import { useAdminSession } from "./useAdminSession";

const icons: Record<SectionId, LucideIcon> = {
  home: HomeIcon,
  events: CalendarDays,
  articles: Newspaper,
  history: Landmark,
  officers: UserRound,
  photos: Images,
  "page-text": TextCursorInput,
  finances: Wallet,
  staff: Users,
  policies: ShieldCheck,
  updates: Archive,
};
// The section of a website record that has just been started, which has no id of its own yet.
const startOf = (place: string) =>
  /^([a-z-]+)\/(?:new|home|chapter|contact|history-intro|privacy|cookies|terms)$/.exec(place)?.[1];
const returnKey = "chapter-admin-return";

function roleText({ role, capabilities = [] }: Session) {
  if (role === "owner") return "Owner";
  return [
    "Editor",
    capabilities.includes("treasurer") && "Treasurer",
    capabilities.includes("financial_reviewer") && "Financial reviewer",
  ]
    .filter(Boolean)
    .join(", ");
}

export function AdminApp() {
  const admin = useAdminSession();
  const { session, api } = admin;
  const search = useRouterState({ select: (s) => s.location.search }) as Record<string, unknown>;
  const navigate = useNavigate();
  const location = parseLocation(search);
  const { section, id, step } = location;
  const [menu, setMenu] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");

  const go: Go = useCallback(
    (to, options) =>
      navigate({
        to: "/admin",
        search: toSearch(to) as never,
        ...(options?.saved ? { replace: !options.push, ignoreBlocker: true } : {}),
      }),
    [navigate],
  );
  // Covers the menu, links, Back and Forward. Closing or reloading the tab is covered by useUnsaved.
  const leaving = useBlocker({
    shouldBlockFn: () => dirty,
    withResolver: true,
    enableBeforeUnload: false,
  });

  // Google sign-in always returns to /admin, so the requested place waits in this tab.
  const ready = admin.entered && !!session;
  useEffect(() => {
    if (!ready) return;
    const saved = sessionStorage.getItem(returnKey);
    sessionStorage.removeItem(returnKey);
    if (!saved || section !== "home") return;
    const to = parseLocation(Object.fromEntries(new URLSearchParams(saved)));
    if (to.section !== "home") void go(to, { saved: true });
    // Runs once, when the workspace opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  const rememberPlace = () =>
    sessionStorage.setItem(returnKey, new URLSearchParams(toSearch(location)).toString());

  // Say where the person is now: in the tab title, and to screen readers through the page heading.
  const place = useRef<string>(undefined);
  const placeNow = `${section}/${id ?? ""}${step ? `/${step}` : ""}`;
  useEffect(() => {
    if (!ready) return;
    document.title = `${sectionOf(section).label} · Chapter administration`;
    const before = place.current;
    place.current = placeNow;
    // A first save gives a new record its address without moving the person.
    if (!before || before === placeNow || (startOf(before) === section && !step)) return;
    setMenu(false);
    document.querySelector<HTMLElement>("#admin-main h1")?.focus();
  }, [ready, section, step, placeNow]);

  async function signOut() {
    setConfirmSignOut(false);
    setSigningOut(true);
    setSignOutError("");
    try {
      await admin.signOut();
    } catch {
      setSignOutError("Sign out could not be completed. Try again.");
    } finally {
      setSigningOut(false);
    }
  }
  const focus = useReturnFocus();
  const signOutButton = (
    <Button
      variant="outline"
      disabled={signingOut}
      onClick={() => (dirty ? setConfirmSignOut(true) : void signOut())}
    >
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

  const owner = session.role === "owner";
  const allowed = sections.filter((item) => canOpen(item, session));
  const here = sectionOf(section);
  return (
    <GoContext.Provider value={go}>
      <UnsavedContext.Provider value={setDirty}>
        <div className="admin-app admin-layout">
          <a className="admin-skip" href="#admin-main">
            Skip to content
          </a>
          <header className="admin-mobile-header">
            <span>{here.label}</span>
            <Button
              variant="outline"
              aria-expanded={menu}
              aria-controls="admin-sidebar"
              onClick={() => setMenu(!menu)}
            >
              {menu ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
              Menu
            </Button>
          </header>
          <aside
            id="admin-sidebar"
            className={`admin-sidebar ${menu ? "is-open" : ""}`}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !menu) return;
              setMenu(false);
              document.querySelector<HTMLElement>(".admin-mobile-header button")?.focus();
            }}
          >
            <a href="/" className="admin-brand">
              Naga City Chapter<span>No. 120 · Administration</span>
            </a>
            <nav aria-label="Administration">
              {["", "Website", "Finances", "Owner tools"].map((group) => {
                const items = allowed.filter((item) => item.group === group);
                if (!items.length) return null;
                const labelled = group === "Website" || group === "Owner tools";
                return (
                  <div key={group} className="admin-nav-group">
                    {labelled && <h2 id={`nav-${group}`}>{group}</h2>}
                    <ul {...(labelled ? { "aria-labelledby": `nav-${group}` } : {})}>
                      {items.map((item) => {
                        const Icon = icons[item.id];
                        return (
                          <li key={item.id}>
                            <AdminLink
                              to={{ section: item.id }}
                              aria-current={section === item.id ? "page" : undefined}
                              onClick={() => section === item.id && setMenu(false)}
                            >
                              <Icon size={18} aria-hidden="true" />
                              {item.label}
                            </AdminLink>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </nav>
            <div className="admin-sidebar-account">
              <p>
                {session.email}
                <small>{roleText(session)}</small>
              </p>
              {signOutButton}
            </div>
          </aside>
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
              {!canOpen(here, session) ? (
                <section>
                  <h1 tabIndex={-1}>{here.label}</h1>
                  <p>
                    Your account cannot open this section. Ask an owner if you need access to it.
                  </p>
                  <Button asChild>
                    <AdminLink to={{ section: "home" }}>Go to Home</AdminLink>
                  </Button>
                </section>
              ) : here.kind ? (
                <ContentManager
                  key={section}
                  api={api}
                  kind={here.kind}
                  owner={owner}
                  recordId={id}
                  review={step === "review"}
                />
              ) : (
                <>
                  {section === "home" && <Home api={api} session={session} />}
                  {section === "photos" && <MediaManager api={api} />}
                  {section === "finances" && (
                    <FinanceManager
                      api={api}
                      owner={owner}
                      {...(session.capabilities && { capabilities: session.capabilities })}
                      location={location}
                    />
                  )}
                  {section === "staff" && (
                    <StaffManager api={api} selfId={session.id} recordId={id} />
                  )}
                  {section === "updates" && <BackupStatus api={api} />}
                </>
              )}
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
            keep={() => setConfirmSignOut(false)}
            discard={() => void signOut()}
          />
        </div>
      </UnsavedContext.Provider>
    </GoContext.Provider>
  );
}

function DiscardDialog({
  open,
  title,
  action,
  keep,
  discard,
}: {
  open: boolean;
  title: string;
  action: string;
  keep: () => void;
  discard: () => void;
}) {
  const focus = useReturnFocus();
  return (
    <AlertDialog open={open}>
      <AlertDialogContent {...focus} className="admin-app admin-dialog" onEscapeKeyDown={keep}>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>
          Your latest changes have not been saved and cannot be recovered.
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={keep}>Keep editing</AlertDialogCancel>
          <AlertDialogAction onClick={discard}>{action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
