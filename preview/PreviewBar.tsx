import { useEffect, useState } from "react";

type State = { role: string | null; condition: string; dataset: string; code: string };
type Answer = { message?: string; reload?: boolean; refresh?: boolean; error?: string };

const roles: Record<string, string> = {
  owner: "Owner",
  editor: "Editor",
  treasurer: "Treasurer",
  reviewer: "Financial reviewer",
  newcomer: "New member (sets up authenticator)",
};
const conditions: Record<string, string> = {
  normal: "Normal",
  slow: "Slow (2.5 seconds)",
  "very-slow": "Very slow (15 seconds)",
  errors: "Server errors",
  "save-errors": "Server errors when saving",
};
const situations: Record<string, [string, string?]> = {
  "End this session": ["expire"],
  "Make the authenticator check too old": ["authenticator"],
  "Have someone else change every record": ["conflict"],
  "Run the website update: succeeds": ["update", "success"],
  "Run the website update: fails": ["update", "failure"],
  "Start with empty records": ["reset", "empty"],
};

export function PreviewBar() {
  const [state, setState] = useState<State>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () =>
    fetch("/__preview/state")
      .then((response) => response.json())
      .then(setState, () => setMessage("The preview server is not running."));
  useEffect(() => {
    void load();
    // Links to the public website would leave the preview, so they stop here.
    const stay = (event: MouseEvent) => {
      const link = (event.target as Element).closest?.("a");
      if (!link || (link.origin === location.origin && /^\/(admin|api)/.test(link.pathname)))
        return;
      event.preventDefault();
      event.stopPropagation();
      setMessage("That link leads to the public website, which this preview does not open.");
    };
    document.addEventListener("click", stay, true);
    return () => document.removeEventListener("click", stay, true);
  }, []);

  async function run(action: string, value?: string) {
    setBusy(true);
    try {
      const response = await fetch("/__preview/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...(value ? { value } : {}) }),
      });
      const answer = (await response.json()) as Answer;
      setMessage(answer.error ?? answer.message ?? "");
      if (answer.reload) window.location.assign("/admin");
      else await load();
    } catch {
      setMessage("The preview server did not answer.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="preview-bar" aria-label="Local preview controls">
      <p>
        <strong>Local preview</strong> Made-up records. Nothing is saved or sent. Code:{" "}
        <strong>{state?.code}</strong>
      </p>
      <details>
        <summary>Preview controls: {state?.role ? roles[state.role] : "signed out"}</summary>
        <div className="preview-controls">
          <label>
            Use the admin as
            <select
              value={state?.role ?? ""}
              disabled={busy}
              onChange={(event) =>
                void (event.target.value ? run("role", event.target.value) : run("signed-out"))
              }
            >
              <option value="">Signed out</option>
              {Object.entries(roles).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Service
            <select
              value={state?.condition ?? "normal"}
              disabled={busy}
              onChange={(event) => void run("condition", event.target.value)}
            >
              {Object.entries(conditions).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Try a situation
            <select
              value=""
              disabled={busy}
              onChange={(event) => {
                const chosen = situations[event.target.value];
                if (chosen) void run(...chosen);
              }}
            >
              <option value="">Choose…</option>
              {Object.keys(situations).map((label) => (
                <option key={label}>{label}</option>
              ))}
            </select>
          </label>
          <button type="button" disabled={busy} onClick={() => void run("reset", "sample")}>
            Reset sample data
          </button>
        </div>
      </details>
      <p role="status">{message}</p>
    </aside>
  );
}
