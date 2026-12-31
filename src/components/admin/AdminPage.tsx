import { AdminApp } from "./AdminApp";
import { useCrashReports } from "./crash-report.ts";

export function AdminPage() {
  useCrashReports();
  return <AdminApp />;
}
