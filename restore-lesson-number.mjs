#!/usr/bin/env node
// restore-lesson-number.mjs — re-add stories.lesson_number via direct Postgres.
// Requires DATABASE_URL or SUPABASE_DB_PASSWORD in .env
//
// Get password: Supabase Dashboard → Project Settings → Database → Database password
// Then add to .env:
//   SUPABASE_DB_PASSWORD=your-password
// Or full URL:
//   DATABASE_URL=postgresql://postgres.umqyjzmfvbejnxncykem:PASSWORD@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "dotenv/config";
import pg from "pg";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SQL_PATH = path.join(ROOT, "seed", "restore-lesson-number.sql");

function connectionString() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const password = process.env.SUPABASE_DB_PASSWORD?.trim();
  if (!password) return null;
  const ref = process.env.SUPABASE_PROJECT_REF ?? "umqyjzmfvbejnxncykem";
  const host =
    process.env.SUPABASE_DB_HOST ??
    `aws-0-ap-southeast-1.pooler.supabase.com`;
  const port = process.env.SUPABASE_DB_PORT ?? "6543";
  const user = process.env.SUPABASE_DB_USER ?? `postgres.${ref}`;
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/postgres`;
}

const url = connectionString();
if (!url) {
  console.error(
    "Missing DATABASE_URL or SUPABASE_DB_PASSWORD in .env\n" +
      "Get the database password from Supabase → Project Settings → Database",
  );
  process.exit(1);
}

const sql = fs.readFileSync(SQL_PATH, "utf8");
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });

try {
  await client.connect();
  await client.query(sql);
  const { rows } = await client.query(
    "SELECT slug, lesson_number, lesson_id FROM stories WHERE lesson_number IS NOT NULL ORDER BY lesson_number",
  );
  console.log("lesson_number column restored.");
  console.log(JSON.stringify(rows, null, 2));
} catch (err) {
  console.error("Failed:", err.message);
  process.exit(1);
} finally {
  await client.end();
}
