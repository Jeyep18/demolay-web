import assert from "node:assert/strict";
import test from "node:test";
import { drill, startDatabase } from "../scripts/restore-drill.mjs";

test("no completed backup never starts a database", async () => {
  let started = false;
  await assert.rejects(
    drill({ drive: { list: async () => [] } }, () => {
      started = true;
    }),
    /checking backup/,
  );
  assert.equal(started, false);
});

test("reject remote Docker before creating a container", async () => {
  const calls = [];
  await assert.rejects(
    startDatabase(async (args) => {
      calls.push(args[0]);
      return "tcp://remote:2375";
    }),
    /Docker/,
  );
  assert.ok(calls.length <= 1);
});

test("refuse wildcard database binding and remove only the newly created ID", async (t) => {
  if (process.env.DOCKER_CONTEXT || process.env.DOCKER_HOST) return t.skip("Docker override");
  const id = "a".repeat(64);
  const calls = [];
  const db = await startDatabase(async (args) => {
    calls.push(args);
    return { context: "unix:///var/run/docker.sock", create: id, port: "0.0.0.0:5432" }[args[0]];
  });
  await assert.rejects(db.connect(), /Unexpected port/);
  await db.remove();
  assert.deepEqual(calls.at(-1), ["rm", "-f", "-v", id]);
  assert.ok(calls.find((args) => args[0] === "create").includes("127.0.0.1::5432"));
});
