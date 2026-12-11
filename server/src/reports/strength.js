/**
 * @typedef {{
 *   present: number,
 *   weeklyOff: number,
 *   tour: number,
 *   medical: number,
 *   leave: number,
 *   unauthorized: number,
 *   total: number,
 * }} StatusCounts
 *
 * @typedef {StatusCounts & {
 *   department: string,
 *   section: string,
 *   cadre: string,
 * }} StrengthRow
 */

const EMPTY = Object.freeze({
  present: 0,
  weeklyOff: 0,
  tour: 0,
  medical: 0,
  leave: 0,
  unauthorized: 0,
  total: 0,
});

/**
 * @param {string} status
 * @returns {keyof StatusCounts | null}
 */
function statusKey(status) {
  switch (status) {
    case 'present':
      return 'present';
    case 'weekly_off':
      return 'weeklyOff';
    case 'tour':
      return 'tour';
    case 'medical':
      return 'medical';
    case 'leave':
      return 'leave';
    case 'unauthorized_absent':
      return 'unauthorized';
    default:
      return null;
  }
}

/**
 * @returns {StatusCounts}
 */
export function emptyStatusCounts() {
  return { ...EMPTY };
}

/**
 * Strength summary for one date+shift, grouped by snapshot dept/section/cadre.
 * Counts use effective_entries (newest row per employee/date/shift).
 *
 * @param {import('pg').Pool} db
 * @param {{ date: string, shift: string }} args
 * @returns {Promise<{ rows: StrengthRow[], totals: StatusCounts }>}
 */
export async function strengthSummary(db, { date, shift }) {
  const res = await db.query(
    `SELECT
       d.name AS department,
       s.name AS section,
       ee.snapshot_cadre AS cadre,
       ee.status,
       COUNT(*)::int AS cnt
     FROM effective_entries ee
     JOIN departments d ON d.id = ee.snapshot_department_id
     JOIN sections s ON s.id = ee.snapshot_section_id
     WHERE ee.entry_date = $1::date AND ee.shift = $2
     GROUP BY d.name, s.name, ee.snapshot_cadre, ee.status
     ORDER BY d.name, s.name, ee.snapshot_cadre`,
    [date, shift]
  );

  /** @type {Map<string, StrengthRow>} */
  const byGroup = new Map();
  const totals = emptyStatusCounts();

  for (const row of res.rows) {
    const key = `${row.department}\0${row.section}\0${row.cadre}`;
    let group = byGroup.get(key);
    if (!group) {
      group = {
        department: row.department,
        section: row.section,
        cadre: row.cadre,
        ...emptyStatusCounts(),
      };
      byGroup.set(key, group);
    }

    const field = statusKey(row.status);
    if (!field) continue;
    group[field] += row.cnt;
    group.total += row.cnt;
    totals[field] += row.cnt;
    totals.total += row.cnt;
  }

  return { rows: [...byGroup.values()], totals };
}
