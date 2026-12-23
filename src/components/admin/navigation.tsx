import {
  createContext,
  useContext,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from "react";
import { adminHref, type AdminLocation } from "./admin-url.ts";

// `saved` moves to a new address after a save: no unsaved-changes question and no extra Back step.
// `push` keeps the Back step, for moving on from a page that has just been saved.
export type Go = (
  to: AdminLocation,
  options?: { saved?: boolean; push?: boolean },
) => Promise<void>;
export const GoContext = createContext<Go>(async () => undefined);
export const useGo = () => useContext(GoContext);

// A real link, so it can be opened in a new tab, copied and reached by keyboard.
export function AdminLink({
  to,
  onClick,
  ...props
}: { to: AdminLocation } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  const go = useGo();
  return (
    <a
      {...props}
      href={adminHref(to)}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          props.target === "_blank" ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        void go(to);
      }}
    />
  );
}

export function BackLink({ to, children }: { to: AdminLocation; children: ReactNode }) {
  return (
    <p className="admin-back">
      <AdminLink to={to}>← {children}</AdminLink>
    </p>
  );
}
