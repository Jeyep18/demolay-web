import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import { describeCrash, reportCrash, settledWithin } from "./crash-report.ts";
import { Notice } from "./shared";

const LONGEST_WAIT_TO_LEAVE = 1000;

export function AdminCrash({ error }: { error: unknown }) {
  const [recorded, setRecorded] = useState<boolean>();
  const delivery = useRef<Promise<boolean>>(Promise.resolve(false));
  useEffect(() => {
    delivery.current = reportCrash(describeCrash(error, "screen", window.location));
    void delivery.current.then(setRecorded);
  }, [error]);
  const leave = async (go: () => void) => {
    await settledWithin(delivery.current, LONGEST_WAIT_TO_LEAVE);
    go();
  };
  const goHome = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    const { href } = event.currentTarget;
    void leave(() => window.location.assign(href));
  };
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
          <Button onClick={() => void leave(() => window.location.reload())}>
            Reload this page
          </Button>
          <Button asChild variant="outline">
            <a href="/admin" onClick={goHome}>
              Go to Home
            </a>
          </Button>
        </div>
      </div>
    </main>
  );
}
