import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { resetTestDatabase, createAppPool, createOwnerPool } from '../helpers/db.js';

describe('database immutability and schema', () => {
  /** @type {import('pg').Pool} */
  let app;
  /** @type {import('pg').Pool} */
  let owner;
  let sectionId;
  let departmentId;
  let employeeId;
  let userId;
  let submissionId;

  beforeAll(async () => {
    await resetTestDatabase();
    app = createAppPool();
    owner = createOwnerPool();

    const dept = await owner.query(
      `INSERT INTO departments (name) VALUES ('Test Dept') RETURNING id`
    );
    departmentId = dept.rows[0].id;
    const sec = await owner.query(
      `INSERT INTO sections (department_id, name) VALUES ($1, 'Test Section') RETURNING id`,
      [departmentId]
    );
    sectionId = sec.rows[0].id;
    const emp = await owner.query(
      `INSERT INTO employees (employee_code, name, cadre, section_id)
       VALUES ('E001', 'Alice', 'JO', $1) RETURNING id`,
      [sectionId]
    );
    employeeId = emp.rows[0].id;
    const user = await owner.query(
      `INSERT INTO users (email, password_hash, role)
       VALUES ('admin@test.local', 'hash', 'admin') RETURNING id`
    );
    userId = user.rows[0].id;
    const sub = await owner.query(
      `INSERT INTO submissions (entry_date, shift, section_id, submitted_by, via)
       VALUES ('2026-01-01', '1st', $1, $2, 'admin') RETURNING id`,
      [sectionId, userId]
    );
    submissionId = sub.rows[0].id;
  }, 60000);

  afterAll(async () => {
    await app?.end();
    await owner?.end();
  });

  it('allows attendance_app to insert into roll_call_entries', async () => {
    const res = await app.query(
      `INSERT INTO roll_call_entries (
         submission_id, entry_date, shift, employee_id, status,
         snapshot_department_id, snapshot_section_id, snapshot_cadre, entered_by
       ) VALUES ($1, '2026-01-01', '1st', $2, 'present', $3, $4, 'JO', $5)
       RETURNING id`,
      [submissionId, employeeId, departmentId, sectionId, userId]
    );
    expect(res.rows[0].id).toBeGreaterThan(0);
  });

  it('denies update on roll_call_entries', async () => {
    await expect(
      app.query(`UPDATE roll_call_entries SET status = 'leave' WHERE employee_id = $1`, [
        employeeId,
      ])
    ).rejects.toThrow(/permission denied/i);
  });

  it('denies delete on roll_call_entries', async () => {
    await expect(
      app.query(`DELETE FROM roll_call_entries WHERE employee_id = $1`, [employeeId])
    ).rejects.toThrow(/permission denied/i);
  });

  it('denies update on audit_log', async () => {
    await app.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, details)
       VALUES ($1, 'test', 'employee', $2, '{}')`,
      [userId, String(employeeId)]
    );
    await expect(
      app.query(`UPDATE audit_log SET action = 'hacked'`)
    ).rejects.toThrow(/permission denied/i);
  });

  it('denies delete on audit_log', async () => {
    await expect(app.query(`DELETE FROM audit_log`)).rejects.toThrow(/permission denied/i);
  });

  it('effective_entries returns the newest of two entries for same employee/date/shift', async () => {
    await app.query(
      `INSERT INTO roll_call_entries (
         submission_id, entry_date, shift, employee_id, status,
         snapshot_department_id, snapshot_section_id, snapshot_cadre, entered_by
       ) VALUES ($1, '2026-01-01', '1st', $2, 'leave', $3, $4, 'JO', $5)`,
      [submissionId, employeeId, departmentId, sectionId, userId]
    );

    const res = await app.query(
      `SELECT status FROM effective_entries
       WHERE entry_date = '2026-01-01' AND shift = '1st' AND employee_id = $1`,
      [employeeId]
    );
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].status).toBe('leave');
  });

  it('rejects invalid shift by check constraint', async () => {
    await expect(
      app.query(
        `INSERT INTO roll_call_entries (
           submission_id, entry_date, shift, employee_id, status,
           snapshot_department_id, snapshot_section_id, snapshot_cadre, entered_by
         ) VALUES ($1, '2026-01-02', 'night', $2, 'present', $3, $4, 'JO', $5)`,
        [submissionId, employeeId, departmentId, sectionId, userId]
      )
    ).rejects.toThrow(/check/i);
  });

  it('rejects invalid status by check constraint', async () => {
    await expect(
      app.query(
        `INSERT INTO roll_call_entries (
           submission_id, entry_date, shift, employee_id, status,
           snapshot_department_id, snapshot_section_id, snapshot_cadre, entered_by
         ) VALUES ($1, '2026-01-02', '1st', $2, 'sick', $3, $4, 'JO', $5)`,
        [submissionId, employeeId, departmentId, sectionId, userId]
      )
    ).rejects.toThrow(/check/i);
  });

  it('seeded org has expected department and section counts', async () => {
    const depts = await app.query(`SELECT COUNT(*)::int AS c FROM departments WHERE name <> 'Test Dept'`);
    const secs = await app.query(
      `SELECT COUNT(*)::int AS c FROM sections s
       JOIN departments d ON d.id = s.department_id
       WHERE d.name <> 'Test Dept'`
    );
    expect(depts.rows[0].c).toBe(26);
    expect(secs.rows[0].c).toBe(82);
  });
});
