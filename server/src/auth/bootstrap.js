import { hashPassword } from "./passwords.js";

/**
 * Ensure bootstrap admin exists when BOOTSTRAP_ADMIN_PASSWORD is set.
 * @param {import('pg').Pool} db
 * @param {object} config
 */
export async function ensureBootstrapAdmin(db, config) {
  const password = config.BOOTSTRAP_ADMIN_PASSWORD;
  if (!password) return;

  const email = "devendra.fe@gmail.com";
  const existing = await db.query(`SELECT id FROM users WHERE email = $1`, [
    email,
  ]);
  if (existing.rows[0]) return;

  const passwordHash = await hashPassword(password);
  await db.query(
    `INSERT INTO users (email, password_hash, role, must_change_password, active)
     VALUES ($1, $2, 'admin', TRUE, TRUE)`,
    [email, passwordHash],
  );
}
