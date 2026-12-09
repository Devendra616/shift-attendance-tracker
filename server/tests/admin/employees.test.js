import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { resetTestDatabase, createAppPool, createOwnerPool } from '../helpers/db.js';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { moveEmployee, createEmployee } from '../../src/admin/employees.js';
import { CSRF_HEADER } from '../../src/auth/sessions.js';

const config = loadConfig({
  DATABASE_URL: 'postgres://attendance_app:changeme@localhost:5432/attendance_test',
  SESSION_SECRET: 'test-secret',
  SMTP_HOST: 'smtp.office365.com',
  SMTP_FROM: 'devsingh@nmdc.co.in',
  APP_TIMEZONE: 'Asia/Kolkata',
  NODE_ENV: 'test',
});

const TEST_CSRF = 'test-csrf';

describe('admin employees', () => {
  /** @type {import('pg').Pool} */
  let db;
  /** @type {import('pg').Pool} */
  let owner;
  let adminUser;
  let tkUser;
  let sectionA;
  let sectionB;
  let departmentId;
  let empId;

  beforeAll(async () => {
    await resetTestDatabase();
    db = createAppPool();
    owner = createOwnerPool();

    const a = await owner.query(
      `SELECT s.id, s.department_id FROM sections s
       JOIN departments d ON d.id = s.department_id
       WHERE d.name = 'Civil' AND s.name = 'Civil'`
    );
    sectionA = a.rows[0].id;
    departmentId = a.rows[0].department_id;
    const b = await owner.query(
      `SELECT s.id FROM sections s JOIN departments d ON d.id = s.department_id
       WHERE d.name = 'Civil' AND s.name = 'Civil Office'`
    );
    sectionB = b.rows[0].id;

    const admin = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('admin@test.local', 'x', 'admin') RETURNING id`
    );
    adminUser = { id: admin.rows[0].id, role: 'admin' };
    const tk = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('tk@test.local', 'x', 'timekeeper') RETURNING id`
    );
    tkUser = { id: tk.rows[0].id, role: 'timekeeper' };
  }, 60000);

  afterAll(async () => {
    await db?.end();
    await owner?.end();
  });

  beforeEach(async () => {
    await owner.query('DELETE FROM roll_call_entries');
    await owner.query('DELETE FROM submissions');
    await owner.query('DELETE FROM employees');

    const emp = await createEmployee(db, adminUser, {
      employeeCode: 'E100',
      name: 'Alice',
      cadre: 'JO',
      sectionId: sectionA,
      defaultShift: '1st',
    });
    empId = emp.id;

    const sub = await owner.query(
      `INSERT INTO submissions (entry_date, shift, section_id, submitted_by, via)
       VALUES ('2026-03-01', '1st', $1, $2, 'admin') RETURNING id`,
      [sectionA, adminUser.id]
    );
    await owner.query(
      `INSERT INTO roll_call_entries (
         submission_id, entry_date, shift, employee_id, status,
         snapshot_department_id, snapshot_section_id, snapshot_cadre, entered_by
       ) VALUES ($1,'2026-03-01','1st',$2,'present',$3,$4,'JO',$5)`,
      [sub.rows[0].id, empId, departmentId, sectionA, adminUser.id]
    );
  });

  function appAs(user) {
    return createApp({
      db,
      config,
      authMiddleware: (req, _res, next) => {
        req.user = user;
        req.csrfToken = TEST_CSRF;
        next();
      },
    });
  }

  it("moveEmployee changes today's roster but past entries keep snapshot section", async () => {
    await moveEmployee(db, adminUser, empId, sectionB, 'loan to office');

    const emp = await db.query(`SELECT section_id FROM employees WHERE id = $1`, [empId]);
    expect(emp.rows[0].section_id).toBe(sectionB);

    const snap = await db.query(
      `SELECT snapshot_section_id FROM roll_call_entries WHERE employee_id = $1`,
      [empId]
    );
    expect(snap.rows[0].snapshot_section_id).toBe(sectionA);
  });

  it('moveEmployee is admin only', async () => {
    const res = await request(appAs(tkUser))
      .post(`/api/admin/employees/${empId}/move`)
      .set(CSRF_HEADER, TEST_CSRF)
      .send({ toSectionId: sectionB });
    expect(res.status).toBe(403);
    const emp = await db.query(`SELECT section_id FROM employees WHERE id = $1`, [empId]);
    expect(emp.rows[0].section_id).toBe(sectionA);
  });
});
