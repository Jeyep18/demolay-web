import assert from "node:assert/strict";
import { test } from "node:test";
import { eventSearchData, homeSearchMeta, pageTitle } from "../src/lib/visitor-site.ts";

const event = {
  slug: "service-day",
  title: "Service Day",
  iso: "2027-01-09",
  time: "18:30",
  place: "Naga City",
  summary: "First line.\n\nSecond line.",
};

test("event search data uses Philippine time and never guesses an unclear time", () => {
  const data = (time) => eventSearchData({ ...event, time }, "/images/a.webp")["script:ld+json"];
  assert.equal(data("18:30").startDate, "2027-01-09T18:30:00+08:00");
  for (const time of ["8:00 AM", "25:00", "to be announced"])
    assert.equal(data(time).startDate, "2027-01-09");
  assert.equal(data("18:30").description, "First line. Second line.");
  assert.match(data("18:30").image, /^https:\/\/.+\/images\/a\.webp$/);
});

test("chapter search data contains no personal contact details", () => {
  assert.match(pageTitle("Events"), /DeMolay/);
  const meta = homeSearchMeta();
  assert.doesNotMatch(JSON.stringify(meta), /telephone|"email"|@gmail|\+63/);
  for (const tag of meta) if ("name" in tag) assert.ok(tag.content, "Blank ownership code");
});
