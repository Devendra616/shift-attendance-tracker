import { Router } from 'express';
import { requireRole } from '../auth/middleware.js';
import { createUser, resetPassword, patchUser, listUsers } from '../admin/users.js';

export function createAdminUsersRouter() {
  const router = Router();

  router.get('/', requireRole('admin'), async (req, res) => {
    try {
      const users = await listUsers(req.app.locals.db);
      return res.json({ users });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.post('/', requireRole('admin'), async (req, res) => {
    try {
      const user = await createUser(req.app.locals.db, req.user, req.body || {});
      return res.status(201).json(user);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.post('/:id/reset-password', requireRole('admin'), async (req, res) => {
    try {
      const result = await resetPassword(
        req.app.locals.db,
        req.user,
        Number(req.params.id),
        req.app.locals.mailer
      );
      return res.json(result);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.patch('/:id', requireRole('admin'), async (req, res) => {
    try {
      const user = await patchUser(req.app.locals.db, req.user, Number(req.params.id), req.body || {});
      return res.json(user);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  return router;
}
