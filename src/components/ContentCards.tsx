import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { photos, type EventItem } from "@/data/content";
import { eventStatus, formatDate, formatMoney, type budgetVariance } from "@/lib/finance";
export function EventCard({ event, today }: { event: EventItem; today?: string | undefined }) {
  const photo = photos[event.photoIndices[0]!];
  return (
    <Link to="/events/$slug" params={{ slug: event.slug }} className="event-card">
      {photo && (
        <div className={`event-card-image${photo.width < photo.height ? " is-portrait" : ""}`}>
          <img src={photo.src} alt="" width={photo.width} height={photo.height} loading="lazy" />
        </div>
      )}
      <div className="event-card-copy">
        <p className="chapter-eyebrow">
          {eventStatus(event, today)} · <time dateTime={event.iso}>{formatDate(event.iso)}</time>
        </p>
        <h3>{event.title}</h3>
        <p>{event.summary}</p>
        <span className="card-read">
          {event.state === "completed" ? "Read the recap" : "View event details"}{" "}
          <ArrowUpRight aria-hidden="true" />
        </span>
      </div>
    </Link>
  );
}
export function BudgetStatus({ variance }: { variance: ReturnType<typeof budgetVariance> }) {
  return (
    <span
      className={`budget-status ${variance.over !== null && variance.over > 0 ? "over-budget" : ""}`}
    >
      {variance.label}
      {variance.over !== null
        ? ` · ${formatMoney(Math.abs(variance.over))}${variance.percent === null ? " (percentage unavailable for zero budget)" : ` (${Math.abs(variance.percent).toFixed(1)}%${variance.over < 0 ? " unspent" : ""})`}`
        : ""}
    </span>
  );
}
