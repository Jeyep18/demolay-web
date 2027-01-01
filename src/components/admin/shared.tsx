import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Tone } from "./status";

export type Session = {
  configured: boolean;
  id: string;
  email: string;
  role: "owner" | "editor";
  active: boolean;
  aal: string;
  csrfToken: string;
  mfa_enrolled?: boolean;
  mfa_verified_at?: string | null;
  capabilities?: string[];
};
export type Api = <T>(path: string, body?: unknown) => Promise<T>;
export type Kind = "event" | "article" | "history" | "officer" | "settings" | "policy";
export type Content = {
  id: string;
  kind: Kind;
  slug: string;
  title: string;
  payload: Record<string, unknown>;
  media_ids: string[];
  version: number;
  status: "draft" | "submitted" | "published" | "archived";
  updated_at: string;
  // About the public copy, which can differ from this working copy.
  was_published?: boolean;
  is_approved?: boolean;
  update_state?: "waiting" | "failed" | "done" | null;
  mine?: boolean;
};
export type Media = {
  id: string;
  alt: string;
  caption: string;
  width: number;
  height: number;
  status: string;
};
export const UnsavedContext = createContext<(dirty: boolean) => void>(() => undefined);

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function errorMessage(error: unknown) {
  if (error instanceof ApiError) return error.message;
  return "The request could not be completed. Check your connection and try again.";
}

export function apiMessage(status: number) {
  if (status === 401) return "Your session has expired. Sign in again to continue.";
  if (status === 403)
    return "Your account is not allowed to do this. Ask an owner if you need access.";
  if (status === 404) return "This record could not be found. It may have a mistyped address.";
  if (status === 409)
    return "This record changed or conflicts with another record. Reload it before saving; keep a copy of your unsaved text.";
  if (status === 413)
    return "This image is too large. Choose an image under 5 MiB and 20 megapixels.";
  if (status === 429) return "Too many requests. Wait a moment and try again.";
  if (status === 503)
    return "Administration is not configured or is temporarily unavailable. Contact the chapter owner and try again later.";
  if (status === 400 || status === 422)
    return "Some fields could not be accepted. Check required fields, dates, amounts and references, then try again.";
  return "The server could not complete this request. Try again later.";
}

export function itemsOf<T>(data: T[] | { items: T[] }): T[] {
  return Array.isArray(data) ? data : data.items;
}
export function textValue(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}
export function useRemote<T>(api: Api, path: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError("");
    setData(undefined);
    api<T>(path)
      .then((result) => {
        if (current) setData(result);
      })
      .catch((cause: unknown) => {
        if (current) setError(errorMessage(cause));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [api, path, revision]);
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  return { data, error, loading, reload };
}

export function useUnsaved(dirty: boolean) {
  const setDirty = useContext(UnsavedContext);
  useEffect(() => {
    setDirty(dirty);
    return () => setDirty(false);
  }, [dirty, setDirty]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}

// Our dialogs open without a Radix trigger, so they have to be told where the focus came from.
export function useReturnFocus() {
  const opener = useRef<Element>(null);
  return {
    onOpenAutoFocus: () => {
      opener.current = document.activeElement;
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      if (opener.current instanceof HTMLElement) opener.current.focus();
    },
  };
}

export function Notice({ error, children }: { error?: boolean; children: ReactNode }) {
  return (
    <div
      className={error ? "admin-notice admin-notice-error" : "admin-notice"}
      role={error ? "alert" : "status"}
    >
      {children}
    </div>
  );
}
// Always words, with colour as a second cue.
export function StatusLabel({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`admin-status is-${tone}`}>{children}</span>;
}
export function RemoteState({
  loading,
  error,
  retry,
}: {
  loading: boolean;
  error: string;
  retry: () => void;
}) {
  return loading ? (
    <p role="status">Loading chapter records…</p>
  ) : error ? (
    <Notice error>
      {error}{" "}
      <Button type="button" variant="outline" onClick={retry}>
        Try again
      </Button>
    </Notice>
  ) : null;
}
export function Field({
  id: givenId,
  label,
  required,
  hint,
  error,
  children,
}: {
  // Only needed when something else, such as an error summary, links to the control.
  id?: string;
  label: string;
  required?: boolean;
  hint?: string;
  error?: string | undefined;
  // The second argument links the control to its error message.
  children: (
    id: string,
    state: { "aria-invalid"?: true; "aria-describedby"?: string },
  ) => ReactNode;
}) {
  const ownId = useId();
  const id = givenId ?? ownId;
  const described = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(" ");
  return (
    <div className="admin-field">
      <label htmlFor={id}>
        {label}
        {required && <span aria-hidden="true"> *</span>}
      </label>
      {children(id, {
        ...(error && { "aria-invalid": true }),
        ...(described && { "aria-describedby": described }),
      })}
      {error && (
        <p className="admin-field-error" id={`${id}-error`}>
          {error}
        </p>
      )}
      {hint && (
        <p className="admin-help" id={`${id}-hint`}>
          {hint}
        </p>
      )}
    </div>
  );
}
export function TextField({
  id: givenId,
  label,
  value,
  onChange,
  required = false,
  type = "text",
  hint,
  error,
  inputMode,
  maxLength = 500,
}: {
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  type?: string;
  hint?: string;
  error?: string | undefined;
  inputMode?: "decimal" | "numeric";
  maxLength?: number;
}) {
  return (
    <Field
      label={label}
      required={required}
      error={error}
      {...(hint ? { hint } : {})}
      {...(givenId ? { id: givenId } : {})}
    >
      {(id, state) => (
        <Input
          id={id}
          {...state}
          inputMode={inputMode}
          type={type}
          value={value}
          required={required}
          maxLength={maxLength}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}
