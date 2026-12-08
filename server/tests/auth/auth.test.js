import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { resetTestDatabase, createAppPool, createOwnerPool } from '../helpers/db.js';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { hashPassword } from '../../src/auth/passwords.js';
import { createFakeMailer } from '../../src/auth/mailer.js';
import { CSRF_HEADER } from '../../src/auth/sessions.js';

const config = loadConfig({
  DATABASE_URL: 'postgres://attendance_app:changeme@localhost:5432/attendance_test',
  SESSION_SECRET: 'test-secret',
  SMTP_HOST: 'smtp.office365.com',
  SMTP_FROM: 'devsingh@nmdc.co.in',
  APP_TIMEZONE: 'Asia/Kolkata',
  OTP_REMEMBER_HOURS: '12',
  NODE_ENV: 'test',
});

describe('auth', () => {
  /** @type {import('pg').Pool} */
  let db;
  /** @type {import('pg').Pool} */
  let owner;
  let mailer;
  let app;
  let userId;

  beforeAll(async () => {
    await resetTestDatabase();
    db = createAppPool();
    owner = createOwnerPool();
  }, 60000);

  afterAll(async () => {
    await db?.end();
    await owner?.end();
  });

  beforeEach(async () => {
    await owner.query('DELETE FROM trusted_devices');
    await owner.query('DELETE FROM sessions');
    await owner.query('DELETE FROM otp_challenges');
    await owner.query('DELETE FROM audit_log');
    await owner.query('DELETE FROM users');

    const passwordHash = await hashPassword('secret1');
    const user = await owner.query(
      `INSERT INTO users (email, password_hash, role, must_change_password, active)
       VALUES ('tk@test.local', $1, 'timekeeper', FALSE, TRUE) RETURNING id`,
      [passwordHash]
    );
    userId = user.rows[0].id;

    mailer = createFakeMailer();
    app = createApp({ db, config, mailer });
  });

  it('rejects passwords shorter than 6', async () => {
    const passwordHash = await hashPassword('secret1');
    const admin = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('admin@test.local', $1, 'admin') RETURNING id`,
      [passwordHash]
    );
    // login admin via OTP flow
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'admin@test.local', password: 'secret1' });
    expect(login.body.challengeId).toBeTruthy();
    const code = mailer.sent.at(-1).text.match(/(\d{6})/)[1];
    const verify = await request(app)
      .post('/api/auth/verify-otp')
      .send({ challengeId: login.body.challengeId, code });
    const agent = request.agent(app);
    // set cookies manually
    const cookies = verify.headers['set-cookie'];
    const res = await request(app)
      .post('/api/admin/users')
      .set('Cookie', cookies)
      .set(CSRF_HEADER, verify.body.csrfToken)
      .send({ email: 'new@test.local', password: '123', role: 'management' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/6/);
    void admin;
  });

  it('5 failed logins lock the account for 10 minutes', async () => {
    for (let i = 0; i < 5; i += 1) {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: 'tk@test.local', password: 'wrongpass' });
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('Invalid email or password');
    }
    const locked = await db.query(`SELECT locked_until FROM users WHERE id = $1`, [userId]);
    expect(locked.rows[0].locked_until).toBeTruthy();
    const still = await request(app)
      .post('/api/auth/login')
      .send({ email: 'tk@test.local', password: 'secret1' });
    expect(still.status).toBe(401);
  });

  it('wrong and unknown email return the same error', async () => {
    const a = await request(app)
      .post('/api/auth/login')
      .send({ email: 'tk@test.local', password: 'nope' });
    const b = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@test.local', password: 'secret1' });
    expect(a.body.error).toBe(b.body.error);
  });

  it('OTP expires after 10 minutes and cannot be reused', async () => {
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'tk@test.local', password: 'secret1' });
    const challengeId = login.body.challengeId;
    const code = mailer.sent.at(-1).text.match(/(\d{6})/)[1];

    await owner.query(
      `UPDATE otp_challenges SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`,
      [challengeId]
    );
    const expired = await request(app)
      .post('/api/auth/verify-otp')
      .send({ challengeId, code });
    expect(expired.status).toBe(401);

    // fresh challenge
    mailer.sent.length = 0;
    await owner.query(`UPDATE otp_challenges SET expires_at = NOW() + INTERVAL '10 minutes' WHERE id = $1`, [
      challengeId,
    ]);
    // create new login
    const login2 = await request(app)
      .post('/api/auth/login')
      .send({ email: 'tk@test.local', password: 'secret1' });
    const code2 = mailer.sent.at(-1).text.match(/(\d{6})/)[1];
    const first = await request(app)
      .post('/api/auth/verify-otp')
      .send({ challengeId: login2.body.challengeId, code: code2 });
    expect(first.status).toBe(200);
    const second = await request(app)
      .post('/api/auth/verify-otp')
      .send({ challengeId: login2.body.challengeId, code: code2 });
    expect(second.status).toBe(401);
  });

  it('trusted device skips OTP within OTP_REMEMBER_HOURS', async () => {
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'tk@test.local', password: 'secret1' });
    const code = mailer.sent.at(-1).text.match(/(\d{6})/)[1];
    const verify = await request(app)
      .post('/api/auth/verify-otp')
      .send({ challengeId: login.body.challengeId, code });
    const cookies = verify.headers['set-cookie'];

    mailer.sent.length = 0;
    const again = await request(app)
      .post('/api/auth/login')
      .set('Cookie', cookies)
      .send({ email: 'tk@test.local', password: 'secret1' });
    expect(again.body.otpRequired).toBe(false);
    expect(again.body.csrfToken).toBeTruthy();
    expect(mailer.sent).toHaveLength(0);
  });

  it('must_change_password can only call change-password', async () => {
    await owner.query(`UPDATE users SET must_change_password = TRUE WHERE id = $1`, [userId]);
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'tk@test.local', password: 'secret1' });
    const code = mailer.sent.at(-1).text.match(/(\d{6})/)[1];
    const verify = await request(app)
      .post('/api/auth/verify-otp')
      .send({ challengeId: login.body.challengeId, code });
    const cookies = verify.headers['set-cookie'];

    const blocked = await request(app)
      .get('/api/admin/roster/preview')
      .set('Cookie', cookies)
      .set(CSRF_HEADER, verify.body.csrfToken);
    // GET preview doesn't exist as GET - use a protected mutating-ish path via /api/auth/me is allowed
    const me = await request(app).get('/api/auth/me').set('Cookie', cookies);
    expect(me.status).toBe(200);

    const roster = await request(app)
      .post('/api/admin/roster/preview')
      .set('Cookie', cookies)
      .set(CSRF_HEADER, verify.body.csrfToken)
      .send({});
    expect(roster.status).toBe(403);
    expect(roster.body.error).toMatch(/Password change required/i);
  });

  it('requireRole blocks the wrong role with 403', async () => {
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'tk@test.local', password: 'secret1' });
    const code = mailer.sent.at(-1).text.match(/(\d{6})/)[1];
    const verify = await request(app)
      .post('/api/auth/verify-otp')
      .send({ challengeId: login.body.challengeId, code });
    const cookies = verify.headers['set-cookie'];
    const res = await request(app)
      .post('/api/admin/users')
      .set('Cookie', cookies)
      .set(CSRF_HEADER, verify.body.csrfToken)
      .send({ email: 'x@test.local', password: 'secret1', role: 'management' });
    expect(res.status).toBe(403);
  });

  it('state-changing request without CSRF header is rejected', async () => {
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'tk@test.local', password: 'secret1' });
    const code = mailer.sent.at(-1).text.match(/(\d{6})/)[1];
    const verify = await request(app)
      .post('/api/auth/verify-otp')
      .send({ challengeId: login.body.challengeId, code });
    const cookies = verify.headers['set-cookie'];
    const res = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', cookies);
    expect(res.status).toBe(403);
  });

  it('login is rate limited', async () => {
    // Create a dedicated app with a very low limit by hitting the limiter max
    // The limiter allows 20; hammer beyond that.
    let limited = false;
    for (let i = 0; i < 25; i += 1) {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: 'tk@test.local', password: 'wrong' });
      if (res.status === 429) {
        limited = true;
        break;
      }
    }
    expect(limited).toBe(true);
  });
});
