/**
 * @param {import('pg').Pool} db
 * @param {{ from: string, to: string, actorId?: number, limit?: number, offset?: number }} filters
 */
export async function listAudit(db, { from, to, actorId, limit = 100, offset = 0 }) {
  if (!from || !to) {
    const err = new Error('from and to are required');
    err.status = 400;
    throw err;
  }
  const values = [from, to];
  let actorClause = '';
  if (actorId != null) {
    values.push(actorId);
    actorClause = `AND a.actor_id = $${values.length}`;
  }
  const lim = Math.min(Number(limit) || 100, 500);
  const off = Number(offset) || 0;
  values.push(lim, off);

  const res = await db.query(
    `SELECT a.id, a.actor_id, u.email AS actor_email, a.action, a.target_type,
            a.target_id, a.details, a.created_at
     FROM audit_log a
     LEFT JOIN users u ON u.id = a.actor_id
     WHERE a.created_at >= $1::timestamptz
       AND a.created_at < ($2::date + INTERVAL '1 day')
       ${actorClause}
     ORDER BY a.id DESC
     LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values
  );

  return res.rows.map((row) => ({
    id: row.id,
    actorId: row.actor_id,
    actorEmail: row.actor_email,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    details: row.details,
    createdAt: row.created_at,
  }));
}
