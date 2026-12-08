import { Router } from 'express';
import { requireRole } from '../auth/middleware.js';
import { setSectionTimekeepers } from '../access/sectionAccess.js';

export function createAssignmentsRouter() {
  const router = Router();

  router.put('/:id/timekeepers', requireRole('admin'), async (req, res) => {
    try {
      const sectionId = Number(req.params.id);
      if (!Number.isInteger(sectionId) || sectionId <= 0) {
        return res.status(400).json({ error: 'Invalid section id' });
      }
      const result = await setSectionTimekeepers(
        req.app.locals.db,
        req.user,
        sectionId,
        req.body?.userIds ?? []
      );
      return res.json(result);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  return router;
}
