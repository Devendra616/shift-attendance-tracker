/**
 * @param {import('pg').Pool} db
 * @param {object} actor
 * @param {number} submissionId
 * @param {string} reason
 */
export async function unlockSubmission(db, actor, submissionId, reason) {
  if (!reason || !String(reason).trim()) {
    const err = new Error('Unlock reason is required');
    err.status = 422;
    throw err;
  }

  const existing = await db.query(`SELECT * FROM submissions WHERE id = $1`, [submissionId]);
  if (!existing.rows[0]) {
    const err = new Error('Submission not found');
    err.status = 404;
    throw err;
  }
  if (existing.rows[0].unlocked_at) {
    const err = new Error('Submission is already unlocked');
    err.status = 409;
    throw err;
  }

  await db.query(
    `UPDATE submissions
     SET unlocked_at = NOW(), unlock_reason = $2
     WHERE id = $1`,
    [submissionId, String(reason).trim()]
  );

  await db.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, details)
     VALUES ($1, 'submission.unlock', 'submission', $2, $3::jsonb)`,
    [
      actor.id,
      String(submissionId),
      JSON.stringify({
        reason: String(reason).trim(),
        entry_date: existing.rows[0].entry_date,
        shift: existing.rows[0].shift,
        section_id: existing.rows[0].section_id,
      }),
    ]
  );
}
