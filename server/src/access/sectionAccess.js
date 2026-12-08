/**
 * @param {import('pg').Pool} db
 * @param {{ id: number, role: string } | null | undefined} user
 * @param {number} sectionId
 * @returns {Promise<boolean>}
 */
export async function canEditSection(db, user, sectionId) {
  if (!user || sectionId == null) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'management') return false;
  if (user.role !== 'timekeeper') return false;

  const res = await db.query(
    `SELECT 1 FROM timekeeper_sections WHERE user_id = $1 AND section_id = $2 LIMIT 1`,
    [user.id, sectionId]
  );
  return res.rows.length > 0;
}

/**
 * @param {import('pg').Pool} db
 * @param {{ id: number, role: string } | null | undefined} user
 * @param {number} sectionId
 * @returns {Promise<void>}
 */
export async function assertSectionAccess(db, user, sectionId) {
  const allowed = await canEditSection(db, user, sectionId);
  if (!allowed) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
}

/**
 * Replace timekeeper assignments for a section (supports primary + backup).
 * @param {import('pg').Pool} db
 * @param {{ id: number }} actor
 * @param {number} sectionId
 * @param {number[]} userIds
 */
export async function setSectionTimekeepers(db, actor, sectionId, userIds) {
  const ids = Array.isArray(userIds) ? [...new Set(userIds.map(Number))] : [];
  if (ids.some((id) => !Number.isInteger(id) || id <= 0)) {
    const err = new Error('userIds must be positive integers');
    err.status = 400;
    throw err;
  }

  const section = await db.query(`SELECT id FROM sections WHERE id = $1`, [sectionId]);
  if (!section.rows[0]) {
    const err = new Error('Section not found');
    err.status = 404;
    throw err;
  }

  if (ids.length) {
    const users = await db.query(
      `SELECT id, role FROM users WHERE id = ANY($1::int[]) AND active = TRUE`,
      [ids]
    );
    if (users.rows.length !== ids.length) {
      const err = new Error('One or more users not found');
      err.status = 400;
      throw err;
    }
    const nonTk = users.rows.filter((u) => u.role !== 'timekeeper');
    if (nonTk.length) {
      const err = new Error('All assigned users must have the timekeeper role');
      err.status = 400;
      throw err;
    }
  }

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(`DELETE FROM timekeeper_sections WHERE section_id = $1`, [sectionId]);
    for (const userId of ids) {
      await client.query(
        `INSERT INTO timekeeper_sections (user_id, section_id) VALUES ($1, $2)`,
        [userId, sectionId]
      );
    }
    await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, details)
       VALUES ($1, 'section.timekeepers', 'section', $2, $3::jsonb)`,
      [actor.id, String(sectionId), JSON.stringify({ userIds: ids })]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return { sectionId, userIds: ids };
}
