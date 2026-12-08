import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { resetTestDatabase, createAppPool, createOwnerPool } from '../helpers/db.js';
import { parseRosterFile } from '../../src/roster/parseRoster.js';
import { previewRoster, commitRoster } from '../../src/roster/importRoster.js';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../fixtures');

const config = loadConfig({
  DATABASE_URL: 'postgres://attendance_app:changeme@localhost:5432/attendance_test',
  SESSION_SECRET: 'test-secret',
  SMTP_HOST: 'smtp.office365.com',
  SMTP_FROM: 'devsingh@nmdc.co.in',
  APP_TIMEZONE: 'Asia/Kolkata',
});

describe('importRoster', () => {
  /** @type {import('pg').Pool} */
  let db;
  /** @type {import('pg').Pool} */
  let owner;
  let adminId;

  beforeAll(async () => {
    await resetTestDatabase();
    db = createAppPool();
    owner = createOwnerPool();
    const user = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('admin@test.local', 'x', 'admin') RETURNING id`
    );
    adminId = user.rows[0].id;
  }, 60000);

  afterAll(async () => {
    await db?.end();
    await owner?.end();
  });

  beforeEach(async () => {
    await owner.query('DELETE FROM audit_log');
    await owner.query('DELETE FROM employees');
  });

  it('preview lists a section change for an existing employee and writes nothing', async () => {
    const civil = await db.query(
      `SELECT s.id FROM sections s JOIN departments d ON d.id = s.department_id
       WHERE d.name = 'Civil' AND s.name = 'Civil'`
    );
    await db.query(
      `INSERT INTO employees (employee_code, name, cadre, section_id)
       VALUES ('E100', 'Alice Smith', 'JO', $1)`,
      [civil.rows[0].id]
    );

    const buffer = readFileSync(join(fixtures, 'roster-good.xlsx'));
    const { rows } = await parseRosterFile(buffer, 'roster-good.xlsx');
    // Force section change for E100
    rows[0].section = 'Civil Office';

    const before = await db.query(`SELECT COUNT(*)::int AS c FROM employees`);
    const preview = await previewRoster(db, rows);
    const after = await db.query(`SELECT COUNT(*)::int AS c FROM employees`);

    expect(preview.changes.some((c) => c.employeeCode === 'E100' && c.field === 'section')).toBe(
      true
    );
    expect(after.rows[0].c).toBe(before.rows[0].c);
  });

  it('commit creates missing departments and sections and applies changes with audit', async () => {
    const civil = await db.query(
      `SELECT s.id FROM sections s JOIN departments d ON d.id = s.department_id
       WHERE d.name = 'Civil' AND s.name = 'Civil'`
    );
    await db.query(
      `INSERT INTO employees (employee_code, name, cadre, section_id)
       VALUES ('E100', 'Alice Old', 'JO', $1)`,
      [civil.rows[0].id]
    );

    const rows = [
      {
        employeeCode: 'E100',
        name: 'Alice Smith',
        cadre: 'JO',
        department: 'Civil',
        section: 'Civil Office',
        defaultShift: '1st',
        defaultWeeklyOffDay: 0,
      },
      {
        employeeCode: 'E999',
        name: 'New Hire',
        cadre: 'Workmen',
        department: 'Brand New Dept',
        section: 'Brand New Section',
        defaultShift: null,
        defaultWeeklyOffDay: null,
      },
    ];

    const result = await commitRoster(db, rows, adminId);
    expect(result.created).toBe(1);
    expect(result.updated).toBe(1);

    const dept = await db.query(`SELECT id FROM departments WHERE name = 'Brand New Dept'`);
    expect(dept.rows).toHaveLength(1);
    const updated = await db.query(
      `SELECT e.name, s.name AS section FROM employees e
       JOIN sections s ON s.id = e.section_id WHERE employee_code = 'E100'`
    );
    expect(updated.rows[0].name).toBe('Alice Smith');
    expect(updated.rows[0].section).toBe('Civil Office');

    const audit = await db.query(`SELECT action, details FROM audit_log WHERE action = 'roster.commit'`);
    expect(audit.rows).toHaveLength(1);
  });

  it('commit with errors returns 422', async () => {
    const app = createApp({
      db,
      config,
      authMiddleware: (req, _res, next) => {
        req.user = { id: adminId, role: 'admin' };
        next();
      },
    });
    const buffer = readFileSync(join(fixtures, 'roster-bad.xlsx'));
    const res = await request(app)
      .post('/api/admin/roster/commit')
      .send({ filename: 'roster-bad.xlsx', contentBase64: buffer.toString('base64') });
    expect(res.status).toBe(422);
    expect(res.body.errors?.length).toBeGreaterThan(0);
  });
});
