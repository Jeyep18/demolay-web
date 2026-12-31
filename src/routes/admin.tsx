import { createFileRoute } from "@tanstack/react-router";
import { AdminApp } from "@/components/admin/AdminApp";
import { AdminCrash } from "@/components/admin/AdminCrash";
import { useCrashReports } from "@/components/admin/crash-report";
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

function AdminPage() {
  useCrashReports();
  return <AdminApp />;
}
