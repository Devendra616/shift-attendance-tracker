import { hashPassword, generateTemporaryPassword, validatePassword } from '../auth/passwords.js';

/**
 * @param {import('pg').Pool} db
 * @param {object} actor
 * @param {{ email: string, password: string, role: string, employeeId?: number|null }} input
 */
export async function createUser(db, actor, input) {
  validatePassword(input.password);
  const passwordHash = await hashPassword(input.password);
  const res = await db.query(
    `INSERT INTO users (email, password_hash, role, employee_id, must_change_password, active)
     VALUES ($1, $2, $3, $4, TRUE, TRUE) RETURNING id, email, role, active`,
    [input.email, passwordHash, input.role, input.employeeId ?? null]
  );
  await db.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, details)
     VALUES ($1, 'user.create', 'user', $2, $3::jsonb)`,
    [actor.id, String(res.rows[0].id), JSON.stringify({ email: input.email, role: input.role })]
  );
  return res.rows[0];
}

/**
 * @param {import('pg').Pool} db
 * @param {object} actor
 * @param {number} userId
 * @param {object} mailer
 */
export async function resetPassword(db, actor, userId, mailer) {
  const userRes = await db.query(`SELECT * FROM users WHERE id = $1`, [userId]);
  const user = userRes.rows[0];
  if (!user) {
    const err = new Error('User not found');
    err.status = 404;
    throw err;
  }
  const temp = generateTemporaryPassword();
  const passwordHash = await hashPassword(temp);
  await db.query(
    `UPDATE users SET password_hash = $2, must_change_password = TRUE,
       failed_attempts = 0, locked_until = NULL WHERE id = $1`,
    [userId, passwordHash]
  );
  await mailer.sendMail({
    to: user.email,
    subject: 'Shift Attendance Tracker temporary password',
    text: `Your temporary password is ${temp}. You must change it on next login.`,
  });
  await db.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, details)
     VALUES ($1, 'user.reset_password', 'user', $2, '{}'::jsonb)`,
    [actor.id, String(userId)]
  );
  return { ok: true };
}

/**
 * @param {import('pg').Pool} db
 * @param {object} actor
 * @param {number} userId
 * @param {{ role?: string, active?: boolean }} patch
 */
export async function patchUser(db, actor, userId, patch) {
  const fields = [];
  const values = [userId];
  if (patch.role !== undefined) {
    values.push(patch.role);
    fields.push(`role = $${values.length}`);
  }
  if (patch.active !== undefined) {
    values.push(patch.active);
    fields.push(`active = $${values.length}`);
  }
  if (!fields.length) {
    const err = new Error('No fields to update');
    err.status = 400;
    throw err;
  }
  const res = await db.query(
    `UPDATE users SET ${fields.join(', ')} WHERE id = $1
     RETURNING id, email, role, active`,
    values
  );
  if (!res.rows[0]) {
    const err = new Error('User not found');
    err.status = 404;
    throw err;
  }
  await db.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, details)
     VALUES ($1, 'user.patch', 'user', $2, $3::jsonb)`,
    [actor.id, String(userId), JSON.stringify(patch)]
  );
  return res.rows[0];
}
