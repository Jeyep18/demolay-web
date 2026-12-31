import { createFileRoute } from "@tanstack/react-router";
import { AdminCrash } from "@/components/admin/AdminCrash";
import { AdminPage } from "@/components/admin/AdminPage";
import adminCss from "../admin.css?url";

export const Route = createFileRoute("/admin")({
  codeSplitGroupings: [["component", "errorComponent"]],
  head: () => ({
    meta: [
      { title: "Chapter administration · Naga City Chapter" },
      { name: "robots", content: "noindex, nofollow" },
    ],
    links: [{ rel: "stylesheet", href: adminCss }],
  }),
  component: AdminPage,
  errorComponent: AdminCrash,
});
