import type { ComponentProps } from "react";
import { chapterContact, type EventItem } from "../data/public-content.ts";

export const visitorOrigin = "https://nccdemolay.jeyep.workers.dev";

export const chapterPortrait = "/images/placeholders/chapter-gathering-wide.webp";

export const siteName = "Naga City DeMolay Chapter No. 120";

// Public ownership codes from Google Search Console and Bing Webmaster Tools (the "content"
// value of the HTML tag each one offers). A blank code adds no tag.
const siteVerification = {
  "google-site-verification": "BgWetmO4J-eaoQ727i10MCLKVqp2tO1uO-8XkDPpw5I",
  "msvalidate.01": "65FED3B367D663C86FAD2345FF218C99",
};

type HeadMeta = ComponentProps<"meta">;

// The router turns this entry into an escaped JSON-LD script, but its types only describe meta tags.
const searchData = (data: object) =>
  ({ "script:ld+json": { "@context": "https://schema.org", ...data } }) as object as HeadMeta;

export const pageTitle = (title: string) => `${title} · ${siteName}`;

const chapterId = `${visitorOrigin}/#chapter`;
const chapter = {
  "@type": "Organization",
  "@id": chapterId,
  name: "Naga City Chapter No. 120, Order of DeMolay",
  alternateName: ["Naga City DeMolay", siteName],
  url: `${visitorOrigin}/`,
};

export function homeSearchMeta(): HeadMeta[] {
  return [
    ...Object.entries(siteVerification)
      .filter(([, content]) => content)
      .map(([name, content]) => ({ name, content })),
    searchData({
      "@graph": [
        {
          "@type": "WebSite",
          "@id": `${visitorOrigin}/#website`,
          name: siteName,
          alternateName: "Naga City DeMolay",
          url: `${visitorOrigin}/`,
          inLanguage: "en",
          publisher: { "@id": chapterId },
        },
        {
          ...chapter,
          logo: `${visitorOrigin}/images/chapter-seal.webp`,
          address: {
            "@type": "PostalAddress",
            addressLocality: "Naga City",
            addressCountry: "PH",
          },
          sameAs: [chapterContact.facebook],
          sponsor: {
            "@type": "Organization",
            name: "Naga City Masonic Lodge No. 257, F&AM",
          },
        },
      ],
    }),
  ];
}

export function eventSearchData(
  event: Pick<EventItem, "slug" | "title" | "iso" | "time" | "place" | "summary">,
  image?: string,
): HeadMeta {
  // Staff can type the time freely, so only an exact 24-hour time joins the date.
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(event.time) ? `T${event.time}:00+08:00` : "";
  return searchData({
    "@type": "Event",
    name: event.title,
    description: event.summary.replace(/\s+/g, " ").trim(),
    startDate: event.iso + time,
    url: `${visitorOrigin}/events/${event.slug}`,
    location: { "@type": "Place", name: event.place, address: event.place },
    organizer: chapter,
    ...(image && { image: new URL(image, visitorOrigin).href }),
  });
}

export function publicPageHead({
  path,
  title,
  description,
  image = chapterPortrait,
  type = "website",
}: {
  path: string;
  title: string;
  description: string;
  image?: string | undefined;
  type?: "website" | "article";
}): { meta: HeadMeta[]; links: ComponentProps<"link">[] } {
  const url = visitorOrigin + path;
  return {
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:site_name", content: siteName },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: type },
      { property: "og:url", content: url },
      { property: "og:image", content: new URL(image, visitorOrigin).href },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: url }],
  };
}
