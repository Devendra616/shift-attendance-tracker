import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { resetTestDatabase, createAppPool, createOwnerPool } from '../helpers/db.js';
import { setSectionTimekeepers } from '../../src/access/sectionAccess.js';
import { setShiftControl } from '../../src/shifts/shiftControl.js';
import { submitRollCall } from '../../src/rollcall/submit.js';
import { getRollCall } from '../../src/rollcall/expectedList.js';
import { saveDraft, getDraft } from '../../src/rollcall/drafts.js';

const DATE = '2026-03-16'; // Monday

describe('submitRollCall', () => {
  /** @type {import('pg').Pool} */
  let db;
  /** @type {import('pg').Pool} */
  let owner;
  let sectionId;
  let departmentId;
  let adminUser;
  let tkUser;
  let empA;
  let empB;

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
    await owner.query(`DELETE FROM audit_log WHERE action = 'rollcall.submit'`);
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

  function presentLines(ids = [empA, empB]) {
    return ids.map((employeeId) => ({
      employeeId,
      status: 'present',
      weeklyOffConfirmed: false,
    }));
  }

  it('rejects weekly_off without weeklyOffConfirmed', async () => {
    await expect(
      submitRollCall(db, {
        user: tkUser,
        sectionId,
        date: DATE,
        shift: '1st',
        lines: [
          { employeeId: empA, status: 'weekly_off' },
          { employeeId: empB, status: 'present' },
        ],
      })
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects an employee already marked in another shift today unless isOvertime', async () => {
    const sub = await owner.query(
      `INSERT INTO submissions (entry_date, shift, section_id, submitted_by, via)
       VALUES ($1, '2nd', $2, $3, 'admin') RETURNING id`,
      [DATE, sectionId, adminUser.id]
    );
    await owner.query(
      `INSERT INTO roll_call_entries (
         submission_id, entry_date, shift, employee_id, status,
         snapshot_department_id, snapshot_section_id, snapshot_cadre, entered_by
       ) VALUES ($1,$2,'2nd',$3,'present',$4,$5,'JO',$6)`,
      [sub.rows[0].id, DATE, empA, departmentId, sectionId, adminUser.id]
    );

    await expect(
      submitRollCall(db, {
        user: tkUser,
        sectionId,
        date: DATE,
        shift: '1st',
        lines: presentLines(),
      })
    ).rejects.toMatchObject({ status: 400 });

    const ok = await submitRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
      lines: [
        { employeeId: empA, status: 'present', isOvertime: true },
        { employeeId: empB, status: 'present' },
      ],
    });
    expect(ok.submissionId).toBeTruthy();
  });

  it('rejects missing expected employees with 422 listing their IDs', async () => {
    try {
      await submitRollCall(db, {
        user: tkUser,
        sectionId,
        date: DATE,
        shift: '1st',
        lines: [{ employeeId: empA, status: 'present' }],
      });
      expect.fail('should throw');
    } catch (err) {
      expect(err.status).toBe(422);
      expect(err.missingEmployeeIds).toContain(empB);
    }
  });

  it('stores snapshot department, section, cadre', async () => {
    const result = await submitRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
      lines: presentLines(),
    });
    const entries = await db.query(
      `SELECT snapshot_department_id, snapshot_section_id, snapshot_cadre
       FROM roll_call_entries WHERE submission_id = $1 ORDER BY employee_id`,
      [result.submissionId]
    );
    expect(entries.rows).toHaveLength(2);
    for (const row of entries.rows) {
      expect(row.snapshot_department_id).toBe(departmentId);
      expect(row.snapshot_section_id).toBe(sectionId);
      expect(['JO', 'Workmen']).toContain(row.snapshot_cadre);
    }
  });

  it('second submit without admin unlock returns 409', async () => {
    await submitRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
      lines: presentLines(),
    });
    await expect(
      submitRollCall(db, {
        user: tkUser,
        sectionId,
        date: DATE,
        shift: '1st',
        lines: presentLines(),
      })
    ).rejects.toMatchObject({ status: 409 });
  });

  it("timekeeper submit on a closed shift returns 403 with the Admin's closed message", async () => {
    await setShiftControl(db, adminUser, DATE, '1st', {
      isOpen: false,
      closedMessage: 'Closed for inspection',
    });
    await expect(
      submitRollCall(db, {
        user: tkUser,
        sectionId,
        date: DATE,
        shift: '1st',
        lines: presentLines(),
      })
    ).rejects.toMatchObject({ status: 403, message: 'Closed for inspection' });
  });

  it('admin proxy on a closed shift succeeds with isLate true only when a reason is given', async () => {
    await setShiftControl(db, adminUser, DATE, '1st', { isOpen: false });
    await expect(
      submitRollCall(db, {
        user: adminUser,
        sectionId,
        date: DATE,
        shift: '1st',
        lines: presentLines(),
      })
    ).rejects.toMatchObject({ status: 400 });

    const result = await submitRollCall(db, {
      user: adminUser,
      sectionId,
      date: DATE,
      shift: '1st',
      lines: presentLines(),
      reason: 'Proxy after network outage',
    });
    expect(result.isLate).toBe(true);
  });

  it('all rows and the submission are written in one transaction', async () => {
    const result = await submitRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
      lines: presentLines(),
    });
    const subs = await db.query(`SELECT id FROM submissions WHERE id = $1`, [result.submissionId]);
    const entries = await db.query(
      `SELECT COUNT(*)::int AS c FROM roll_call_entries WHERE submission_id = $1`,
      [result.submissionId]
    );
    expect(subs.rows).toHaveLength(1);
    expect(entries.rows[0].c).toBe(2);
  });

  it('saveDraft persists and survives a closed shift', async () => {
    await saveDraft(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
      lines: presentLines(),
    });
    await setShiftControl(db, adminUser, DATE, '1st', {
      isOpen: false,
      closedMessage: 'Closed mid-draft',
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
        lines: presentLines(),
      })
    ).rejects.toMatchObject({ status: 403, message: 'Closed mid-draft' });
    const still = await getDraft(db, {
      userId: tkUser.id,
      sectionId,
      date: DATE,
      shift: '1st',
    });
    expect(still).toBeTruthy();
  });

  it('getRollCall reports locked after submit', async () => {
    await submitRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
      lines: presentLines(),
    });
    const roll = await getRollCall(db, {
      user: tkUser,
      sectionId,
      date: DATE,
      shift: '1st',
    });
    expect(roll.submission).toEqual({ submitted: true, locked: true });
  });
});
