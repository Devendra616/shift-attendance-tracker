/**
 * @typedef {{
 *   employeeCode: string,
 *   name: string,
 *   cadre: string,
 *   department: string,
 *   section: string,
 *   lastShift: string | null,
 *   lastDate: string | null,
 * }} UnaccountedRow
 */

/**
 * Active employees with no effective entry in any shift on the given date.
 *
 * @param {import('pg').Pool} db
 * @param {{ date: string, departmentId?: number, sectionId?: number }} args
 * @returns {Promise<UnaccountedRow[]>}
 */
export async function unaccountedReport(db, { date, departmentId, sectionId }) {
  const params = [date];
  const filters = [];

  if (departmentId != null) {
    params.push(departmentId);
    filters.push(`d.id = $${params.length}`);
  }
  if (sectionId != null) {
    params.push(sectionId);
    filters.push(`e.section_id = $${params.length}`);
  }

  const filterSql = filters.length ? `AND ${filters.join(' AND ')}` : '';

  const res = await db.query(
    `WITH marked AS (
       SELECT DISTINCT employee_id
       FROM effective_entries
       WHERE entry_date = $1::date
     ),
     last_entry AS (
       SELECT DISTINCT ON (r.employee_id)
         r.employee_id,
         r.shift AS last_shift,
         r.entry_date AS last_date
       FROM roll_call_entries r
       ORDER BY r.employee_id, r.id DESC
     )
     SELECT
       e.employee_code,
       e.name,
       e.cadre,
       d.name AS department,
       s.name AS section,
       le.last_shift,
       le.last_date::text AS last_date
     FROM employees e
     JOIN sections s ON s.id = e.section_id
     JOIN departments d ON d.id = s.department_id
     LEFT JOIN marked m ON m.employee_id = e.id
     LEFT JOIN last_entry le ON le.employee_id = e.id
     WHERE e.active = TRUE
       AND m.employee_id IS NULL
       ${filterSql}
     ORDER BY d.name, s.name, e.name, e.employee_code`,
    params
  );

  return res.rows.map((row) => ({
    employeeCode: row.employee_code,
    name: row.name,
    cadre: row.cadre,
    department: row.department,
    section: row.section,
    lastShift: row.last_shift ?? null,
    lastDate: row.last_date ? String(row.last_date).slice(0, 10) : null,
  }));
}
