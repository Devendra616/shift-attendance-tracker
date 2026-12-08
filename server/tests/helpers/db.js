import pg from 'pg';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const { Pool, Client } = pg;
const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(__dirname, '../../migrations');

const OWNER_URL =
  process.env.TEST_DATABASE_OWNER_URL ||
  'postgres://attendance_owner:changeme@localhost:5432/attendance_test';
const APP_URL =
  process.env.TEST_DATABASE_URL ||
  'postgres://attendance_app:changeme@localhost:5432/attendance_test';
const ADMIN_URL =
  process.env.TEST_DATABASE_ADMIN_URL ||
  'postgres://attendance_owner:changeme@localhost:5432/postgres';

export async function resetTestDatabase() {
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`
    SELECT pg_terminate_backend(pid)
    FROM pg_stat_activity
    WHERE datname = 'attendance_test' AND pid <> pg_backend_pid()
  `);
  await admin.query('DROP DATABASE IF EXISTS attendance_test');
  await admin.query('CREATE DATABASE attendance_test OWNER attendance_owner');
  await admin.end();

  const owner = new Client({ connectionString: OWNER_URL });
  await owner.connect();

  await owner.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'attendance_app') THEN
        CREATE ROLE attendance_app LOGIN PASSWORD 'changeme';
      END IF;
    END
    $$;
  `);
  await owner.query('GRANT CONNECT ON DATABASE attendance_test TO attendance_app');

  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const sql = readFileSync(join(migrationsDir, file), 'utf8');
    await owner.query(sql);
  }

  await owner.end();
}

export function createOwnerPool() {
  return new Pool({ connectionString: OWNER_URL });
}

export function createAppPool() {
  return new Pool({ connectionString: APP_URL });
}
