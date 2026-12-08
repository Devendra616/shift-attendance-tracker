import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { resetTestDatabase, createAppPool, createOwnerPool } from '../helpers/db.js';
import { getRollCall, weekdayOfDate } from '../../src/rollcall/expectedList.js';
import { getPullCandidates } from '../../src/rollcall/pullCandidates.js';
import { setSectionTimekeepers } from '../../src/access/sectionAccess.js';

const DATE = '2026-03-15'; // Sunday

describe('expectedList', () => {
  /** @type {import('pg').Pool} */
  let db;
  /** @type {import('pg').Pool} */
  let owner;
  let sectionId;
  let otherSectionId;
  let departmentId;
  let tkUser;
  let adminId;
  let empA;
  let empB;
  let empC;
  let empOtherSection;

  beforeAll(async () => {
    await resetTestDatabase();
    db = createAppPool();
    owner = createOwnerPool();

    const civil = await owner.query(
      `SELECT s.id, s.department_id FROM sections s
       JOIN departments d ON d.id = s.department_id
       WHERE d.name = 'Civil' AND s.name = 'Civil'`
    );
    sectionId = civil.rows[0].id;
    departmentId = civil.rows[0].department_id;
    const office = await owner.query(
      `SELECT s.id FROM sections s JOIN departments d ON d.id = s.department_id
       WHERE d.name = 'Civil' AND s.name = 'Civil Office'`
    );
    otherSectionId = office.rows[0].id;

    const admin = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('admin@test.local', 'x', 'admin') RETURNING id`
    );
    adminId = admin.rows[0].id;
    const tk = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('tk@test.local', 'x', 'timekeeper') RETURNING id`
    );
    tkUser = { id: tk.rows[0].id, role: 'timekeeper' };
    await setSectionTimekeepers(db, { id: adminId }, sectionId, [tkUser.id]);
  }, 60000);

  afterAll(async () => {
    await db?.end();
    await owner?.end();
  });

  beforeEach(async () => {
    await owner.query('DELETE FROM roll_call_entries');
    await owner.query('DELETE FROM submissions');
    await owner.query('DELETE FROM drafts');
    await owner.query('DELETE FROM employees');

    const a = await owner.query(
      `INSERT INTO employees (employee_code, name, cadre, section_id, default_shift, default_weekly_off_day)
       VALUES ('A1', 'Alice', 'JO', $1, '1st', 0) RETURNING id`,
      [sectionId]
    );
    empA = a.rows[0].id;
    const b = await owner.query(
      `INSERT INTO employees (employee_code, name, cadre, section_id, default_shift, default_weekly_off_day)
       VALUES ('B1', 'Bob', 'Workmen', $1, '2nd', NULL) RETURNING id`,
      [sectionId]
    );
    empB = b.rows[0].id;
    const c = await owner.query(
      `INSERT INTO employees (employee_code, name, cadre, section_id, default_shift, default_weekly_off_day)
       VALUES ('C1', 'Cara', 'Executive', $1, NULL, NULL) RETURNING id`,
      [sectionId]
    );
    empC = c.rows[0].id;
    const o = await owner.query(
      `INSERT INTO employees (employee_code, name, cadre, section_id, default_shift)
       VALUES ('O1', 'Other', 'JO', $1, '1st') RETURNING id`,
      [otherSectionId]
    );
    empOtherSection = o.rows[0].id;
    void empOtherSection;
  });

  async function seedEntry({ employeeId, date, shift, status = 'present' }) {
    const sub = await owner.query(
      `INSERT INTO submissions (entry_date, shift, section_id, submitted_by, via)
       VALUES ($1, $2, $3, $4, 'admin') RETURNING id`,
      [date, shift, sectionId, adminId]
    );
    await owner.query(
      `INSERT INTO roll_call_entries (
         submission_id, entry_date, shift, employee_id, status,
         snapshot_department_id, snapshot_section_id, snapshot_cadre, entered_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,'JO',$8)`,
      [sub.rows[0].id, date, shift, employeeId, status, departmentId, sectionId, adminId]
    );
  }

  it('uses the most recent recorded shift, not strictly yesterday', async () => {
    await seedEntry({ employeeId: empA, date: '2026-03-12', shift: '2nd' });
    const roll = await getRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '2nd',
    });
    expect(roll.expected.map((e) => e.employeeId)).toContain(empA);
    expect(roll.expected.find((e) => e.employeeId === empA).lastShift).toBe('2nd');
  });

  it('uses default_shift only when there is no history', async () => {
    const roll1st = await getRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
    });
    expect(roll1st.expected.map((e) => e.employeeId)).toContain(empA);
    expect(roll1st.expected.find((e) => e.employeeId === empA).lastShift).toBeNull();

    await seedEntry({ employeeId: empA, date: '2026-03-10', shift: '3rd' });
    const after = await getRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
    });
    expect(after.expected.map((e) => e.employeeId)).not.toContain(empA);
    expect(after.others.map((e) => e.employeeId)).toContain(empA);
  });

  it('employees with a different latest shift appear under others', async () => {
    await seedEntry({ employeeId: empB, date: '2026-03-14', shift: 'General' });
    const roll = await getRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '2nd',
    });
    expect(roll.others.map((e) => e.employeeId)).toContain(empB);
    expect(roll.expected.map((e) => e.employeeId)).not.toContain(empB);
  });

  it('weekday equal to default_weekly_off_day suggests weekly_off with confirm', async () => {
    expect(weekdayOfDate(DATE)).toBe(0);
    const roll = await getRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
    });
    const alice = roll.expected.find((e) => e.employeeId === empA);
    expect(alice.suggestedStatus).toBe('weekly_off');
    expect(alice.weeklyOffToConfirm).toBe(true);
  });

  it('employee already marked in another shift today carries alreadyMarked', async () => {
    await seedEntry({ employeeId: empA, date: DATE, shift: '1st', status: 'present' });
    const roll = await getRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '2nd',
    });
    const alice = [...roll.expected, ...roll.others].find((e) => e.employeeId === empA);
    expect(alice.alreadyMarked).toEqual({ shift: '1st', status: 'present' });
  });

  it('getPullCandidates returns people whose latest shift is fromShift', async () => {
    await seedEntry({ employeeId: empC, date: '2026-03-11', shift: '3rd' });
    const candidates = await getPullCandidates(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      fromShift: '3rd',
    });
    expect(candidates.map((c) => c.employeeId)).toContain(empC);
    expect(candidates.every((c) => c.lastShift === '3rd')).toBe(true);
  });
});
