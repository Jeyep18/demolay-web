import { useState, type FormEvent } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { focusFirstError } from "./focus-first-error.ts";
import { AdminLink, BackLink, useGo } from "./navigation";
import {
  ApiError,
  Notice,
  RemoteState,
  StatusLabel,
  TextField,
  errorMessage,
  useRemote,
  useUnsaved,
  type Api,
} from "./shared";

type Capability = "treasurer" | "financial_reviewer";
type Person = {
  id: string;
  email: string;
  role: "owner" | "editor";
  active: boolean;
  capabilities?: Capability[];
  bound?: boolean;
};
const duties: Record<Capability, { name: string; does: string }> = {
  treasurer: { name: "Treasurer", does: "Records money in and out." },
  financial_reviewer: { name: "Financial reviewer", does: "Confirms records and reports." },
};
const roles = {
  editor: { name: "Editor", does: "Writes and edits pages. An owner approves them." },
  owner: {
    name: "Owner",
    does: "Everything: approves pages, manages money and decides who has access.",
  },
};
const dutyKeys = Object.keys(duties) as Capability[];

function access({ role, capabilities = [] }: Person) {
  // Owners can already do everything in Finances.
  if (role === "owner") return roles.owner.name;
  return [roles.editor.name, ...capabilities.map((duty) => duties[duty].name)].join(", ");
}

