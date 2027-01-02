import { Button } from "@/components/ui/button";
import { type Api, Notice, RemoteState, StatusLabel, useRemote } from "./shared";
import { dateTimeText, nextUpdate } from "./status";
import { useNow } from "./use-now.ts";

type Backup = {
  id: string;
  status: string;
  created_at: string;
  manifest_id: string | null;
  detail: string | null;
};

export function BackupStatus({ api }: { api: Api }) {
  const backups = useRemote<{
    items: Backup[];
    rebuilds: {
      id: number;
      title: string | null;
      reason: string;
      status: string;
      created_at: string;
      completed_at: string | null;
    }[];
  }>(api, "/api/admin/backups");
  const now = useNow();
  const successful = backups.data?.items
    .filter(
      (item) =>
        item.status === "success" || item.status === "succeeded" || item.status === "completed",
    )
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];
  const stale =
    !successful || now - new Date(successful.created_at).getTime() > 30 * 60 * 60 * 1000;
  return (
    <section>
      <div className="admin-section-heading">
        <div>
          <h1 tabIndex={-1}>Website updates and backups</h1>
          <p>
            See whether approved changes reached the website and whether the chapter records were
            backed up.
          </p>
        </div>
        <Button variant="outline" onClick={backups.reload}>
          Refresh status
        </Button>
      </div>
      <RemoteState {...backups} retry={backups.reload} />
      {backups.data && (
        <>
          <h2>Website updates</h2>
          <p>
            The website updates once a day. Next update: {dateTimeText(nextUpdate(new Date(now)))},
            Philippine time. A failed update is tried again automatically.
          </p>
          {backups.data.rebuilds.length === 0 ? (
            <p>No approved updates are waiting or recorded.</p>
          ) : (
            <ul className="admin-updates">
              {backups.data.rebuilds.map((update) => (
                <li key={update.id}>
                  <span>
                    {update.title ?? `Update ${update.id}`}
                    <small>
                      {update.reason === "archive" ? "Removal" : "Change"} approved{" "}
                      {dateTimeText(update.created_at)}
                    </small>
                  </span>
                  {update.status === "success" ? (
                    <StatusLabel tone="good">
                      Website updated {update.completed_at && dateTimeText(update.completed_at)}
                    </StatusLabel>
                  ) : update.status === "failure" ? (
                    <StatusLabel tone="problem">Failed, will retry automatically</StatusLabel>
                  ) : (
                    <StatusLabel tone="waiting">Waiting for the next update</StatusLabel>
                  )}
                </li>
              ))}
            </ul>
          )}
          <h2>Backups</h2>
          <p>A successful backup does not by itself prove that a restore has been tested.</p>
          <Notice error={stale}>
            {successful
              ? `Last successful backup: ${new Date(successful.created_at).toLocaleString()}.`
              : "No successful backup is recorded."}
            {stale &&
              " Backup status is missing or older than 30 hours. Check the backup automation before relying on recovery."}
          </Notice>
          <div className="admin-table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Recorded</th>
                  <th scope="col">Status</th>
                  <th scope="col">Manifest</th>
                </tr>
              </thead>
              <tbody>
                {backups.data.items.map((item) => (
                  <tr key={item.id}>
                    <td>{new Date(item.created_at).toLocaleString()}</td>
                    <td>{item.status}</td>
                    <td>{item.manifest_id || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
