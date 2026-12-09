import { hashPassword, generateTemporaryPassword, validatePassword } from '../auth/passwords.js';
import { setSectionTimekeepers } from '../access/sectionAccess.js';

/**
 * @param {import('pg').Pool} db
 */
export async function listUsers(db) {
  const res = await db.query(
    `SELECT u.id, u.email, u.role, u.active, u.employee_id,
            e.employee_code, e.name AS employee_name
     FROM users u
     LEFT JOIN employees e ON e.id = u.employee_id
     ORDER BY u.email`
  );
  const sectionsRes = await db.query(
    `SELECT ts.user_id, s.id, s.name
     FROM timekeeper_sections ts
     JOIN sections s ON s.id = ts.section_id
     ORDER BY s.name`
  );
  const byUser = new Map();
  for (const row of sectionsRes.rows) {
    if (!byUser.has(row.user_id)) byUser.set(row.user_id, []);
    byUser.get(row.user_id).push({ id: row.id, name: row.name });
  }
  return res.rows.map((u) => ({
    id: u.id,
    email: u.email,
    role: u.role,
    active: u.active,
    employeeCode: u.employee_code ?? null,
    employeeName: u.employee_name ?? null,
    sections: byUser.get(u.id) || [],
  }));
}

/**
 * Link a roster employee to a new or reactivated timekeeper account.
 * @param {import('pg').Pool} db
 * @param {object} actor
 * @param {object} mailer
 * @param {{ employeeId: number, email: string, sectionIds: number[] }} input
 */
export async function assignTimekeeper(db, actor, mailer, input) {
  const employeeId = Number(input.employeeId);
  const email = String(input.email || '')
    .trim()
    .toLowerCase();
  const sectionIds = Array.isArray(input.sectionIds) ? input.sectionIds.map(Number) : [];

  if (!employeeId || !email || !sectionIds.length) {
    const err = new Error('employeeId, email, and sectionIds are required');
    err.status = 400;
    throw err;
  }

  const emp = await db.query(`SELECT * FROM employees WHERE id = $1`, [employeeId]);
  if (!emp.rows[0]) {
    const err = new Error('Employee not found');
    err.status = 404;
    throw err;
  }
  if (!emp.rows[0].active) {
    const err = new Error('Cannot assign an inactive employee');
    err.status = 400;
    throw err;
  }

  const linked = await db.query(
    `SELECT id FROM users WHERE employee_id = $1 AND active = TRUE`,
    [employeeId]
  );
  if (linked.rows[0]) {
    const err = new Error('Employee already has an active user account');
    err.status = 409;
    throw err;
  }

  const temp = generateTemporaryPassword();
  const passwordHash = await hashPassword(temp);

  const existingEmail = await db.query(`SELECT * FROM users WHERE LOWER(email) = $1`, [email]);
  let userId;
  if (existingEmail.rows[0]) {
    const u = existingEmail.rows[0];
    if (u.active && u.role === 'timekeeper') {
      const err = new Error('Email already belongs to an active account');
      err.status = 409;
      throw err;
    }
    await db.query(
      `UPDATE users SET password_hash = $2, role = 'timekeeper', employee_id = $3,
         must_change_password = TRUE, failed_attempts = 0, locked_until = NULL, active = TRUE
       WHERE id = $1`,
      [u.id, passwordHash, employeeId]
    );
    userId = u.id;
  } else {
    const created = await db.query(
      `INSERT INTO users (email, password_hash, role, employee_id, must_change_password, active)
       VALUES ($1, $2, 'timekeeper', $3, TRUE, TRUE) RETURNING id`,
      [email, passwordHash, employeeId]
    );
    userId = created.rows[0].id;
  }

  // Replace assignments for each section by merging onto existing section lists:
  // assign this user to each requested section (keeping other timekeepers).
  for (const sectionId of sectionIds) {
    const current = await db.query(
      `SELECT user_id FROM timekeeper_sections WHERE section_id = $1`,
      [sectionId]
    );
    const ids = new Set(current.rows.map((r) => r.user_id));
    ids.add(userId);
    await setSectionTimekeepers(db, actor, sectionId, [...ids]);
  }

  await mailer.sendMail({
    to: email,
    subject: 'Shift Attendance Tracker temporary password',
    text: `Your temporary password is ${temp}\nYou must change it on next login.`,
  });

  await db.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, details)
     VALUES ($1, 'timekeeper.assign', 'user', $2, $3::jsonb)`,
    [actor.id, String(userId), JSON.stringify({ employeeId, email, sectionIds })]
  );

  return { userId };
}

/**
 * Remove all section assignments and deactivate the timekeeper account.
 * @param {import('pg').Pool} db
 * @param {object} actor
 * @param {number} userId
 */
export async function unassignTimekeeper(db, actor, userId) {
  const userRes = await db.query(`SELECT * FROM users WHERE id = $1`, [userId]);
  const user = userRes.rows[0];
  if (!user) {
    const err = new Error('User not found');
    err.status = 404;
    throw err;
  }

  await db.query(`DELETE FROM timekeeper_sections WHERE user_id = $1`, [userId]);
  await db.query(`UPDATE users SET active = FALSE WHERE id = $1`, [userId]);
  await db.query(`DELETE FROM sessions WHERE user_id = $1`, [userId]);

  await db.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, details)
     VALUES ($1, 'timekeeper.unassign', 'user', $2, $3::jsonb)`,
    [actor.id, String(userId), JSON.stringify({ email: user.email })]
  );
}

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
    text: `Your temporary password is ${temp}\nYou must change it on next login.`,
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
