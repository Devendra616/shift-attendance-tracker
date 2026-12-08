import { getSessionUser, SESSION_COOKIE, CSRF_HEADER } from './sessions.js';

/**
 * @param {...string} roles
 */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    return next();
  };
}

export function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  return next();
}

/**
 * Load session user from cookie into req.user
 */
export function sessionMiddleware(req, res, next) {
  const db = req.app.locals.db;
  if (!db) return next();

  const sessionId = req.cookies?.[SESSION_COOKIE];
  getSessionUser(db, sessionId)
    .then((user) => {
      if (user) {
        req.user = {
          id: user.id,
          email: user.email,
          role: user.role,
          must_change_password: user.must_change_password,
          employee_id: user.employee_id,
        };
        req.csrfToken = user.csrf_token;
        req.sessionId = user.session_id;
      }
      next();
    })
    .catch(next);
}

/**
 * Reject state-changing requests without matching CSRF header
 */
export function csrfMiddleware(req, res, next) {
  const method = req.method.toUpperCase();
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return next();

  // Allow unauthenticated auth endpoints without CSRF
  const path = req.path || '';
  if (
    path.startsWith('/api/auth/login') ||
    path.startsWith('/api/auth/verify-otp') ||
    path === '/api/health'
  ) {
    return next();
  }

  if (!req.user) return next();

  const header = req.get(CSRF_HEADER);
  if (!header || header !== req.csrfToken) {
    return res.status(403).json({ error: 'CSRF token missing or invalid' });
  }
  return next();
}

/**
 * Users with must_change_password may only hit change-password / logout / me
 */
export function passwordChangeGate(req, res, next) {
  if (!req.user?.must_change_password) return next();
  const path = req.path || '';
  const allowed = [
    '/api/auth/change-password',
    '/api/auth/logout',
    '/api/auth/me',
  ];
  if (allowed.some((p) => path === p || path.startsWith(p + '?'))) {
    return next();
  }
  return res.status(403).json({ error: 'Password change required' });
}
