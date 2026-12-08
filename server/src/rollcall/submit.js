import { assertSectionAccess } from '../access/sectionAccess.js';
import { getShiftControl, SHIFTS } from '../shifts/shiftControl.js';
import { getRollCall } from './expectedList.js';

const STATUSES = new Set([
  'present',
  'weekly_off',
  'medical',
  'tour',
  'leave',
  'unauthorized_absent',
]);

/**
 * @param {import('pg').Pool} db
 * @param {{
 *   user: object,
 *   sectionId: number,
 *   date: string,
 *   shift: string,
 *   lines: Array<{ employeeId: number, status: string, isOvertime?: boolean, weeklyOffConfirmed?: boolean }>,
 *   reason?: string,
 * }} args
 */
export async function submitRollCall(db, { user, sectionId, date, shift, lines, reason }) {
  if (!SHIFTS.includes(shift)) {
    const err = new Error('Invalid shift');
    err.status = 400;
    throw err;
  }
  await assertSectionAccess(db, user, sectionId);

  const control = await getShiftControl(db, date, shift);
  const isAdmin = user.role === 'admin';
  let isLate = false;

  if (!control.isOpen) {
    if (!isAdmin) {
      const err = new Error(control.closedMessage);
      err.status = 403;
      throw err;
    }
    if (!reason || !String(reason).trim()) {
      const err = new Error('Reason is required for late admin entry on a closed shift');
      err.status = 400;
      throw err;
    }
    isLate = true;
  }

  const roll = await getRollCall(db, { user, sectionId, date, shift });
  if (roll.submission.locked) {
    const err = new Error('Submission already locked for this section, date, and shift');
    err.status = 409;
    throw err;
  }

  const expectedIds = new Set(roll.expected.map((e) => e.employeeId));
  const othersIds = new Set(roll.others.map((e) => e.employeeId));
  const sectionIds = new Set([...expectedIds, ...othersIds]);
  const lineList = Array.isArray(lines) ? lines : [];
  const lineByEmp = new Map();

  for (const line of lineList) {
    const employeeId = Number(line.employeeId);
    if (!sectionIds.has(employeeId)) {
      const err = new Error('Forbidden');
      err.status = 403;
      throw err;
    }
    if (!STATUSES.has(line.status)) {
      const err = new Error(`Invalid status: ${line.status}`);
      err.status = 400;
      throw err;
    }
    if (line.status === 'weekly_off' && !line.weeklyOffConfirmed) {
      const err = new Error('weekly_off requires weeklyOffConfirmed');
      err.status = 400;
      throw err;
    }
    lineByEmp.set(employeeId, {
      employeeId,
      status: line.status,
      isOvertime: Boolean(line.isOvertime),
      weeklyOffConfirmed: Boolean(line.weeklyOffConfirmed),
    });
  }

  const missing = [...expectedIds].filter((id) => !lineByEmp.has(id));
  if (missing.length) {
    const err = new Error('Missing expected employees');
    err.status = 422;
    err.missingEmployeeIds = missing;
    throw err;
  }

  for (const [employeeId, line] of lineByEmp) {
    const rosterLine =
      roll.expected.find((e) => e.employeeId === employeeId) ||
      roll.others.find((e) => e.employeeId === employeeId);
    if (rosterLine?.alreadyMarked && !line.isOvertime) {
      const err = new Error(
        `Employee ${employeeId} already marked in shift ${rosterLine.alreadyMarked.shift}; set isOvertime to confirm`
      );
      err.status = 400;
      throw err;
    }
  }

  const pullIns = [...lineByEmp.keys()].filter((id) => othersIds.has(id));

  const empRes = await db.query(
    `SELECT e.id, e.cadre, e.section_id, s.department_id
     FROM employees e
     JOIN sections s ON s.id = e.section_id
     WHERE e.id = ANY($1::int[])`,
    [[...lineByEmp.keys()]]
  );
  const empMeta = new Map(empRes.rows.map((r) => [r.id, r]));

  for (const id of lineByEmp.keys()) {
    const meta = empMeta.get(id);
    if (!meta || meta.section_id !== sectionId) {
      const err = new Error('Forbidden');
      err.status = 403;
      throw err;
    }
  }

  const client = await db.connect();
  try {
    await client.query('BEGIN');

    let submissionId;
    try {
      const sub = await client.query(
        `INSERT INTO submissions (
           entry_date, shift, section_id, submitted_by, is_late, via
         ) VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [
          date,
          shift,
          sectionId,
          user.id,
          isLate,
          isAdmin ? 'admin' : 'timekeeper',
        ]
      );
      submissionId = sub.rows[0].id;
    } catch (err) {
      if (err.code === '23505') {
        const conflict = new Error('Submission already exists for this section, date, and shift');
        conflict.status = 409;
        throw conflict;
      }
      throw err;
    }

    for (const line of lineByEmp.values()) {
      const meta = empMeta.get(line.employeeId);
      await client.query(
        `INSERT INTO roll_call_entries (
           submission_id, entry_date, shift, employee_id, status,
           is_overtime, is_late, snapshot_department_id, snapshot_section_id,
           snapshot_cadre, reason, entered_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          submissionId,
          date,
          shift,
          line.employeeId,
          line.status,
          line.isOvertime,
          isLate,
          meta.department_id,
          meta.section_id,
          meta.cadre,
          isLate ? String(reason) : null,
          user.id,
        ]
      );
    }

    await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, details)
       VALUES ($1, 'rollcall.submit', 'submission', $2, $3::jsonb)`,
      [
        user.id,
        String(submissionId),
        JSON.stringify({
          sectionId,
          date,
          shift,
          isLate,
          pullIns,
          employeeCount: lineByEmp.size,
        }),
      ]
    );

    await client.query('COMMIT');
    return { submissionId, isLate };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
