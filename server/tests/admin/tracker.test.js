import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { resetTestDatabase, createAppPool, createOwnerPool } from '../helpers/db.js';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { getTracker } from '../../src/admin/tracker.js';
import { setShiftControl } from '../../src/shifts/shiftControl.js';
import { submitRollCall } from '../../src/rollcall/submit.js';
import { setSectionTimekeepers } from '../../src/access/sectionAccess.js';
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
const DATE = '2026-04-01';

describe('admin tracker', () => {
  /** @type {import('pg').Pool} */
  let db;
  /** @type {import('pg').Pool} */
  let owner;
  let adminUser;
  let mgmtUser;
  let tkUser;
  let sectionId;
  let empA;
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

    const admin = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('admin@test.local', 'x', 'admin') RETURNING id`
    );
    adminUser = { id: admin.rows[0].id, role: 'admin', email: 'admin@test.local' };
    const mgmt = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('mgmt@test.local', 'x', 'management') RETURNING id`
    );
    mgmtUser = { id: mgmt.rows[0].id, role: 'management' };
    const tk = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('tk@test.local', 'x', 'timekeeper') RETURNING id`
    );
    tkUser = { id: tk.rows[0].id, role: 'timekeeper', email: 'tk@test.local' };
    await setSectionTimekeepers(db, adminUser, sectionId, [tkUser.id]);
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
      [sectionId]
    );
    empA = a.rows[0].id;
    const b = await owner.query(
      `INSERT INTO employees (employee_code, name, cadre, section_id, default_shift)
       VALUES ('B1', 'Bob', 'Workmen', $1, '1st') RETURNING id`,
      [sectionId]
    );
    empB = b.rows[0].id;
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

  it('marks a section pending until submitted', async () => {
    const rows = await getTracker(db, DATE, '1st');
    const civil = rows.find((r) => r.sectionId === sectionId);
    expect(civil.state).toBe('pending');
    expect(civil.submittedBy).toBeNull();

    await setShiftControl(db, adminUser, DATE, '1st', { isOpen: true });
    await submitRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
      lines: [
        { employeeId: empA, status: 'present' },
        { employeeId: empB, status: 'present' },
      ],
    });

    const after = await getTracker(db, DATE, '1st');
    const row = after.find((r) => r.sectionId === sectionId);
    expect(row.state).toBe('submitted');
    expect(row.submittedBy).toBe('tk@test.local');
    expect(row.statusCounts.present).toBe(2);
  });

  it('marks a post-close submission late', async () => {
    await setShiftControl(db, adminUser, DATE, '1st', { isOpen: false });
    await submitRollCall(db, {
      user: adminUser,
      sectionId,
      date: DATE,
      shift: '1st',
      lines: [
        { employeeId: empA, status: 'present' },
        { employeeId: empB, status: 'leave' },
      ],
      reason: 'Late proxy',
    });
    const rows = await getTracker(db, DATE, '1st');
    expect(rows.find((r) => r.sectionId === sectionId).state).toBe('late');
  });

  it('management can read tracker but cannot write proxy', async () => {
    const read = await request(appAs(mgmtUser))
      .get('/api/admin/tracker')
      .query({ date: DATE, shift: '1st' });
    expect(read.status).toBe(200);
    expect(Array.isArray(read.body.rows)).toBe(true);

    const write = await request(appAs(mgmtUser))
      .post('/api/admin/proxy')
      .set(CSRF_HEADER, TEST_CSRF)
      .send({
        sectionId,
        date: DATE,
        shift: '1st',
        lines: [],
        reason: 'nope',
      });
    expect(write.status).toBe(403);
  });
});
