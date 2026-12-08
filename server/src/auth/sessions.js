import crypto from 'node:crypto';

export const SESSION_COOKIE = 'sat_session';
export const TRUSTED_COOKIE = 'sat_trusted';
export const CSRF_HEADER = 'x-csrf-token';

/**
 * @param {import('pg').Pool} db
 * @param {number} userId
 * @param {number} [ttlHours]
 */
export async function createSession(db, userId, ttlHours = 12) {
  const id = crypto.randomBytes(32).toString('hex');
  const csrfToken = crypto.randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000);
  await db.query(
    `INSERT INTO sessions (id, user_id, csrf_token, expires_at) VALUES ($1, $2, $3, $4)`,
    [id, userId, csrfToken, expiresAt.toISOString()]
  );
  return { id, csrfToken, expiresAt };
}

/**
 * @param {import('pg').Pool} db
 * @param {string} sessionId
 */
export async function getSessionUser(db, sessionId) {
  if (!sessionId) return null;
  const res = await db.query(
    `SELECT s.id AS session_id, s.csrf_token, s.expires_at,
            u.id, u.email, u.role, u.must_change_password, u.active, u.employee_id
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.id = $1`,
    [sessionId]
  );
  const row = res.rows[0];
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await db.query(`DELETE FROM sessions WHERE id = $1`, [sessionId]);
    return null;
  }
  if (!row.active) return null;
  return row;
}

/**
 * @param {import('pg').Pool} db
 * @param {string} sessionId
 */
export async function destroySession(db, sessionId) {
  if (!sessionId) return;
  await db.query(`DELETE FROM sessions WHERE id = $1`, [sessionId]);
}

/**
 * @param {import('pg').Pool} db
 * @param {number} userId
 * @param {number} hours
 */
export async function createTrustedDevice(db, userId, hours) {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);
  await db.query(
    `INSERT INTO trusted_devices (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
    [userId, tokenHash, expiresAt.toISOString()]
  );
  return { token, expiresAt };
}

/**
 * @param {import('pg').Pool} db
 * @param {number} userId
 * @param {string} token
 */
export async function isTrustedDeviceValid(db, userId, token) {
  if (!token) return false;
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const res = await db.query(
    `SELECT id FROM trusted_devices
     WHERE user_id = $1 AND token_hash = $2 AND expires_at > NOW()`,
    [userId, tokenHash]
  );
  return res.rows.length > 0;
}

/**
 * @param {object} config
 */
export function cookieOptions(config, expiresAt) {
  const secure = config.NODE_ENV === 'production' || config.NODE_ENV === 'development';
  return {
    httpOnly: true,
    secure: config.NODE_ENV !== 'test',
    sameSite: 'strict',
    path: '/',
    expires: expiresAt,
  };
}
