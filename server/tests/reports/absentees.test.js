import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { resetTestDatabase, createAppPool, createOwnerPool } from '../helpers/db.js';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { absenteeLog } from '../../src/reports/absentees.js';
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

const DATE = '2026-05-02';

describe('absenteeLog', () => {
  /** @type {import('pg').Pool} */
  let db;
  /** @type {import('pg').Pool} */
  let owner;
  let adminUser;
  let tkUser;
  let sectionId;
  let empIds;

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

    empIds = [];
    for (const [code, name, cadre] of [
      ['A1', 'Alice', 'JO'],
      ['B1', 'Bob', 'Workmen'],
      ['C1', 'Carol', 'Executive'],
      ['D1', 'Dan', 'JO'],
      ['E1', 'Eve', 'Workmen'],
    ]) {
      const res = await owner.query(
        `INSERT INTO employees (employee_code, name, cadre, section_id, default_shift)
         VALUES ($1, $2, $3, $4, '1st') RETURNING id`,
        [code, name, cadre, sectionId]
      );
      empIds.push(res.rows[0].id);
    }
  });

  it('lists leave, tour, medical, and unauthorized absences with overtime and late flags', async () => {
    await setShiftControl(db, adminUser, DATE, '1st', { isOpen: true });
    await submitRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
      lines: [
        { employeeId: empIds[0], status: 'present' },
        { employeeId: empIds[1], status: 'leave' },
        { employeeId: empIds[2], status: 'tour', isOvertime: true },
        { employeeId: empIds[3], status: 'medical' },
        { employeeId: empIds[4], status: 'unauthorized_absent' },
      ],
    });

    const rows = await absenteeLog(db, { date: DATE, shift: '1st' });
    expect(rows.map((r) => r.employeeCode).sort()).toEqual(['B1', 'C1', 'D1', 'E1']);
    expect(rows.find((r) => r.employeeCode === 'A1')).toBeUndefined();

    const carol = rows.find((r) => r.employeeCode === 'C1');
    expect(carol).toMatchObject({
      name: 'Carol',
      cadre: 'Executive',
      department: 'Civil',
      section: 'Civil',
      status: 'tour',
      shift: '1st',
      isOvertime: true,
      isLate: false,
    });

    const bob = rows.find((r) => r.employeeCode === 'B1');
    expect(bob).toMatchObject({ status: 'leave', isOvertime: false, isLate: false });
  });

  it('marks late when entry was submitted after close', async () => {
    await setShiftControl(db, adminUser, DATE, '1st', { isOpen: false });
    await submitRollCall(db, {
      user: adminUser,
      sectionId,
      date: DATE,
      shift: '1st',
      lines: [
        { employeeId: empIds[0], status: 'leave' },
        { employeeId: empIds[1], status: 'present' },
        { employeeId: empIds[2], status: 'present' },
        { employeeId: empIds[3], status: 'present' },
        { employeeId: empIds[4], status: 'present' },
      ],
      reason: 'Late proxy',
    });

    const rows = await absenteeLog(db, { date: DATE, shift: '1st' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      employeeCode: 'A1',
      status: 'leave',
      isLate: true,
    });
  });

  it('omits shift filter when shift is not provided', async () => {
    await setShiftControl(db, adminUser, DATE, '1st', { isOpen: true });
    await setShiftControl(db, adminUser, DATE, '2nd', { isOpen: true });
    await submitRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
      lines: [
        { employeeId: empIds[0], status: 'leave' },
        { employeeId: empIds[1], status: 'present' },
        { employeeId: empIds[2], status: 'present' },
        { employeeId: empIds[3], status: 'present' },
        { employeeId: empIds[4], status: 'present' },
      ],
    });
    // After 1st-shift marks, nobody is "expected" for 2nd — pull-in with overtime.
    await submitRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '2nd',
      lines: [{ employeeId: empIds[1], status: 'medical', isOvertime: true }],
    });

    const all = await absenteeLog(db, { date: DATE });
    expect(all).toHaveLength(2);
    expect(all.map((r) => `${r.employeeCode}:${r.shift}`).sort()).toEqual([
      'A1:1st',
      'B1:2nd',
    ]);
  });

  it('timekeeper gets 403 on absentees route', async () => {
    const app = createApp({
      db,
      config,
      authMiddleware: (req, _res, next) => {
        req.user = tkUser;
        req.csrfToken = 'x';
        next();
      },
    });
    const res = await request(app).get('/api/reports/absentees').query({ date: DATE });
    expect(res.status).toBe(403);
  });
});
