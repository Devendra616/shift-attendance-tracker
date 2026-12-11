import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { createRosterRouter } from './routes/roster.js';
import { createAuthRouter } from './routes/auth.js';
import { createAdminUsersRouter } from './routes/adminUsers.js';
import { createAssignmentsRouter } from './routes/assignments.js';
import { createShiftsRouter, createAdminShiftsRouter } from './routes/shifts.js';
import { createRollcallRouter } from './routes/rollcall.js';
import { createAdminRouter } from './routes/admin.js';
import { createReportsRouter } from './routes/reports.js';
import {
  sessionMiddleware,
  csrfMiddleware,
  passwordChangeGate,
} from './auth/middleware.js';

/**
 * @param {{ db?: unknown, mailer?: unknown, config: object, authMiddleware?: Function }} deps
 * @returns {import('express').Application}
 */
export function createApp(deps) {
  const app = express();

  app.locals.db = deps.db;
  app.locals.mailer = deps.mailer;
  app.locals.config = deps.config;

  app.use(helmet());
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  if (typeof deps.authMiddleware === 'function') {
    app.use(deps.authMiddleware);
  } else {
    app.use(sessionMiddleware);
  }

  app.use(csrfMiddleware);
  app.use(passwordChangeGate);

  app.get('/api/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.use('/api/auth', createAuthRouter());
  app.use('/api/shifts', createShiftsRouter());
  app.use('/api/rollcall', createRollcallRouter());
  app.use('/api/admin', createAdminRouter());
  app.use('/api/admin/roster', createRosterRouter());
  app.use('/api/admin/users', createAdminUsersRouter());
  app.use('/api/admin/sections', createAssignmentsRouter());
  app.use('/api/admin/shifts', createAdminShiftsRouter());
  app.use('/api/reports', createReportsRouter());

  return app;
}
