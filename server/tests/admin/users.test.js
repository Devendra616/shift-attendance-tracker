import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { resetTestDatabase, createAppPool, createOwnerPool } from '../helpers/db.js';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createFakeMailer } from '../../src/auth/mailer.js';
import { hashPassword, verifyPassword } from '../../src/auth/passwords.js';
import {
  listUsers,
  assignTimekeeper,
  unassignTimekeeper,
} from '../../src/admin/users.js';
import { setShiftControl } from '../../src/shifts/shiftControl.js';
import { submitRollCall } from '../../src/rollcall/submit.js';
import { getTracker } from '../../src/admin/tracker.js';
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
const DATE = '2026-04-03';

describe('admin user management', () => {
  /** @type {import('pg').Pool} */
  let db;
  /** @type {import('pg').Pool} */
  let owner;
  let adminUser;
  let mgmtUser;
  let tkUser;
  let sectionId;
  let sectionB;
  let mailer;
  let empId;
  let empB;

  beforeAll(async () => {
    await resetTestDatabase();
    db = createAppPool();
    owner = createOwnerPool();

    const civil = await owner.query(
      `SELECT s.id FROM sections s JOIN departments d ON d.id = s.department_id
       WHERE d.name = 'Civil' AND s.name = 'Civil'`
    );
    sectionId = civil.rows[0].id;
    const office = await owner.query(
      `SELECT s.id FROM sections s JOIN departments d ON d.id = s.department_id
       WHERE d.name = 'Civil' AND s.name = 'Civil Office'`
    );
    sectionB = office.rows[0].id;

    const admin = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('admin@test.local', 'x', 'admin') RETURNING id`
    );
    adminUser = { id: admin.rows[0].id, role: 'admin' };
    const mgmt = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('mgmt@test.local', 'x', 'management') RETURNING id`
    );
    mgmtUser = { id: mgmt.rows[0].id, role: 'management' };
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
    await owner.query('DELETE FROM timekeeper_sections');
    await owner.query('DELETE FROM sessions');
    await owner.query('DELETE FROM audit_log');
    await owner.query(`DELETE FROM users WHERE email NOT IN ('admin@test.local', 'mgmt@test.local', 'tk@test.local')`);
    await owner.query('DELETE FROM employees');
    await owner.query('DELETE FROM shift_control');

    const emp = await owner.query(
      `INSERT INTO employees (employee_code, name, cadre, section_id, default_shift, active)
       VALUES ('TK01', 'Tina Keeper', 'JO', $1, '1st', TRUE) RETURNING id`,
      [sectionId]
    );
    empId = emp.rows[0].id;
    const b = await owner.query(
      `INSERT INTO employees (employee_code, name, cadre, section_id, default_shift)
       VALUES ('B1', 'Bob', 'Workmen', $1, '1st') RETURNING id`,
      [sectionId]
    );
    empB = b.rows[0].id;

    mailer = createFakeMailer();
  });

  function appAs(user) {
    return createApp({
      db,
      config,
      mailer,
      authMiddleware: (req, _res, next) => {
        req.user = user;
        req.csrfToken = TEST_CSRF;
        next();
      },
    });
  }

  it('listUsers returns role, active flag, linked employee and sections', async () => {
    const { userId } = await assignTimekeeper(db, adminUser, mailer, {
      employeeId: empId,
      email: 'tina@test.local',
      sectionIds: [sectionId, sectionB],
    });
    const users = await listUsers(db);
    const tina = users.find((u) => u.id === userId);
    expect(tina).toMatchObject({
      email: 'tina@test.local',
      role: 'timekeeper',
      active: true,
      employeeCode: 'TK01',
      employeeName: 'Tina Keeper',
    });
    expect(tina.sections.map((s) => s.id).sort()).toEqual([sectionId, sectionB].sort());

    const res = await request(appAs(adminUser)).get('/api/admin/users');
    expect(res.status).toBe(200);
    expect(res.body.users.some((u) => u.id === userId)).toBe(true);
  });

  it('assignTimekeeper links roster employee, emails temp password, forces change', async () => {
    const { userId } = await assignTimekeeper(db, adminUser, mailer, {
      employeeId: empId,
      email: 'tina@test.local',
      sectionIds: [sectionId],
    });
    const user = await db.query(
      `SELECT * FROM users WHERE id = $1`,
      [userId]
    );
    expect(user.rows[0].employee_id).toBe(empId);
    expect(user.rows[0].must_change_password).toBe(true);
    expect(mailer.sent).toHaveLength(1);
    const temp = mailer.sent[0].text.match(/password is (\S+)/)[1];
    expect(await verifyPassword(temp, user.rows[0].password_hash)).toBe(true);
  });

  it('assignTimekeeper rejects inactive employee or one with active account', async () => {
    await owner.query(`UPDATE employees SET active = FALSE WHERE id = $1`, [empId]);
    await expect(
      assignTimekeeper(db, adminUser, mailer, {
        employeeId: empId,
        email: 'tina@test.local',
        sectionIds: [sectionId],
      })
    ).rejects.toMatchObject({ status: 400 });

    await owner.query(`UPDATE employees SET active = TRUE WHERE id = $1`, [empId]);
    await assignTimekeeper(db, adminUser, mailer, {
      employeeId: empId,
      email: 'tina@test.local',
      sectionIds: [sectionId],
    });
    await expect(
      assignTimekeeper(db, adminUser, mailer, {
        employeeId: empId,
        email: 'tina2@test.local',
        sectionIds: [sectionId],
      })
    ).rejects.toMatchObject({ status: 409 });
  });

  it('unassignTimekeeper removes assignments; login blocked; past submissions keep name', async () => {
    const { userId } = await assignTimekeeper(db, adminUser, mailer, {
      employeeId: empId,
      email: 'tina@test.local',
      sectionIds: [sectionId],
    });
    const tk = { id: userId, role: 'timekeeper', email: 'tina@test.local' };

    await setShiftControl(db, adminUser, DATE, '1st', { isOpen: true });
    await submitRollCall(db, {
      user: tk,
      sectionId,
      date: DATE,
      shift: '1st',
      lines: [
        { employeeId: empId, status: 'present' },
        { employeeId: empB, status: 'present' },
      ],
    });

    await unassignTimekeeper(db, adminUser, userId);

    const sections = await db.query(
      `SELECT 1 FROM timekeeper_sections WHERE user_id = $1`,
      [userId]
    );
    expect(sections.rows).toHaveLength(0);
    const user = await db.query(`SELECT active FROM users WHERE id = $1`, [userId]);
    expect(user.rows[0].active).toBe(false);

    const tracker = await getTracker(db, DATE, '1st');
    expect(tracker.find((r) => r.sectionId === sectionId).submittedBy).toBe('tina@test.local');

    // Login path rejects inactive users
    const passwordHash = await hashPassword('secret1');
    await owner.query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [
      userId,
      passwordHash,
    ]);
    const app = createApp({ db, config, mailer: createFakeMailer() });
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'tina@test.local', password: 'secret1' });
    expect(login.status).toBe(401);
  });

  it('user management routes return 403 for timekeeper and management', async () => {
    for (const user of [tkUser, mgmtUser]) {
      const list = await request(appAs(user)).get('/api/admin/users');
      expect(list.status).toBe(403);
      const assign = await request(appAs(user))
        .post('/api/admin/timekeepers')
        .set(CSRF_HEADER, TEST_CSRF)
        .send({ employeeId: empId, email: 'x@test.local', sectionIds: [sectionId] });
      expect(assign.status).toBe(403);
      const unassign = await request(appAs(user))
        .delete('/api/admin/timekeepers/1')
        .set(CSRF_HEADER, TEST_CSRF);
      expect(unassign.status).toBe(403);
    }
  });
});
