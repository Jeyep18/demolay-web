import { useCallback, useEffect, useRef, useState } from "react";
import { useBlocker, useNavigate, useRouterState } from "@tanstack/react-router";
import { parseLocation, returnPlace, sectionOf, toSearch } from "./admin-url.ts";
import type { Go } from "./navigation";

// The section of a website record that has just been started, which has no id of its own yet.
const startOf = (place: string) =>
  /^([a-z-]+)\/(?:new|home|chapter|contact|history-intro|privacy|cookies|terms)$/.exec(place)?.[1];
const returnKey = "chapter-admin-return";

export type AdminPlace = ReturnType<typeof useAdminPlace>;

export function useAdminPlace(ready: boolean, dirty: boolean) {
  const search = useRouterState({ select: (s) => s.location.search }) as Record<string, unknown>;
  const navigate = useNavigate();
  const location = parseLocation(search);
  const { section, id, step } = location;
  const [menu, setMenu] = useState(false);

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
  useEffect(() => {
    if (!ready) return;
    const saved = sessionStorage.getItem(returnKey);
    sessionStorage.removeItem(returnKey);
    const to = returnPlace(saved, section);
    if (to) void go(to, { saved: true });
  }, [ready, section, go]);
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

  return { search, location, menu, setMenu, go, leaving, rememberPlace };
}
