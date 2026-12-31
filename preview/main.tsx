// CHAPTER-LOCAL-PREVIEW: the website's own admin screens, with a bar for trying roles and problems.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import {
  Outlet,
  RouterProvider,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { AdminCrash } from "@/components/admin/AdminCrash";
import { AdminPage } from "@/components/admin/AdminPage";
import "@/styles.css";
import "@/home.css";
import "@/public.css";
import "@/admin.css";
import "./preview.css";
import { PreviewBar } from "./PreviewBar";

const root = createRootRoute({
  component: () => (
    <>
      <PreviewBar />
      <Outlet />
    </>
  ),
  notFoundComponent: () => (
    <main className="preview-missing">
      <h1>Not part of this preview</h1>
      <p>Only the chapter admin runs here. Public pages are not included.</p>
      <p>
        <a href="/admin">Open the admin preview</a>
      </p>
    </main>
  ),
});
const admin = createRoute({
  getParentRoute: () => root,
  path: "/admin",
  component: AdminPage,
  errorComponent: AdminCrash,
});
const router = createRouter({ routeTree: root.addChildren([admin]), scrollRestoration: true });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router as never} />
  </StrictMode>,
);
