import type { RefObject } from "react";
import { Button } from "@/components/ui/button";
import { contentAt } from "../admin-url.ts";
import { AdminLink } from "../navigation";
import { Notice, type Content } from "../shared";
import { words, type FormError } from "./content-data.ts";

export function StoryProblems({
  summary,
  errors,
  failure,
  changedRecord,
  reload,
}: {
  summary: RefObject<HTMLDivElement | null>;
  errors: FormError[];
  failure: string;
  changedRecord: Content | null;
  reload: () => void;
}) {
  return (
    <div ref={summary} tabIndex={-1} className="admin-summary">
      {errors.length > 0 && <ErrorList errors={errors} />}
      {failure && (
        <Notice error>
          <strong>Not saved. Your text is still here.</strong> {failure}
        </Notice>
      )}
      {changedRecord && <Conflict record={changedRecord} reload={reload} />}
    </div>
  );
}

function ErrorList({ errors }: { errors: FormError[] }) {
  return (
    <Notice error>
      <strong>
        Not saved yet. {errors.length === 1 ? "One thing needs" : `${errors.length} things need`}{" "}
        your attention:
      </strong>
      <ul>
        {errors.map((e) => (
          <li key={e.field}>
            <a
              href={`#f-${e.field}`}
              onClick={(event) => {
                event.preventDefault();
                const target = document.getElementById(`f-${e.field}`);
                target?.focus();
                target?.scrollIntoView({ block: "center" });
              }}
            >
              {e.message}
            </a>
          </li>
        ))}
      </ul>
    </Notice>
  );
}

function Conflict({ record, reload }: { record: Content; reload: () => void }) {
  return (
    <Notice error>
      <strong>
        Not saved. Someone else changed this {words[record.kind].name} after you opened it.
      </strong>{" "}
      Your text is still here.{" "}
      <AdminLink to={contentAt(record, true)} target="_blank" rel="noopener">
        Open their version in a new tab
      </AdminLink>
      , copy what you need from yours, then{" "}
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          if (window.confirm("Replace the text on this page with the newer version?")) reload();
        }}
      >
        Load their version here
      </Button>
    </Notice>
  );
}
