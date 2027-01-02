import assert from "node:assert/strict";
import { test } from "node:test";
import { remoteView } from "../src/components/admin/remote.ts";

const api = () => {};
const first = { api, path: "/api/admin/finance", revision: 0 };
const answer = { ...first, data: { balance: 100 }, error: "" };

test("nothing has loaded before the first answer", () => {
  assert.deepEqual(remoteView(undefined, first), {
    data: undefined,
    lastForPath: undefined,
    error: "",
    loading: true,
  });
});

test("an answer shows under the path it was asked for", () => {
  const view = remoteView(answer, first);
  assert.deepEqual(view.data, { balance: 100 });
  assert.equal(view.loading, false);
});

test("another finance term never shows the last term's figures", () => {
  const view = remoteView(answer, { ...first, path: "/api/admin/finance?term=2" });
  assert.equal(view.data, undefined);
  assert.equal(view.lastForPath, undefined);
  assert.equal(view.loading, true);
});

test("refreshing keeps the last answer so typed text stays on screen", () => {
  const view = remoteView(answer, { ...first, revision: 1 });
  assert.equal(view.data, undefined);
  assert.deepEqual(view.lastForPath, { balance: 100 });
  assert.equal(view.loading, true);
});

test("a failed request shows its error and no old figures, and a retry clears the error", () => {
  const failed = { ...first, error: "No connection" };
  assert.deepEqual(remoteView(failed, first), {
    data: undefined,
    lastForPath: undefined,
    error: "No connection",
    loading: false,
  });
  assert.equal(remoteView(failed, { ...first, revision: 1 }).error, "");
});
