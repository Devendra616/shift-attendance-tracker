const ABSENT_STATUSES = ['leave', 'tour', 'medical', 'unauthorized_absent'];

/**
 * @typedef {{
 *   employeeCode: string,
 *   name: string,
 *   cadre: string,
 *   department: string,
 *   section: string,
 *   status: string,
 *   shift: string,
 *   isOvertime: boolean,
 *   isLate: boolean,
 * }} AbsenteeRow
 */

/**
 * Absentee log for a date (optionally one shift): leave, tour, medical, unauthorized.
 *
 * @param {import('pg').Pool} db
 * @param {{ date: string, shift?: string }} args
 * @returns {Promise<AbsenteeRow[]>}
 */
export async function absenteeLog(db, { date, shift }) {
  const params = [date];
  let shiftClause = '';
  if (shift) {
    params.push(shift);
    shiftClause = `AND ee.shift = $${params.length}`;
  }

  const res = await db.query(
    `SELECT
       e.employee_code,
       e.name,
       ee.snapshot_cadre AS cadre,
       d.name AS department,
       s.name AS section,
       ee.status,
       ee.shift,
       ee.is_overtime,
       ee.is_late
     FROM effective_entries ee
     JOIN employees e ON e.id = ee.employee_id
     JOIN departments d ON d.id = ee.snapshot_department_id
     JOIN sections s ON s.id = ee.snapshot_section_id
     WHERE ee.entry_date = $1::date
       ${shiftClause}
       AND ee.status = ANY($${params.length + 1}::text[])
     ORDER BY d.name, s.name, e.name, e.employee_code, ee.shift`,
    [...params, ABSENT_STATUSES]
  );

  return res.rows.map((row) => ({
    employeeCode: row.employee_code,
    name: row.name,
    cadre: row.cadre,
    department: row.department,
    section: row.section,
    status: row.status,
    shift: row.shift,
    isOvertime: row.is_overtime,
    isLate: row.is_late,
  }));
}
