/**
 * @param {import('pg').Pool} db
 * @param {string} date
 * @param {string} shift
 * @returns {Promise<object[]>}
 */
export async function getTracker(db, date, shift) {
  const res = await db.query(
    `SELECT
       s.id AS section_id,
       s.name AS section_name,
       d.name AS department_name,
       sub.id AS submission_id,
       sub.is_late,
       sub.submitted_at,
       sub.submitted_by,
       u.email AS submitted_by_email,
       COALESCE(counts.status_counts, '{}'::jsonb) AS status_counts
     FROM sections s
     JOIN departments d ON d.id = s.department_id
     LEFT JOIN submissions sub
       ON sub.section_id = s.id
      AND sub.entry_date = $1::date
      AND sub.shift = $2
      AND sub.unlocked_at IS NULL
     LEFT JOIN users u ON u.id = sub.submitted_by
     LEFT JOIN LATERAL (
       SELECT jsonb_object_agg(status, cnt) AS status_counts
       FROM (
         SELECT r.status, COUNT(*)::int AS cnt
         FROM roll_call_entries r
         WHERE r.submission_id = sub.id
         GROUP BY r.status
       ) t
     ) counts ON TRUE
     ORDER BY d.name, s.name`,
    [date, shift]
  );

  return res.rows.map((row) => {
    let state = 'pending';
    if (row.submission_id) {
      state = row.is_late ? 'late' : 'submitted';
    }
    return {
      sectionId: row.section_id,
      sectionName: row.section_name,
      departmentName: row.department_name,
      state,
      submittedBy: row.submitted_by_email ?? null,
      submittedAt: row.submitted_at ?? null,
      statusCounts: row.status_counts || {},
    };
  });
}
