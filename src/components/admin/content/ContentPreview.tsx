import { ArticleBody, EventMetadata, StoryHero, StorySections } from "@/components/ContentStory";
import { payloadSchemas } from "@/lib/cms-schema";
import { eventStatus, formatDate } from "@/lib/finance";
import { Notice, itemsOf, type Content, type Media } from "../shared";
import { pageOf } from "./content-data.ts";
import { photoUrl } from "./photo-upload.ts";

// The saved record in the public page design. Smaller pieces show as they
// will look inside the page they belong to.
export function ContentPreview({
  record,
  media,
}: {
  record: Content;
  media: Media[] | { items: Media[] };
}) {
  const library = itemsOf(media);
  const images = record.media_ids.map((id) => library.find((image) => image.id === id));
  const first = images[0];
  const image = first ? photoUrl(first.id) : undefined;
  const { payload } = record;
  const article = record.kind === "article" ? payloadSchemas.article.safeParse(payload) : null;
  const event = record.kind === "event" ? payloadSchemas.event.safeParse(payload) : null;
  const history = record.kind === "history" ? payloadSchemas.history.safeParse(payload) : null;
  const officer = record.kind === "officer" ? payloadSchemas.officer.safeParse(payload) : null;
  const text = payloadSchemas.settings.safeParse(payload);
  const page = pageOf(record.kind, record.slug);
  const place =
    record.kind === "history"
      ? "It appears in the timeline on the History page."
      : record.kind === "officer"
        ? "It appears under “Past Master Councilors” on the History page, with a link to the event."
        : page
          ? page.where
          : "The website adds its menu and any linked finance report.";
  return (
    <div className="admin-preview">
      <p className="admin-help">Preview of the saved version. {place}</p>
      {images.some((item) => !item) && (
        <Notice error>
          Some selected images could not be loaded. Check the media library before publication.
        </Notice>
      )}
      <div className="chapter-home public-page admin-story-preview">
        {article?.success ? (
          <>
            <StoryHero
              image={image || "/images/chapter-seal.webp"}
              imageAlt={first?.alt || "Chapter seal"}
              eyebrow={`${article.data.kicker} · ${formatDate(article.data.date)}`}
              title={record.title}
              summary={article.data.excerpt}
            />
            <ArticleBody paragraphs={article.data.body} />
          </>
        ) : event?.success ? (
          <>
            <StoryHero
              image={image}
              imageAlt={first?.alt || ""}
              eyebrow={eventStatus(event.data)}
              title={record.title}
              summary={event.data.summary}
            />
            <EventMetadata
              when={`${formatDate(event.data.iso)} · ${event.data.time} PHT`}
              place={event.data.place}
              host={event.data.host}
              lead={event.data.lead}
            />
            <article className="standalone-story story-body">
              <StorySections sections={event.data.sections} />
            </article>
          </>
        ) : (
          <article className="admin-piece">
            {history?.success && (
              <>
                <p>
                  {history.data.year} · {history.data.label}
                </p>
                <h2>{record.title}</h2>
                <p>{history.data.snippet}</p>
              </>
            )}
            {officer?.success && (
              <>
                <p>{officer.data.term}</p>
                <h2>{officer.data.name}</h2>
                <h3>Term report</h3>
                <p>{officer.data.summary}</p>
                <h3>A lesson to carry forward</h3>
                <p>{officer.data.lesson}</p>
              </>
            )}
            {page && text.success && (
              <>
                {page.heading && <h2>{record.title}</h2>}
                {text.data.body.map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </>
            )}
          </article>
        )}
        {(record.kind === "event" || record.kind === "officer") &&
          images.filter((item): item is Media => !!item).length > 0 && (
            <section className="public-section">
              <h2>Photo collection</h2>
              {images.map(
                (item) =>
                  item && (
                    <figure key={item.id}>
                      <img
                        src={photoUrl(item.id)}
                        alt={item.alt}
                        width={item.width}
                        height={item.height}
                      />
                      <figcaption>{item.caption}</figcaption>
                    </figure>
                  ),
              )}
            </section>
          )}
      </div>
    </div>
  );
}
