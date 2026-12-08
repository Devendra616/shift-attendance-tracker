import argon2 from 'argon2';

/**
 * @param {string} plain
 */
export function validatePassword(plain) {
  if (typeof plain !== 'string' || plain.length < 6) {
    const err = new Error('Password must be at least 6 characters');
    err.status = 400;
    throw err;
  }
}

/**
 * @param {string} plain
 */
export async function hashPassword(plain) {
  validatePassword(plain);
  return argon2.hash(plain, { type: argon2.argon2id });
}

/**
 * @param {string} plain
 * @param {string} hash
 */
export async function verifyPassword(plain, hash) {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

/**
 * @param {number} length
 */
export function generateTemporaryPassword(length = 12) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}
