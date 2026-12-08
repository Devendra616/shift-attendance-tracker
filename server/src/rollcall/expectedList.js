import { assertSectionAccess } from '../access/sectionAccess.js';
import { getShiftControl, SHIFTS } from '../shifts/shiftControl.js';

/**
 * Day of week for a calendar YYYY-MM-DD (0 = Sunday … 6 = Saturday).
 * @param {string} date
 */
export function weekdayOfDate(date) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * @param {object} row
 * @param {string} shift
 * @param {number} weekday
 */
function toRosterLine(row, shift, weekday) {
  const lastShift = row.last_shift ?? null;
  const matchesExpected =
    lastShift === shift || (lastShift == null && row.default_shift === shift);
  const weeklyOffToConfirm =
    row.default_weekly_off_day != null && row.default_weekly_off_day === weekday;
  const suggestedStatus = weeklyOffToConfirm ? 'weekly_off' : 'present';
  const alreadyMarked =
    row.marked_shift != null
      ? { shift: row.marked_shift, status: row.marked_status }
      : null;

  return {
    employeeId: row.id,
    employeeCode: row.employee_code,
    name: row.name,
    cadre: row.cadre,
    suggestedStatus,
    weeklyOffToConfirm,
    alreadyMarked,
    lastShift,
    _matchesExpected: matchesExpected,
  };
}

/**
 * Load active employees for a section with last shift + already-marked-today info.
 * @param {import('pg').Pool|import('pg').PoolClient} db
 * @param {number} sectionId
 * @param {string} date
 * @param {string} shift
 */
export async function loadSectionRosterRows(db, sectionId, date, shift) {
  const res = await db.query(
    `WITH section_emps AS (
       SELECT e.id, e.employee_code, e.name, e.cadre, e.default_shift,
              e.default_weekly_off_day, e.section_id
       FROM employees e
       WHERE e.section_id = $1 AND e.active = TRUE
     ),
     last_entry AS (
       SELECT DISTINCT ON (r.employee_id)
         r.employee_id, r.shift AS last_shift
       FROM roll_call_entries r
       WHERE r.employee_id IN (SELECT id FROM section_emps)
       ORDER BY r.employee_id, r.id DESC
     ),
     marked_today AS (
       SELECT DISTINCT ON (ee.employee_id)
         ee.employee_id, ee.shift AS marked_shift, ee.status AS marked_status
       FROM effective_entries ee
       WHERE ee.entry_date = $2::date
         AND ee.shift <> $3
         AND ee.employee_id IN (SELECT id FROM section_emps)
       ORDER BY ee.employee_id, ee.id DESC
     )
     SELECT se.*, le.last_shift, mt.marked_shift, mt.marked_status
     FROM section_emps se
     LEFT JOIN last_entry le ON le.employee_id = se.id
     LEFT JOIN marked_today mt ON mt.employee_id = se.id
     ORDER BY se.name, se.employee_code`,
    [sectionId, date, shift]
  );
  return res.rows;
}

/**
 * @param {import('pg').Pool} db
 * @param {{ user: object, sectionId: number, date: string, shift: string }} args
 */
export async function getRollCall(db, { user, sectionId, date, shift }) {
  if (!SHIFTS.includes(shift)) {
    const err = new Error('Invalid shift');
    err.status = 400;
    throw err;
  }
  await assertSectionAccess(db, user, sectionId);

  const control = await getShiftControl(db, date, shift);
  const weekday = weekdayOfDate(date);
  const rows = await loadSectionRosterRows(db, sectionId, date, shift);

  const expected = [];
  const others = [];
  for (const row of rows) {
    const line = toRosterLine(row, shift, weekday);
    const { _matchesExpected, ...publicLine } = line;
    if (_matchesExpected) expected.push(publicLine);
    else others.push(publicLine);
  }

  const sub = await db.query(
    `SELECT id FROM submissions
     WHERE entry_date = $1 AND shift = $2 AND section_id = $3 AND unlocked_at IS NULL
     LIMIT 1`,
    [date, shift, sectionId]
  );
  const locked = sub.rows.length > 0;

  return {
    expected,
    others,
    control,
    submission: { submitted: locked, locked },
  };
}
