import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { resetTestDatabase, createAppPool, createOwnerPool } from '../helpers/db.js';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { strengthSummary } from '../../src/reports/strength.js';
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

const DATE = '2026-05-01';
const SHIFT = '1st';

const EMPTY_COUNTS = {
  present: 0,
  weeklyOff: 0,
  tour: 0,
  medical: 0,
  leave: 0,
  unauthorized: 0,
  total: 0,
};

function sumRows(rows) {
  return rows.reduce(
    (acc, row) => ({
      present: acc.present + row.present,
      weeklyOff: acc.weeklyOff + row.weeklyOff,
      tour: acc.tour + row.tour,
      medical: acc.medical + row.medical,
      leave: acc.leave + row.leave,
      unauthorized: acc.unauthorized + row.unauthorized,
      total: acc.total + row.total,
    }),
    { ...EMPTY_COUNTS }
  );
}

describe('strengthSummary', () => {
  /** @type {import('pg').Pool} */
  let db;
  /** @type {import('pg').Pool} */
  let owner;
  let adminUser;
  let tkUser;
  let sectionId;
  let departmentId;

  beforeAll(async () => {
    await resetTestDatabase();
    db = createAppPool();
    owner = createOwnerPool();

    const civil = await owner.query(
      `SELECT s.id AS section_id, d.id AS department_id
       FROM sections s JOIN departments d ON d.id = s.department_id
       WHERE d.name = 'Civil' AND s.name = 'Civil'`
    );
    sectionId = civil.rows[0].section_id;
    departmentId = civil.rows[0].department_id;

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
  });

  /**
   * @param {number} n
   * @returns {Promise<number[]>}
   */
  async function seedEmployees(n) {
    const ids = [];
    for (let i = 0; i < n; i++) {
      const cadre = i % 2 === 0 ? 'JO' : 'Workmen';
      const res = await owner.query(
        `INSERT INTO employees (employee_code, name, cadre, section_id, default_shift)
         VALUES ($1, $2, $3, $4, '1st') RETURNING id`,
        [`E${i}`, `Emp ${i}`, cadre, sectionId]
      );
      ids.push(res.rows[0].id);
    }
    return ids;
  }

  /**
   * @param {number[]} ids
   */
  async function submitAllPresent(ids) {
    await setShiftControl(db, adminUser, DATE, SHIFT, { isOpen: true });
    await submitRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: SHIFT,
      lines: ids.map((employeeId) => ({ employeeId, status: 'present' })),
    });
  }

  it.each([5, 37])(
    'totals equal the sum of rows for a roster of %i employees',
    async (n) => {
      const ids = await seedEmployees(n);
      await submitAllPresent(ids);

      const { rows, totals } = await strengthSummary(db, { date: DATE, shift: SHIFT });
      expect(sumRows(rows)).toEqual(totals);
      expect(totals.present).toBe(n);
      expect(totals.total).toBe(n);
      expect(totals).not.toHaveProperty('1600');
    }
  );

  it('counts come from effective_entries using the newest entry only', async () => {
    const [empId] = await seedEmployees(1);
    await setShiftControl(db, adminUser, DATE, SHIFT, { isOpen: true });
    await submitRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: SHIFT,
      lines: [{ employeeId: empId, status: 'present' }],
    });

    const sub = await owner.query(
      `SELECT id FROM submissions WHERE entry_date = $1 AND shift = $2 AND section_id = $3`,
      [DATE, SHIFT, sectionId]
    );
    const submissionId = sub.rows[0].id;

    await owner.query(
      `INSERT INTO roll_call_entries (
         submission_id, entry_date, shift, employee_id, status,
         snapshot_department_id, snapshot_section_id, snapshot_cadre, entered_by
       ) VALUES ($1, $2, $3, $4, 'leave', $5, $6, 'JO', $7)`,
      [submissionId, DATE, SHIFT, empId, departmentId, sectionId, adminUser.id]
    );

    const { rows, totals } = await strengthSummary(db, { date: DATE, shift: SHIFT });
    expect(totals.present).toBe(0);
    expect(totals.leave).toBe(1);
    expect(totals.total).toBe(1);
    expect(sumRows(rows)).toEqual(totals);
  });

  it('groups by snapshot department, section, and cadre', async () => {
    const ids = await seedEmployees(4);
    await setShiftControl(db, adminUser, DATE, SHIFT, { isOpen: true });
    await submitRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: SHIFT,
      lines: [
        { employeeId: ids[0], status: 'present' },
        { employeeId: ids[1], status: 'weekly_off', weeklyOffConfirmed: true },
        { employeeId: ids[2], status: 'tour' },
        { employeeId: ids[3], status: 'unauthorized_absent' },
      ],
    });

    const { rows, totals } = await strengthSummary(db, { date: DATE, shift: SHIFT });
    expect(totals).toEqual({
      present: 1,
      weeklyOff: 1,
      tour: 1,
      medical: 0,
      leave: 0,
      unauthorized: 1,
      total: 4,
    });

    const jo = rows.find((r) => r.cadre === 'JO');
    const workmen = rows.find((r) => r.cadre === 'Workmen');
    expect(jo).toMatchObject({
      department: 'Civil',
      section: 'Civil',
      present: 1,
      tour: 1,
      total: 2,
    });
    expect(workmen).toMatchObject({
      department: 'Civil',
      section: 'Civil',
      weeklyOff: 1,
      unauthorized: 1,
      total: 2,
    });
  });

  it('admin and management can read strength; timekeeper gets 403', async () => {
    const mgmt = await owner.query(
      `INSERT INTO users (email, password_hash, role)
       VALUES ('mgmt-str@test.local', 'x', 'management') RETURNING id`
    );
    const mgmtUser = { id: mgmt.rows[0].id, role: 'management' };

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

    const adminRes = await request(appAs(adminUser))
      .get('/api/reports/strength')
      .query({ date: DATE, shift: SHIFT });
    expect(adminRes.status).toBe(200);
    expect(adminRes.body).toHaveProperty('rows');
    expect(adminRes.body).toHaveProperty('totals');

    const mgmtRes = await request(appAs(mgmtUser))
      .get('/api/reports/strength')
      .query({ date: DATE, shift: SHIFT });
    expect(mgmtRes.status).toBe(200);

    const tkRes = await request(appAs(tkUser))
      .get('/api/reports/strength')
      .query({ date: DATE, shift: SHIFT });
    expect(tkRes.status).toBe(403);
  });
});
