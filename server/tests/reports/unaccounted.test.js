import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { resetTestDatabase, createAppPool, createOwnerPool } from '../helpers/db.js';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { unaccountedReport } from '../../src/reports/unaccounted.js';
import { setShiftControl } from '../../src/shifts/shiftControl.js';
import { submitRollCall } from '../../src/rollcall/submit.js';
import { setSectionTimekeepers } from '../../src/access/sectionAccess.js';

const config = loadConfig({
  DATABASE_URL: 'postgres://attendance_app:changeme@localhost:5432/attendance_test',
  SESSION_SECRET: 'test-secret',
  SMTP_HOST: 'smtp.office365.com',
  SMTP_FROM: 'devsingh@nmdc.co.in',
  APP_TIMEZONE: 'Asia/Kolkata',
  NODE_ENV: 'test',
});

const DATE = '2026-05-03';
const PRIOR = '2026-05-01';

describe('unaccountedReport', () => {
  /** @type {import('pg').Pool} */
  let db;
  /** @type {import('pg').Pool} */
  let owner;
  let adminUser;
  let tkUser;
  let civilSectionId;
  let civilDeptId;
  let otherSectionId;
  let otherDeptId;
  let alice;
  let bob;
  let carol;
  let inactive;

  beforeAll(async () => {
    await resetTestDatabase();
    db = createAppPool();
    owner = createOwnerPool();

    const civil = await owner.query(
      `SELECT s.id AS section_id, d.id AS department_id
       FROM sections s JOIN departments d ON d.id = s.department_id
       WHERE d.name = 'Civil' AND s.name = 'Civil'`
    );
    civilSectionId = civil.rows[0].section_id;
    civilDeptId = civil.rows[0].department_id;

    const other = await owner.query(
      `SELECT s.id AS section_id, d.id AS department_id
       FROM sections s JOIN departments d ON d.id = s.department_id
       WHERE d.name = 'Electrical Services' AND s.name = 'Electrical Services'`
    );
    otherSectionId = other.rows[0].section_id;
    otherDeptId = other.rows[0].department_id;

    const admin = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('admin@test.local', 'x', 'admin') RETURNING id`
    );
    adminUser = { id: admin.rows[0].id, role: 'admin', email: 'admin@test.local' };
    const tk = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('tk@test.local', 'x', 'timekeeper') RETURNING id`
    );
    tkUser = { id: tk.rows[0].id, role: 'timekeeper', email: 'tk@test.local' };
    await setSectionTimekeepers(db, adminUser, civilSectionId, [tkUser.id]);
  }, 60000);

  afterAll(async () => {
    await db?.end();
    await owner?.end();
  });

  beforeEach(async () => {
    await owner.query('DELETE FROM roll_call_entries');
    await owner.query('DELETE FROM submissions');
    await owner.query('DELETE FROM shift_control');
    await owner.query('DELETE FROM employees');

    const a = await owner.query(
      `INSERT INTO employees (employee_code, name, cadre, section_id, default_shift)
       VALUES ('A1', 'Alice', 'JO', $1, '1st') RETURNING id`,
      [civilSectionId]
    );
    alice = a.rows[0].id;
    const b = await owner.query(
      `INSERT INTO employees (employee_code, name, cadre, section_id, default_shift)
       VALUES ('B1', 'Bob', 'Workmen', $1, '1st') RETURNING id`,
      [civilSectionId]
    );
    bob = b.rows[0].id;
    const c = await owner.query(
      `INSERT INTO employees (employee_code, name, cadre, section_id, default_shift)
       VALUES ('C1', 'Carol', 'Executive', $1, 'General') RETURNING id`,
      [otherSectionId]
    );
    carol = c.rows[0].id;
    const i = await owner.query(
      `INSERT INTO employees (employee_code, name, cadre, section_id, default_shift, active)
       VALUES ('X1', 'Inactive', 'JO', $1, '1st', FALSE) RETURNING id`,
      [civilSectionId]
    );
    inactive = i.rows[0].id;
  });

  it('lists active employees with no entry in any shift that day', async () => {
    const rows = await unaccountedReport(db, { date: DATE });
    const codes = rows.map((r) => r.employeeCode).sort();
    expect(codes).toEqual(['A1', 'B1', 'C1']);
    expect(codes).not.toContain('X1');
  });

  it('excludes inactive employees', async () => {
    const rows = await unaccountedReport(db, { date: DATE });
    expect(rows.find((r) => r.employeeCode === 'X1')).toBeUndefined();
    expect(inactive).toBeTruthy();
  });

  it('a person marked in one shift only is not unaccounted', async () => {
    await setShiftControl(db, adminUser, DATE, '1st', { isOpen: true });
    await submitRollCall(db, {
      user: tkUser,
      sectionId: civilSectionId,
      date: DATE,
      shift: '1st',
      lines: [
        { employeeId: alice, status: 'present' },
        { employeeId: bob, status: 'leave' },
      ],
    });

    const rows = await unaccountedReport(db, { date: DATE });
    const codes = rows.map((r) => r.employeeCode).sort();
    expect(codes).toEqual(['C1']);
    expect(codes).not.toContain('A1');
    expect(codes).not.toContain('B1');
  });

  it('includes lastShift and lastDate from prior entries', async () => {
    await setShiftControl(db, adminUser, PRIOR, '2nd', { isOpen: true });
    await submitRollCall(db, {
      user: tkUser,
      sectionId: civilSectionId,
      date: PRIOR,
      shift: '2nd',
      lines: [
        { employeeId: alice, status: 'present' },
        { employeeId: bob, status: 'present' },
      ],
    });

    const rows = await unaccountedReport(db, { date: DATE });
    const aliceRow = rows.find((r) => r.employeeCode === 'A1');
    expect(aliceRow).toMatchObject({
      name: 'Alice',
      cadre: 'JO',
      department: 'Civil',
      section: 'Civil',
      lastShift: '2nd',
      lastDate: PRIOR,
    });
  });

  it('filters by department and section', async () => {
    const byDept = await unaccountedReport(db, {
      date: DATE,
      departmentId: civilDeptId,
    });
    expect(byDept.map((r) => r.employeeCode).sort()).toEqual(['A1', 'B1']);

    const bySection = await unaccountedReport(db, {
      date: DATE,
      sectionId: otherSectionId,
    });
    expect(bySection.map((r) => r.employeeCode)).toEqual(['C1']);
    expect(otherDeptId).toBeTruthy();
  });

  it('admin can read unaccounted; timekeeper gets 403', async () => {
    function appAs(user) {
      return createApp({
        db,
        config,
        authMiddleware: (req, _res, next) => {
          req.user = user;
          req.csrfToken = 'x';
          next();
        },
      });
    }

    const ok = await request(appAs(adminUser))
      .get('/api/reports/unaccounted')
      .query({ date: DATE });
    expect(ok.status).toBe(200);
    expect(Array.isArray(ok.body.rows)).toBe(true);

    const forbidden = await request(appAs(tkUser))
      .get('/api/reports/unaccounted')
      .query({ date: DATE });
    expect(forbidden.status).toBe(403);
  });
});
