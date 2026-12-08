import { Router } from 'express';
import { requireRole } from '../auth/middleware.js';
import { parseRosterFile } from '../roster/parseRoster.js';
import { previewRoster, commitRoster } from '../roster/importRoster.js';

export function createRosterRouter() {
  const router = Router();

  router.post('/preview', requireRole('admin'), async (req, res) => {
    try {
      const { filename, contentBase64 } = req.body || {};
      if (!contentBase64 || !filename) {
        return res.status(400).json({ error: 'filename and contentBase64 required' });
      }
      const buffer = Buffer.from(contentBase64, 'base64');
      const parsed = await parseRosterFile(buffer, filename);
      if (parsed.errors.length) {
        return res.status(422).json({ errors: parsed.errors, rows: parsed.rows });
      }
      const preview = await previewRoster(req.app.locals.db, parsed.rows);
      return res.json({ ...preview, rowCount: parsed.rows.length });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/commit', requireRole('admin'), async (req, res) => {
    try {
      const { filename, contentBase64 } = req.body || {};
      if (!contentBase64 || !filename) {
        return res.status(400).json({ error: 'filename and contentBase64 required' });
      }
      const buffer = Buffer.from(contentBase64, 'base64');
      const parsed = await parseRosterFile(buffer, filename);
      if (parsed.errors.length) {
        return res.status(422).json({ errors: parsed.errors });
      }
      const result = await commitRoster(req.app.locals.db, parsed.rows, req.user.id);
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  return router;
}
