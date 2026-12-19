// Admin database commands. Reads SUPABASE_DB_* from .env.local.
//   npm run db:migrate
//   npm run db:make-admin -- someone@example.com
//   npm run db:payments-key     (lets the web server record payments)
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import pg from "pg";

process.loadEnvFile(new URL("../.env.local", import.meta.url));
const db = new pg.Client({
  host: process.env.SUPABASE_DB_HOST, user: process.env.SUPABASE_DB_USER, password: process.env.SUPABASE_DB_PASSWORD,
  database: "postgres", port: 5432, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 25_000,
});
const [command, arg] = process.argv.slice(2);
await db.connect();
try {
  if (command === "migrate") {
    // Same bookkeeping table as the Supabase CLI, so `supabase db push` can take over later.
    await db.query(`create schema if not exists supabase_migrations;
      create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text)`);
    const done = new Set((await db.query("select version from supabase_migrations.schema_migrations")).rows.map((r) => r.version));
    const dir = new URL("../supabase/migrations/", import.meta.url);
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      const [, version, name] = file.match(/^(\d+)_(.+)\.sql$/);
      if (done.has(version)) continue;
      const sql = readFileSync(new URL(file, dir), "utf8");
      await db.query("begin");
      await db.query(sql);
      await db.query("insert into supabase_migrations.schema_migrations (version, name, statements) values ($1, $2, $3)", [version, name, [sql]]);
      await db.query("commit");
      console.log("applied", file);
    }
    console.log("Database is up to date.");
  } else if (command === "make-admin" && arg) {
    const { rowCount } = await db.query("update public.profiles set role = 'admin' where lower(email) = lower($1)", [arg]);
    console.log(rowCount ? `${arg} is now an admin.` : `No account uses ${arg}. Sign up in the app first.`);
  } else if (command === "payments-key") {
    let token = process.env.PAYMENTS_SERVER_TOKEN;
    if (!token) {
      token = randomBytes(32).toString("hex");
      appendFileSync(new URL("../.env.local", import.meta.url), `PAYMENTS_SERVER_TOKEN=${token}\n`);
    }
    await db.query("insert into private.server_key (id, token_hash) values (1, $1) on conflict (id) do update set token_hash = excluded.token_hash", [createHash("sha256").update(token).digest()]);
    console.log("Payments key is set. Its value is PAYMENTS_SERVER_TOKEN in .env.local.");
  } else {
    console.error("Usage: db.mjs migrate | make-admin <email> | payments-key");
    process.exitCode = 1;
  }
} catch (e) {
  await db.query("rollback").catch(() => {});
  console.error(`Failed: ${e.message}${e.position ? ` (character ${e.position})` : ""}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
