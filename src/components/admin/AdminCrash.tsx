import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { describeCrash, reportCrash } from "./crash-report.ts";
import { Notice } from "./shared";

export function AdminCrash({ error }: { error: unknown }) {
  const [recorded, setRecorded] = useState<boolean>();
  useEffect(() => {
    void reportCrash(describeCrash(error, "screen", window.location)).then(setRecorded);
  }, [error]);
  return (
    <main className="admin-app admin-gate">
      <span className="admin-brand">
        Naga City Chapter<span>Chapter administration</span>
      </span>
      <div className="admin-gate-content">
        <h1>This page stopped working</h1>
        <p>Reload to carry on. Anything you had not saved may be lost.</p>
        {recorded === true && <Notice>The problem was recorded so it can be fixed.</Notice>}
        {recorded === false && (
          <Notice error>
            The problem could not be recorded. Tell an owner what you were doing.
          </Notice>
        )}
        <div className="admin-actions">
          <Button onClick={() => window.location.reload()}>Reload this page</Button>
          <Button asChild variant="outline">
            <a href="/admin">Go to Home</a>
          </Button>
        </div>
      </div>
    </main>
  );
}
