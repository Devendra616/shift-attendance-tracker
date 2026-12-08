import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { resetTestDatabase, createAppPool, createOwnerPool } from '../helpers/db.js';
import { setSectionTimekeepers } from '../../src/access/sectionAccess.js';
import { setShiftControl } from '../../src/shifts/shiftControl.js';
import { submitRollCall } from '../../src/rollcall/submit.js';
import { saveDraft, getDraft } from '../../src/rollcall/drafts.js';

const DATE = '2026-03-17';

describe('rollcall Review Focus', () => {
  /** @type {import('pg').Pool} */
  let db;
  /** @type {import('pg').Pool} */
  let owner;
  let sectionId;
  let otherSectionId;
  let departmentId;
  let adminUser;
  let tkUser;
  let empA;
  let empB;
  let foreignEmp;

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
    adminUser = { id: admin.rows[0].id, role: 'admin' };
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
    await owner.query('DELETE FROM drafts');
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
    const f = await owner.query(
      `INSERT INTO employees (employee_code, name, cadre, section_id, default_shift)
       VALUES ('F1', 'Foreign', 'JO', $1, '1st') RETURNING id`,
      [otherSectionId]
    );
    foreignEmp = f.rows[0].id;

    await setShiftControl(db, adminUser, DATE, '1st', { isOpen: true });
    void departmentId;
  });

  it('payload containing another section employeeId returns 403 and writes nothing', async () => {
    const beforeSubs = await db.query(`SELECT COUNT(*)::int AS c FROM submissions`);
    const beforeEntries = await db.query(`SELECT COUNT(*)::int AS c FROM roll_call_entries`);

    await expect(
      submitRollCall(db, {
        user: tkUser,
        sectionId,
        date: DATE,
        shift: '1st',
        lines: [
          { employeeId: empA, status: 'present' },
          { employeeId: empB, status: 'present' },
          { employeeId: foreignEmp, status: 'present' },
        ],
      })
    ).rejects.toMatchObject({ status: 403 });

    const afterSubs = await db.query(`SELECT COUNT(*)::int AS c FROM submissions`);
    const afterEntries = await db.query(`SELECT COUNT(*)::int AS c FROM roll_call_entries`);
    expect(afterSubs.rows[0].c).toBe(beforeSubs.rows[0].c);
    expect(afterEntries.rows[0].c).toBe(beforeEntries.rows[0].c);
  });

  it('closing the shift mid-draft keeps the draft and rejects submit', async () => {
    await saveDraft(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
      lines: [
        { employeeId: empA, status: 'present' },
        { employeeId: empB, status: 'leave' },
      ],
    });

    await setShiftControl(db, adminUser, DATE, '1st', {
      isOpen: false,
      closedMessage: 'Closed while drafting',
    });

    const draft = await getDraft(db, {
      userId: tkUser.id,
      sectionId,
      date: DATE,
      shift: '1st',
    });
    expect(draft.payload.lines).toHaveLength(2);

    await expect(
      submitRollCall(db, {
        user: tkUser,
        sectionId,
        date: DATE,
        shift: '1st',
        lines: draft.payload.lines,
      })
    ).rejects.toMatchObject({ status: 403, message: 'Closed while drafting' });

    const still = await getDraft(db, {
      userId: tkUser.id,
      sectionId,
      date: DATE,
      shift: '1st',
    });
    expect(still.payload.lines[1].status).toBe('leave');
  });

  it('two concurrent submits leave exactly one submission and one 409', async () => {
    const lines = [
      { employeeId: empA, status: 'present' },
      { employeeId: empB, status: 'present' },
    ];
    const args = {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
      lines,
    };

    const results = await Promise.allSettled([
      submitRollCall(db, args),
      submitRollCall(db, args),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason.status).toBe(409);

    const subs = await db.query(
      `SELECT COUNT(*)::int AS c FROM submissions
       WHERE entry_date = $1 AND shift = '1st' AND section_id = $2 AND unlocked_at IS NULL`,
      [DATE, sectionId]
    );
    expect(subs.rows[0].c).toBe(1);

    const entries = await db.query(
      `SELECT COUNT(*)::int AS c FROM roll_call_entries WHERE entry_date = $1 AND shift = '1st'`,
      [DATE]
    );
    expect(entries.rows[0].c).toBe(2);
  });
});
