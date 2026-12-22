import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import {
  dimensions,
  inspectImage,
  MAX_FILE_BYTES,
  uploadFields,
} from "../src/server/image-validation.mjs";

function chunk(kind, body) {
  const data = Buffer.concat([Buffer.from(kind), body]);
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  const header = Buffer.alloc(4),
    trailer = Buffer.alloc(4);
  header.writeUInt32BE(body.length);
  trailer.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([header, data, trailer]);
}
function png(width = 2, height = 1, extra = [], pixels = Buffer.alloc(7)) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", header),
    ...extra,
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
function form(data = png()) {
  const f = new FormData();
  f.set("file", new File([data], "untrusted.svg", { type: "text/html" }));
  f.set("alt", "Chapter photograph");
  f.set("caption", "");
  f.set("rightsConfirmed", "true");
  return f;
}
test("signature validation ignores forged MIME/extensions, rejects HTML, SVG, executable bytes and URL strings", () => {
  assert.equal(inspectImage(png()).format, "PNG");
  assert.equal(uploadFields(form()).alt, "Chapter photograph");
  for (const value of [
    '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    "<!doctype html>",
    "MZexecutable",
    "https://example.invalid/photo.jpg",
  ])
    assert.throws(() => inspectImage(Buffer.from(value)), /valid, still/);
  const url = form();
  url.set("file", "https://example.invalid/photo.jpg");
  assert.throws(() => uploadFields(url), /Choose an image/);
});
test("dimension bombs, animation, malformed chunks and oversize files are rejected before decode", () => {
  assert.deepEqual(dimensions(5000, 4000), { width: 5000, height: 4000 });
  for (const size of [
    [0, 1],
    [5001, 4000],
    [20001, 1],
  ])
    assert.throws(() => dimensions(...size));
  assert.throws(() => inspectImage(png(100000, 100000)), /20 million/);
  assert.throws(() => inspectImage(png(2, 1, [chunk("acTL", Buffer.alloc(8))])));
  assert.throws(() => inspectImage(Buffer.concat([png(), Buffer.from("trailing data")])));
  assert.throws(() => inspectImage(png().subarray(0, 40)));
  assert.throws(() => inspectImage(new Uint8Array(MAX_FILE_BYTES + 1)), /5 MiB/);
});
test("rights confirmation, alt/caption length, plain text, duplicate and unexpected fields fail closed", () => {
  for (const [key, value] of [
    ["rightsConfirmed", "false"],
    ["rightsConfirmed", "on"],
    ["alt", " "],
    ["alt", "a".repeat(501)],
    ["caption", "a".repeat(1001)],
    ["alt", "<script>"],
  ]) {
    const f = form();
    f.set(key, value);
    assert.throws(() => uploadFields(f));
  }
  const duplicate = form();
  duplicate.append("alt", "duplicate");
  assert.throws(() => uploadFields(duplicate));
  const id = form();
  id.set("userId", "11111111-1111-4111-8111-111111111111");
  assert.throws(() => uploadFields(id));
});
