import express from 'express';
import helmet from 'helmet';
import { createRosterRouter } from './routes/roster.js';

/**
 * @param {{ db?: unknown, mailer?: unknown, config: object }} deps
 * @returns {import('express').Application}
 */
export function createApp(deps) {
  const app = express();

  app.locals.db = deps.db;
  app.locals.mailer = deps.mailer;
  app.locals.config = deps.config;

  app.use(helmet());
  app.use(express.json({ limit: '1mb' }));

  // Test/helper hook: inject user before routes (Task 4 replaces with session auth)
  if (typeof deps.authMiddleware === 'function') {
    app.use(deps.authMiddleware);
  }

  app.get('/api/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.use('/api/admin/roster', createRosterRouter());

  return app;
}
