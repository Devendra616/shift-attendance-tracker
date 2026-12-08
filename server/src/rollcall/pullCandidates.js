import { assertSectionAccess } from '../access/sectionAccess.js';
import { SHIFTS } from '../shifts/shiftControl.js';
import { loadSectionRosterRows, weekdayOfDate } from './expectedList.js';

/**
 * People in the section whose latest recorded shift is fromShift.
 * @param {import('pg').Pool} db
 * @param {{ user: object, sectionId: number, date: string, fromShift: string }} args
 */
export async function getPullCandidates(db, { user, sectionId, date, fromShift }) {
  if (!SHIFTS.includes(fromShift)) {
    const err = new Error('Invalid shift');
    err.status = 400;
    throw err;
  }
  await assertSectionAccess(db, user, sectionId);

  const weekday = weekdayOfDate(date);
  // Load against a different viewing shift so alreadyMarked uses other shifts vs fromShift context
  const rows = await loadSectionRosterRows(db, sectionId, date, fromShift);

  return rows
    .filter((row) => row.last_shift === fromShift)
    .map((row) => {
      const weeklyOffToConfirm =
        row.default_weekly_off_day != null && row.default_weekly_off_day === weekday;
      return {
        employeeId: row.id,
        employeeCode: row.employee_code,
        name: row.name,
        cadre: row.cadre,
        suggestedStatus: weeklyOffToConfirm ? 'weekly_off' : 'present',
        weeklyOffToConfirm,
        alreadyMarked:
          row.marked_shift != null
            ? { shift: row.marked_shift, status: row.marked_status }
            : null,
        lastShift: row.last_shift,
      };
    });
}
