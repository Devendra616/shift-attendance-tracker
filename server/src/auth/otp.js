import crypto from 'node:crypto';
import { hashPassword, verifyPassword } from './passwords.js';

/**
 * @param {import('pg').Pool} db
 * @param {number} userId
 */
export async function createOtpChallenge(db, userId) {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  // OTP is numeric; hash via argon2 by temporarily skipping min-length on a synthetic hash
  const codeHash = await argon2HashCode(code);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  const res = await db.query(
    `INSERT INTO otp_challenges (user_id, code_hash, expires_at)
     VALUES ($1, $2, $3) RETURNING id`,
    [userId, codeHash, expiresAt.toISOString()]
  );
  return { challengeId: res.rows[0].id, code, expiresAt };
}

async function argon2HashCode(code) {
  // reuse argon2id via hashPassword after padding to satisfy min length for hashing only
  // Store hash of the exact 6-digit code using argon2 directly
  const argon2 = (await import('argon2')).default;
  return argon2.hash(code, { type: argon2.argon2id });
}

/**
 * @param {import('pg').Pool} db
 * @param {number} challengeId
 * @param {string} code
 */
export async function verifyOtpChallenge(db, challengeId, code) {
  const res = await db.query(`SELECT * FROM otp_challenges WHERE id = $1`, [challengeId]);
  const challenge = res.rows[0];
  if (!challenge) {
    const err = new Error('Invalid or expired OTP');
    err.status = 401;
    throw err;
  }
  if (challenge.consumed_at) {
    const err = new Error('OTP already used');
    err.status = 401;
    throw err;
  }
  if (new Date(challenge.expires_at).getTime() < Date.now()) {
    const err = new Error('OTP expired');
    err.status = 401;
    throw err;
  }
  if (challenge.attempts >= 5) {
    const err = new Error('Too many OTP attempts');
    err.status = 401;
    throw err;
  }

  const argon2 = (await import('argon2')).default;
  const ok = await argon2.verify(challenge.code_hash, String(code));
  await db.query(`UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = $1`, [challengeId]);
  if (!ok) {
    const err = new Error('Invalid or expired OTP');
    err.status = 401;
    throw err;
  }

  await db.query(`UPDATE otp_challenges SET consumed_at = NOW() WHERE id = $1`, [challengeId]);
  return challenge.user_id;
}

// silence unused import lint if bundlers complain
void hashPassword;
void verifyPassword;