export function StaffManager({
  api,
  selfId,
  recordId,
}: {
  api: Api;
  selfId: string;
  recordId: string | undefined;
}) {
  const go = useGo();
  const list = useRemote<{ items: Person[] }>(api, "/api/admin/staff");
  const [notice, setNotice] = useState("");
  const people = list.data?.items ?? [];
  const person = people.find((item) => item.id === recordId);
  if (recordId && list.data && (person || recordId === "new"))
    return (
      <PersonForm
        key={recordId}
        api={api}
        people={people}
        person={person}
        self={recordId === selfId}
        done={(text) => {
          setNotice(text);
          list.reload();
          void go({ section: "staff" }, { saved: true });
        }}
      />
    );
  return (
    <section>
      {recordId && <BackLink to={{ section: "staff" }}>Staff</BackLink>}
      <div className="admin-section-heading">
        <h1 tabIndex={-1}>Staff</h1>
        {!recordId && (
          <Button asChild>
            <AdminLink to={{ section: "staff", id: "new" }} onClick={() => setNotice("")}>
              <Plus aria-hidden="true" />
              Add a person
            </AdminLink>
          </Button>
        )}
      </div>
      {notice && !recordId && <Notice>{notice}</Notice>}
      <RemoteState {...list} retry={list.reload} />
      {recordId && list.data && <p>This person could not be found.</p>}
      {!recordId && list.data && (
        <ul className="admin-tasks">
          {people.map((item) => (
            <li key={item.id}>
              <AdminLink to={{ section: "staff", id: item.id }} onClick={() => setNotice("")}>
                <span className="admin-task-text">
                  <strong>
                    {item.email}
                    {item.id === selfId && " (you)"}
                  </strong>
                  <small>{access(item)}</small>
                </span>
                {!item.active ? (
                  <StatusLabel tone="neutral">No access</StatusLabel>
                ) : item.bound ? (
                  <StatusLabel tone="good">Has access</StatusLabel>
                ) : (
                  <StatusLabel tone="waiting">Has not signed in yet</StatusLabel>
                )}
                <ChevronRight size={18} aria-hidden="true" />
              </AdminLink>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PersonForm({
  api,
  people,
  person,
  self,
  done,
}: {
  api: Api;
  people: Person[];
  person: Person | undefined;
  self: boolean;
  done: (notice: string) => void;
}) {
  const before = person?.capabilities ?? [];
  const [email, setEmail] = useState("");
  const [role, setRole] = useState(person?.role ?? "editor");
  const [capabilities, setCapabilities] = useState(before);
  const [emailError, setEmailError] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const dirty =
    !!email.trim() ||
    role !== (person?.role ?? "editor") ||
    dutyKeys.some((duty) => capabilities.includes(duty) !== before.includes(duty));
  useUnsaved(dirty);

  async function run(work: () => Promise<unknown>, success: string) {
    setBusy(true);
    setFailure("");
    try {
      await work();
      done(success);
    } catch (cause) {
      setFailure(
        cause instanceof ApiError && cause.status === 400 && person?.role === "owner"
          ? "Nothing was changed. The chapter needs at least one owner with access."
          : errorMessage(cause),
      );
      setBusy(false);
    }
  }
  const send = (change: Partial<Person>) =>
    api("/api/admin/staff", {
      email: person?.email ?? email.trim(),
      role: person?.role ?? role,
      active: person?.active ?? true,
      capabilities: before,
      ...change,
    });
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const address = email.trim().toLowerCase();
    if (!person) {
      const problem = !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)
        ? "Enter the full email of their Google account."
        : // Saving a known address would silently change that person's access.
          people.some((item) => item.email.toLowerCase() === address)
          ? "This person is already in the list. Open their name there to change their access."
          : "";
      setEmailError(problem);
      if (problem) return focusFirstError(event.currentTarget);
    }
    if (
      self &&
      role !== "owner" &&
      !window.confirm("You will stop being an owner. Only another owner can undo this. Continue?")
    )
      return;
    void run(
      // Duties are not asked for owners, so what was recorded before stays as it was.
      () => send({ role, capabilities: role === "owner" ? before : capabilities }),
      person
        ? `Saved. ${person.email} now has this access: ${access({ ...person, role, capabilities })}.`
        : `${address} can now sign in with Google. No email is sent, so give them this link yourself: ${window.location.origin}/admin`,
    );
  }
  const name = self ? "your own account" : person?.email;
  return (
    <section>
      <BackLink to={{ section: "staff" }}>Staff</BackLink>
      <h1 tabIndex={-1}>{person?.email ?? "Add a person"}</h1>
      {person && !person.active && (
        <p>
          <StatusLabel tone="neutral">No access</StatusLabel>
        </p>
      )}
      {failure && <Notice error>{failure}</Notice>}
      <form className="admin-story-form" noValidate onSubmit={save}>
        <fieldset disabled={busy}>
          {!person && (
            <TextField
              label="Google account email"
              type="email"
              required
              maxLength={254}
              value={email}
              onChange={(value) => {
                setEmail(value);
                setEmailError("");
              }}
              error={emailError || undefined}
            />
          )}
          <div role="radiogroup" aria-labelledby="role-label">
            <p id="role-label" className="admin-label">
              What can they do?
            </p>
            {(["editor", "owner"] as const).map((value) => (
              <label className="admin-check" key={value}>
                <input
                  type="radio"
                  name="role"
                  checked={role === value}
                  onChange={() => setRole(value)}
                />
                <span>
                  <strong>{roles[value].name}</strong>
                  <br />
                  {roles[value].does}
                </span>
              </label>
            ))}
          </div>
          {role === "editor" && (
            <div role="group" aria-labelledby="money-label">
              <p id="money-label" className="admin-label">
                Chapter money (optional)
              </p>
              {dutyKeys.map((duty) => (
                <label className="admin-check" key={duty}>
                  <input
                    type="checkbox"
                    checked={capabilities.includes(duty)}
                    onChange={(event) =>
                      setCapabilities(
                        event.target.checked
                          ? [...capabilities, duty]
                          : capabilities.filter((item) => item !== duty),
                      )
                    }
                  />
                  <span>
                    <strong>{duties[duty].name}</strong>
                    <br />
                    {duties[duty].does}
                  </span>
                </label>
              ))}
              <p className="admin-help">
                Tick both to let one person do the whole job, if Finances → Settings allows it.
              </p>
            </div>
          )}
          <div className="admin-actions admin-finish">
            <Button type="submit" disabled={!!person && !dirty}>
              {busy ? "Saving…" : person ? "Save changes" : "Add person"}
            </Button>
          </div>
        </fieldset>
      </form>
      {person && (
        <>
          {person.bound && !self && (
            <details className="admin-details">
              <summary>They lost their phone or authenticator</summary>
              <p>They are signed out and set up a new authenticator the next time they sign in.</p>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`Reset the authenticator for ${person.email}?`))
                    void run(
                      () => api("/api/admin/staff/reset-mfa", { staffId: person.id }),
                      `Authenticator reset for ${person.email}. They have been signed out.`,
                    );
                }}
              >
                Reset authenticator
              </Button>
            </details>
          )}
          <details className="admin-details">
            <summary>{person.active ? "Stop their access" : "Give access back"}</summary>
            <p>
              {person.active
                ? "They can no longer use the admin. Their past work stays in the records, and you can give access back later."
                : "They can sign in again with the access shown above."}
            </p>
            <Button
              type="button"
              variant={person.active ? "destructive" : "outline"}
              disabled={busy}
              onClick={() => {
                if (person.active && !window.confirm(`Stop access for ${name}?`)) return;
                void run(
                  () => send({ active: !person.active }),
                  person.active
                    ? `${person.email} no longer has access.`
                    : `${person.email} has access again.`,
                );
              }}
            >
              {person.active ? "Stop access" : "Give access back"}
            </Button>
          </details>
        </>
      )}
    </section>
  );
}
