import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { verifyPassword, hashPassword, validatePassword } from '../auth/passwords.js';
import { createOtpChallenge, verifyOtpChallenge } from '../auth/otp.js';
import {
  createSession,
  destroySession,
  createTrustedDevice,
  isTrustedDeviceValid,
  cookieOptions,
  SESSION_COOKIE,
  TRUSTED_COOKIE,
} from '../auth/sessions.js';

const LOGIN_ERROR = 'Invalid email or password';

export function createAuthRouter() {
  const router = Router();

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many login attempts' },
  });

  router.post('/login', loginLimiter, async (req, res) => {
    const db = req.app.locals.db;
    const mailer = req.app.locals.mailer;
    const config = req.app.locals.config;
    const { email, password } = req.body || {};

    try {
      const result = await db.query(`SELECT * FROM users WHERE LOWER(email) = LOWER($1)`, [
        String(email || ''),
      ]);
      const user = result.rows[0];

      if (!user || !user.active) {
        return res.status(401).json({ error: LOGIN_ERROR });
      }

      if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
        return res.status(401).json({ error: LOGIN_ERROR });
      }

      const ok = await verifyPassword(String(password || ''), user.password_hash);
      if (!ok) {
        const attempts = user.failed_attempts + 1;
        const lockedUntil =
          attempts >= 5 ? new Date(Date.now() + 10 * 60 * 1000).toISOString() : null;
        await db.query(
          `UPDATE users SET failed_attempts = $2, locked_until = $3 WHERE id = $1`,
          [user.id, attempts >= 5 ? 0 : attempts, lockedUntil]
        );
        return res.status(401).json({ error: LOGIN_ERROR });
      }

      await db.query(
        `UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = $1`,
        [user.id]
      );

      const trusted = req.cookies?.[TRUSTED_COOKIE];
      const rememberHours = config.OTP_REMEMBER_HOURS || 12;
      if (await isTrustedDeviceValid(db, user.id, trusted)) {
        const session = await createSession(db, user.id);
        res.cookie(SESSION_COOKIE, session.id, cookieOptions(config, session.expiresAt));
        return res.json({
          otpRequired: false,
          csrfToken: session.csrfToken,
          user: {
            id: user.id,
            email: user.email,
            role: user.role,
            mustChangePassword: user.must_change_password,
          },
        });
      }

      const challenge = await createOtpChallenge(db, user.id);
      await mailer.sendMail({
        to: user.email,
        subject: 'Shift Attendance Tracker OTP',
        text: `Your one-time code is ${challenge.code}. It expires in 10 minutes.`,
      });

      return res.json({ otpRequired: true, challengeId: challenge.challengeId });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/verify-otp', async (req, res) => {
    const db = req.app.locals.db;
    const config = req.app.locals.config;
    const { challengeId, code } = req.body || {};
    try {
      const userId = await verifyOtpChallenge(db, Number(challengeId), String(code || ''));
      const userRes = await db.query(`SELECT * FROM users WHERE id = $1`, [userId]);
      const user = userRes.rows[0];
      const session = await createSession(db, userId);
      const trusted = await createTrustedDevice(db, userId, config.OTP_REMEMBER_HOURS || 12);

      res.cookie(SESSION_COOKIE, session.id, cookieOptions(config, session.expiresAt));
      res.cookie(TRUSTED_COOKIE, trusted.token, cookieOptions(config, trusted.expiresAt));

      return res.json({
        csrfToken: session.csrfToken,
        user: {
          id: user.id,
          email: user.email,
          role: user.role,
          mustChangePassword: user.must_change_password,
        },
      });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.post('/change-password', async (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    const db = req.app.locals.db;
    const { currentPassword, newPassword } = req.body || {};
    try {
      validatePassword(String(newPassword || ''));
      const userRes = await db.query(`SELECT * FROM users WHERE id = $1`, [req.user.id]);
      const user = userRes.rows[0];
      const ok = await verifyPassword(String(currentPassword || ''), user.password_hash);
      if (!ok) return res.status(401).json({ error: 'Current password is incorrect' });
      const passwordHash = await hashPassword(String(newPassword));
      await db.query(
        `UPDATE users SET password_hash = $2, must_change_password = FALSE WHERE id = $1`,
        [user.id, passwordHash]
      );
      return res.json({ ok: true });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.post('/logout', async (req, res) => {
    const db = req.app.locals.db;
    const config = req.app.locals.config;
    await destroySession(db, req.sessionId || req.cookies?.[SESSION_COOKIE]);
    res.clearCookie(SESSION_COOKIE, cookieOptions(config, new Date(0)));
    return res.json({ ok: true });
  });

  router.get('/me', (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    return res.json({
      user: {
        id: req.user.id,
        email: req.user.email,
        role: req.user.role,
        mustChangePassword: req.user.must_change_password,
      },
      csrfToken: req.csrfToken,
    });
  });

  return router;
}
