// Creates a throwaway database on a real PostgreSQL server (local Docker or CI service only),
// applies the migrations over node-postgres, and creates per-run logins for the group roles.
import { randomBytes } from "node:crypto";
import pg from "pg";
import { applyMigrations } from "../migrate.mjs";

// `migrate: false` leaves the database empty, as a restore target.
export async function createTestDatabase(serverUrl, { migrate = true } = {}) {
  const host = new URL(serverUrl);
  if (!["127.0.0.1", "localhost"].includes(host.hostname))
    throw new Error("Real-Postgres tests run only against a local disposable server.");
  const suffix = randomBytes(4).toString("hex");
  const name = `demolay_test_${suffix}`;
  const password = randomBytes(18).toString("hex");
  const logins = {
    auth: `t_auth_${suffix}`,
    admin: `t_admin_${suffix}`,
    publisher: `t_pub_${suffix}`,
    backup: `t_bak_${suffix}`,
  };
  const server = new pg.Client({ connectionString: serverUrl });
  await server.connect();
  await server.query(`create database ${name}`);
  // Group roles normally come from migration 0001; a brand-new server needs them before the logins.
  await server.query(`do $$ declare r text; begin
    foreach r in array array['app_auth','app_admin','app_publisher','app_backup'] loop
      if not exists(select from pg_roles where rolname = r) then execute format('create role %I nologin', r); end if;
    end loop; end $$`);
  await server.query(`create role ${logins.auth} login password '${password}' in role app_auth`);
  // Group-role settings are not inherited, so the Better Auth login needs its own search_path.
  await server.query(`alter role ${logins.auth} set search_path = auth`);
  await server.query(`create role ${logins.admin} login password '${password}' in role app_admin`);
  await server.query(
    `create role ${logins.publisher} login password '${password}' in role app_publisher`,
  );
  await server.query(
    `create role ${logins.backup} login password '${password}' in role app_backup`,
  );
  await server.end();

  const url = (user) => {
    const u = new URL(serverUrl);
    u.pathname = `/${name}`;
    if (user) {
      u.username = user;
      u.password = password;
    }
    return u.toString();
  };
  const owner = new pg.Client({ connectionString: url() });
  await owner.connect();
  if (migrate) await applyMigrations(owner);
  return {
    owner,
    ownerUrl: url(),
    authUrl: url(logins.auth),
    adminUrl: url(logins.admin),
    publisherUrl: url(logins.publisher),
    backupUrl: url(logins.backup),
    async drop() {
      await owner.end();
      const cleanup = new pg.Client({ connectionString: serverUrl });
      await cleanup.connect();
      await cleanup.query(`drop database if exists ${name} with (force)`);
      for (const login of Object.values(logins))
        await cleanup.query(`drop role if exists ${login}`);
      await cleanup.end();
    },
  };
}
