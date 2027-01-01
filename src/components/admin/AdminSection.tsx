import { Button } from "@/components/ui/button";
import { canOpen, sectionOf, type AdminLocation } from "./admin-url.ts";
import { ContentManager } from "./ContentManager";
import { Home } from "./Home";
import { MediaManager } from "./MediaManager";
import { AdminLink } from "./navigation";
import { FinanceManager } from "./finance/FinanceManager";
import { BackupStatus } from "./OwnerTools";
import { StaffManager } from "./Staff";
import type { Api, Session } from "./shared";

export function AdminSection({
  session,
  api,
  location,
}: {
  session: Session;
  api: Api;
  location: AdminLocation;
}) {
  const { section, id, step } = location;
  const owner = session.role === "owner";
  const here = sectionOf(section);
  if (!canOpen(here, session))
    return (
      <section>
        <h1 tabIndex={-1}>{here.label}</h1>
        <p>Your account cannot open this section. Ask an owner if you need access to it.</p>
        <Button asChild>
          <AdminLink to={{ section: "home" }}>Go to Home</AdminLink>
        </Button>
      </section>
    );
  if (here.kind)
    return (
      <ContentManager
        key={section}
        api={api}
        kind={here.kind}
        owner={owner}
        recordId={id}
        review={step === "review"}
      />
    );
  return (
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
      {section === "staff" && <StaffManager api={api} selfId={session.id} recordId={id} />}
      {section === "updates" && <BackupStatus api={api} />}
    </>
  );
}
