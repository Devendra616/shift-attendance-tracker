import express from 'express';
import helmet from 'helmet';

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

  app.get('/api/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  return app;
}
