import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/finance";
import {
  Field,
  RemoteState,
  textValue,
  useRemote,
  useReturnFocus,
  type Api,
  type Content,
} from "../shared";

const listOf = (query: string) =>
  `/api/admin/content?kind=event&q=${encodeURIComponent(query)}&page=1`;
const about = (event: Content) => {
  const date = textValue(event.payload["iso"]);
  return [date && formatDate(date), !event.is_approved && "not approved yet"]
    .filter(Boolean)
    .join(" · ");
};

// Chooses the event a Past Master Councilor's record links to, by its title instead of its web address.
export function EventPicker({
  api,
  value,
  onChange,
  error,
}: {
  api: Api;
  value: string;
  onChange: (slug: string) => void;
  error?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Content>();
  return (
    <div className="admin-field" role="group" aria-labelledby="event-label">
      <p id="event-label" className="admin-label">
        Event from the term<span aria-hidden="true"> *</span>
      </p>
      {picked?.slug === value ? (
        <Chosen event={picked} />
      ) : (
        value && <Lookup key={value} api={api} slug={value} />
      )}
      <Button
        type="button"
        id="f-eventSlug"
        variant="outline"
        aria-describedby={error ? "f-eventSlug-error" : "event-hint"}
        onClick={() => setOpen(true)}
      >
        {value ? "Change event" : "Choose event"}
      </Button>
      {error && (
        <p className="admin-field-error" id="f-eventSlug-error">
          {error}
        </p>
      )}
      <p className="admin-help" id="event-hint">
        It must be approved before this can be published.
      </p>
      {open && (
        <EventDialog
          api={api}
          close={() => setOpen(false)}
          pick={(event) => {
            setPicked(event);
            onChange(event.slug);
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}

function Chosen({ event }: { event: Content }) {
  return (
    <p className="admin-chosen">
      <strong>{event.title}</strong> <small>{about(event)}</small>
    </p>
  );
}
function Lookup({ api, slug }: { api: Api; slug: string }) {
  // The list puts an exact address first.
  const found = useRemote<{ items: Content[] }>(api, listOf(slug));
  const event = found.data?.items.find((item) => item.slug === slug);
  if (event) return <Chosen event={event} />;
  return (
    <p className="admin-chosen">
      {found.loading
        ? "Loading the event…"
        : found.error
          ? `The event could not be loaded (${slug}).`
          : `No event uses the address “${slug}” any more. Choose another one.`}
    </p>
  );
}

function EventDialog({
  api,
  close,
  pick,
}: {
  api: Api;
  close: () => void;
  pick: (event: Content) => void;
}) {
  const focus = useReturnFocus();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const list = useRemote<{ items: Content[]; total: number }>(api, listOf(search));
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent {...focus} className="admin-app admin-dialog">
        <DialogTitle>Choose an event</DialogTitle>
        <DialogDescription>Pick one that took place during the term.</DialogDescription>
        <form
          role="search"
          className="admin-search"
          onSubmit={(event) => {
            event.preventDefault();
            // React passes this event on to the page's own form, which must not save now.
            event.stopPropagation();
            setSearch(query.trim());
          }}
        >
          <Field label="Search events">
            {(id) => (
              <Input
                id={id}
                type="search"
                maxLength={100}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  if (!event.target.value) setSearch("");
                }}
              />
            )}
          </Field>
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
        <RemoteState {...list} retry={list.reload} />
        {list.data && (
          <>
            <p role="status" className="admin-help">
              {list.data.total === 0
                ? "Nothing matches."
                : list.data.total > list.data.items.length
                  ? `Showing ${list.data.items.length} of ${list.data.total}. Search to find the others.`
                  : ""}
            </p>
            {list.data.items.length > 0 && (
              <ul className="admin-tasks">
                {list.data.items.map((event) => (
                  <li key={event.id}>
                    <button type="button" onClick={() => pick(event)}>
                      <strong>{event.title}</strong>
                      <small>{about(event)}</small>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
