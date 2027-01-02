import assert from "node:assert/strict";
import { test } from "node:test";
import { askForSession } from "../src/components/admin/session-answer.ts";

const session = { configured: true, active: true, csrfToken: "token", aal: "aal2" };
const answerTo = async (t, respond) => {
  t.mock.method(globalThis, "fetch", async () => respond());
  return askForSession();
};

for (const aal of ["aal1", "aal2"])
  test(`a complete ${aal} session is handed on unchanged`, async (t) => {
    const given = { ...session, aal };
    assert.deepEqual(await answerTo(t, () => Response.json(given)), { session: given });
  });

for (const [name, body, refused] of [
  ["an unconfigured service", { ...session, configured: false }, 503],
  ["an empty answer", null, 503],
  ["an inactive person", { ...session, active: false }, 403],
  ["a session without its request token", { ...session, csrfToken: undefined }, 403],
])
  test(`${name} is refused with ${refused}`, async (t) => {
    assert.deepEqual(await answerTo(t, () => Response.json(body)), { refused });
  });

for (const status of [401, 403, 500])
  test(`a ${status} answer is refused with its own status`, async (t) => {
    assert.deepEqual(await answerTo(t, () => new Response(null, { status })), { refused: status });
  });

test("no connection and an unreadable answer both count as offline", async (t) => {
  const broken = () => {
    throw new TypeError("no connection");
  };
  assert.equal(await answerTo(t, broken), "offline");
  assert.equal(await answerTo(t, () => new Response("<html>")), "offline");
});
