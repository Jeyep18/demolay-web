import snapshot from "./published-content.json" with { type: "json" };
import { upgradeSnapshot } from "../lib/legacy.ts";
import { readPublicSnapshot } from "../lib/public-snapshot.ts";
export {
  chapterContact,
  images,
  virtues,
  historicalPhotos,
  historySources,
} from "./public-content.ts";
import {
  historyTimeline as verifiedHistory,
  historyIntro as verifiedIntro,
} from "./public-content.ts";
export type { Article, EventItem, Photo, StorySection, TimelineEntry } from "./public-content";
export type { FinanceReport } from "../lib/public-snapshot.ts";

const useRemoteMedia =
  (import.meta.env?.["VITE_CMS_REMOTE_MEDIA"] ??
    (typeof process !== "undefined" ? process.env["VITE_CMS_REMOTE_MEDIA"] : "")) === "true";
const storageOrigin = useRemoteMedia
  ? (import.meta.env?.["VITE_SUPABASE_URL"] ??
    (typeof process !== "undefined" ? process.env["VITE_SUPABASE_URL"] : "") ??
    "")
  : "";
// Public descriptions reviewed against the original images. A later editorial edit wins.
const reviewedAlt: Record<string, readonly [original: string, description: string]> = {
  "0587d1db-1149-4b68-b85e-171486341c99": [
    "Avengers Doomsday Poster",
    "Avengers: Doomsday poster with a hooded figure and the film title",
  ],
  "3490eb93-e01b-4105-9333-14aeaac1f74a": [
    "julian garo boto",
    "A chapter officer in a white ceremonial cape sits in a carved chair",
  ],
  "5154c736-7c11-4a1e-8f1f-8fe2980f08b8": [
    "installation",
    "Five officers in ceremonial regalia pose around the lodge dais",
  ],
  "99018d2a-8caf-4ba4-b03d-3eeb77f8dbd9": [
    "three lights",
    "Three officers in ceremonial capes stand beneath the lodge emblem",
  ],
  "ac16729d-694c-4d3c-9c1f-177324c031ad": [
    "installation poster",
    "Installation announcement featuring portraits of five chapter officers",
  ],
  "c628d5c5-9f5e-4a85-bd0d-eb4cf9604f0e": [
    "julian kneel",
    "An officer in a white cape rests both hands on an open book during the installation",
  ],
  "dab9672f-f722-470f-8741-bdac3b062895": [
    "demolay kneel",
    "Members in white barongs line up beside a table with ceremonial lights",
  ],
  "ed1dc360-287b-4272-89cf-4e6afd35f2a7": [
    "julian-installation",
    "Chapter members in black and white capes gather for a group photograph",
  ],
};
const published = readPublicSnapshot(
  upgradeSnapshot({
    ...snapshot,
    media: snapshot.media.map((photo) => {
      const review = reviewedAlt[photo.id];
      return review?.[0] === photo.alt ? { ...photo, alt: review[1] } : photo;
    }),
  }),
  storageOrigin,
);
export const { events, articles, photos, leaders, reports, settings, policies } = published;
export const historyTimeline = published.history.length ? published.history : verifiedHistory;
export const historyIntro = settings["history-intro"]?.body ?? verifiedIntro;
export const reportAsOf =
  typeof published.revision === "string" ? published.revision.slice(0, 10) : "";
