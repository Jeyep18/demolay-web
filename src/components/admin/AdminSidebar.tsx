import type { ReactNode } from "react";
import {
  Archive,
  CalendarDays,
  Home as HomeIcon,
  Images,
  Landmark,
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
import { Button } from "@/components/ui/button";
import { canOpen, sectionOf, sections, type SectionId } from "./admin-url.ts";
import { AdminLink } from "./navigation";
import type { Session } from "./shared";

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

type SidebarProps = {
  session: Session;
  section: SectionId;
  menu: boolean;
  setMenu: (open: boolean) => void;
  signOutButton: ReactNode;
};

export function AdminSidebar({ session, section, menu, setMenu, signOutButton }: SidebarProps) {
  const here = sectionOf(section);
  return (
    <>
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
        <SectionLinks session={session} section={section} setMenu={setMenu} />
        <div className="admin-sidebar-account">
          <p>
            {session.email}
            <small>{roleText(session)}</small>
          </p>
          {signOutButton}
        </div>
      </aside>
    </>
  );
}

function SectionLinks({
  session,
  section,
  setMenu,
}: Pick<SidebarProps, "session" | "section" | "setMenu">) {
  const allowed = sections.filter((item) => canOpen(item, session));
  return (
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
  );
}
