import { useRef, useState, type FormEvent } from "react";
import { manilaDate } from "@/lib/chapter-events";
import type { AdminLocation } from "../admin-url.ts";
import { useUnsaved } from "../shared";
import { focusFirstError } from "../focus-first-error.ts";
import { BackLink, financeAt, useFinance } from "./context";
import { RecordEditor } from "./RecordEditor";
import {
  startRecord,
  validateRecord,
  recordSteps,
  type RecordErrors,
  type RecordType,
} from "./record-entry.ts";

const words: Record<RecordType, { title: string; name: string }> = {
  expense: { title: "Record expense", name: "expense" },
  income: { title: "Record income", name: "income" },
  correction: { title: "Correct the balance", name: "correction" },
};

export function RecordForm({
  type,
  from,
  project,
}: {
  type: RecordType;
  from: string | undefined;
  project: string | undefined;
}) {
  const { api, overview, term, openTerm, canRecord, solo, run, finish, counts } = useFinance();
  const correcting = type === "correction";
  const { accounts, blank } = startRecord({
    type,
    overview,
    openTerm,
    counts,
    from,
    project,
    today: manilaDate(),
  });
  const [first] = useState(blank);
  const [form, setForm] = useState(blank);
  const [file, setFile] = useState<File>();
  const [errors, setErrors] = useState<RecordErrors>({});
  // The same key on a retry means the server cannot save the record twice.
  const key = useRef(crypto.randomUUID());
  const [saved, setSaved] = useState(false);
  const dirty =
    !saved &&
    (!!file || (Object.keys(form) as (keyof typeof form)[]).some((k) => form[k] !== first[k]));
  useUnsaved(dirty);
  const set = (field: keyof typeof form) => (value: string) => {
    setForm((old) => ({ ...old, [field]: value }));
    setErrors(({ [field]: _, ...rest }) => rest);
  };
  const { title, name } = words[type];
  const back: AdminLocation = correcting
    ? financeAt({ view: "money", id: "check" })
    : project
      ? financeAt({ view: "projects", id: project })
      : financeAt({ view: "money" });

  if (!canRecord || term?.status !== "open") return <RecordingBlocked title={title} />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { amount, errors: found } = validateRecord({
      type,
      form,
      file,
      startsOn: term!.starts_on,
      today: manilaDate(),
    });
    setErrors(found);
    if (amount === null || Object.keys(found).length > 0) {
      focusFirstError(event.currentTarget);
      return;
    }
    let entryId: string | undefined;
    const steps = recordSteps({
      api,
      type,
      form,
      file,
      solo,
      termId: term!.id,
      amount,
      idempotencyKey: key.current,
      onProjectAdded: (fields) => setForm((old) => ({ ...old, ...fields })),
      onSaved: (id) => {
        entryId = id;
        setSaved(true);
      },
    });
    const outcome = await run(steps, () => ({
      text: solo
        ? "Saved and counted in the balance."
        : "Saved. It counts in the balance once a second person confirms it.",
      next: correcting
        ? { label: "Check the balance again", to: back }
        : {
            label: `Record another ${name === "income" ? "income" : "expense"}`,
            to: financeAt({ view: "money", id: type, ...(project && { project }) }),
          },
    }));
    if (outcome === "done")
      finish(project ? financeAt({ view: "projects", id: project }) : financeAt({ view: "money" }));
    else if (entryId !== undefined) finish(financeAt({ view: "money", id: entryId }));
  }

  return (
    <RecordEditor
      type={type}
      title={title}
      back={{
        to: back,
        label: correcting
          ? "Check the balance"
          : project
            ? "Back to the project"
            : "Money in and out",
      }}
      accounts={accounts}
      fields={{ form, errors, set, file, setFile }}
      submit={submit}
    />
  );
}

function RecordingBlocked({ title }: { title: string }) {
  const { canRecord, term } = useFinance();
  return (
    <>
      <BackLink to={financeAt({ view: "money" })}>Money in and out</BackLink>
      <h1 tabIndex={-1}>{title}</h1>
      <p>
        {!canRecord
          ? "Your account can check records but not add them. An owner can change this under Staff."
          : term
            ? `${term.label} is closed, so nothing can be added to it.`
            : "No term is open yet. An owner starts one under End of term."}
      </p>
    </>
  );
}
