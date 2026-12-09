import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { resetTestDatabase, createAppPool, createOwnerPool } from '../helpers/db.js';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { setSectionTimekeepers } from '../../src/access/sectionAccess.js';
import { setShiftControl } from '../../src/shifts/shiftControl.js';
import { submitRollCall } from '../../src/rollcall/submit.js';
import { unlockSubmission } from '../../src/admin/unlock.js';
import { listAudit } from '../../src/admin/audit.js';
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
const DATE = '2026-04-02';

describe('admin unlock and audit', () => {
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
    adminUser = { id: admin.rows[0].id, role: 'admin' };
    const mgmt = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('mgmt@test.local', 'x', 'management') RETURNING id`
    );
    mgmtUser = { id: mgmt.rows[0].id, role: 'management' };
    const tk = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('tk@test.local', 'x', 'timekeeper') RETURNING id`
    );
    tkUser = { id: tk.rows[0].id, role: 'timekeeper' };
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
    await owner.query(`DELETE FROM audit_log WHERE action IN ('submission.unlock', 'rollcall.submit')`);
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

    await setShiftControl(db, adminUser, DATE, '1st', { isOpen: true });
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

  it('unlock without a reason returns 422', async () => {
    const sub = await submitRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
      lines: [
        { employeeId: empA, status: 'present' },
        { employeeId: empB, status: 'present' },
      ],
    });
    await expect(unlockSubmission(db, adminUser, sub.submissionId, '')).rejects.toMatchObject({
      status: 422,
    });

    const res = await request(appAs(adminUser))
      .post(`/api/admin/submissions/${sub.submissionId}/unlock`)
      .set(CSRF_HEADER, TEST_CSRF)
      .send({});
    expect(res.status).toBe(422);
  });

  it('unlock lets the timekeeper submit again and is audit logged', async () => {
    const first = await submitRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
      lines: [
        { employeeId: empA, status: 'present' },
        { employeeId: empB, status: 'present' },
      ],
    });

    await unlockSubmission(db, adminUser, first.submissionId, 'Correction needed');

    const second = await submitRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
      lines: [
        { employeeId: empA, status: 'leave' },
        { employeeId: empB, status: 'present' },
      ],
    });
    expect(second.submissionId).not.toBe(first.submissionId);

    const audit = await listAudit(db, { from: '2020-01-01', to: '2099-01-01' });
    expect(audit.some((a) => a.action === 'submission.unlock')).toBe(true);
  });

  it('management can read audit but cannot unlock', async () => {
    const read = await request(appAs(mgmtUser))
      .get('/api/admin/audit')
      .query({ from: '2020-01-01', to: '2099-01-01' });
    expect(read.status).toBe(200);

    const write = await request(appAs(mgmtUser))
      .post('/api/admin/submissions/1/unlock')
      .set(CSRF_HEADER, TEST_CSRF)
      .send({ reason: 'nope' });
    expect(write.status).toBe(403);
  });
});
