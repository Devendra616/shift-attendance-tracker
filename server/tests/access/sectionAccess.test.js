import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { resetTestDatabase, createAppPool, createOwnerPool } from '../helpers/db.js';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import {
  canEditSection,
  assertSectionAccess,
} from '../../src/access/sectionAccess.js';
import { CSRF_HEADER } from '../../src/auth/sessions.js';

const TEST_CSRF = 'test-csrf-token';

const config = loadConfig({
  DATABASE_URL: 'postgres://attendance_app:changeme@localhost:5432/attendance_test',
  SESSION_SECRET: 'test-secret',
  SMTP_HOST: 'smtp.office365.com',
  SMTP_FROM: 'devsingh@nmdc.co.in',
  APP_TIMEZONE: 'Asia/Kolkata',
  NODE_ENV: 'test',
});

describe('sectionAccess', () => {
  /** @type {import('pg').Pool} */
  let db;
  /** @type {import('pg').Pool} */
  let owner;
  let app;
  let adminId;
  let primaryId;
  let backupId;
  let managementId;
  let sectionA;
  let sectionB;

  beforeAll(async () => {
    await resetTestDatabase();
    db = createAppPool();
    owner = createOwnerPool();

    const sections = await owner.query(
      `SELECT s.id, s.name FROM sections s
       JOIN departments d ON d.id = s.department_id
       WHERE d.name = 'Civil' AND s.name IN ('Civil', 'Civil Office')
       ORDER BY s.name`
    );
    sectionA = sections.rows.find((r) => r.name === 'Civil').id;
    sectionB = sections.rows.find((r) => r.name === 'Civil Office').id;

    const admin = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('admin@test.local', 'x', 'admin') RETURNING id`
    );
    adminId = admin.rows[0].id;
    const primary = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('primary@test.local', 'x', 'timekeeper') RETURNING id`
    );
    primaryId = primary.rows[0].id;
    const backup = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('backup@test.local', 'x', 'timekeeper') RETURNING id`
    );
    backupId = backup.rows[0].id;
    const mgmt = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('mgmt@test.local', 'x', 'management') RETURNING id`
    );
    managementId = mgmt.rows[0].id;
  }, 60000);

  afterAll(async () => {
    await db?.end();
    await owner?.end();
  });

  beforeEach(async () => {
    await owner.query('DELETE FROM timekeeper_sections');
    await owner.query(`DELETE FROM audit_log WHERE action = 'section.timekeepers'`);

    app = createApp({
      db,
      config,
      authMiddleware: (req, _res, next) => {
        req.user = { id: adminId, role: 'admin' };
        req.csrfToken = TEST_CSRF;
        next();
      },
    });
  });

  async function assign(sectionId, userIds) {
    const res = await request(app)
      .put(`/api/admin/sections/${sectionId}/timekeepers`)
      .set(CSRF_HEADER, TEST_CSRF)
      .send({ userIds });
    expect(res.status).toBe(200);
    return res.body;
  }

  it('timekeeper reaches own section', async () => {
    await assign(sectionA, [primaryId]);
    const user = { id: primaryId, role: 'timekeeper' };
    await expect(assertSectionAccess(db, user, sectionA)).resolves.toBeUndefined();
    expect(await canEditSection(db, user, sectionA)).toBe(true);
  });

  it('timekeeper gets 403 on a section not assigned', async () => {
    await assign(sectionA, [primaryId]);
    const user = { id: primaryId, role: 'timekeeper' };
    expect(await canEditSection(db, user, sectionB)).toBe(false);
    await expect(assertSectionAccess(db, user, sectionB)).rejects.toMatchObject({
      status: 403,
    });
  });

  it('management gets 403 on any write', async () => {
    await assign(sectionA, [primaryId]);
    const user = { id: managementId, role: 'management' };
    expect(await canEditSection(db, user, sectionA)).toBe(false);
    await expect(assertSectionAccess(db, user, sectionA)).rejects.toMatchObject({
      status: 403,
    });
  });

  it('backup timekeeper has the same access as primary', async () => {
    await assign(sectionA, [primaryId, backupId]);
    const primary = { id: primaryId, role: 'timekeeper' };
    const backup = { id: backupId, role: 'timekeeper' };
    expect(await canEditSection(db, primary, sectionA)).toBe(true);
    expect(await canEditSection(db, backup, sectionA)).toBe(true);
    await expect(assertSectionAccess(db, backup, sectionA)).resolves.toBeUndefined();
  });

  it('removing an assignment takes effect on the next request', async () => {
    await assign(sectionA, [primaryId, backupId]);
    const user = { id: backupId, role: 'timekeeper' };
    expect(await canEditSection(db, user, sectionA)).toBe(true);

    await assign(sectionA, [primaryId]);
    expect(await canEditSection(db, user, sectionA)).toBe(false);
    await expect(assertSectionAccess(db, user, sectionA)).rejects.toMatchObject({
      status: 403,
    });

    const audit = await db.query(
      `SELECT details FROM audit_log WHERE action = 'section.timekeepers' ORDER BY id DESC LIMIT 1`
    );
    expect(audit.rows[0].details.userIds).toEqual([primaryId]);
  });
});
