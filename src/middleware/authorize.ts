import type { NextFunction, Request, Response } from 'express';

import type { Role } from '../types/user.js';

/** Guards on the DB-derived role attached by verifyToken — run verifyToken first. */
export function requireRole(...roles: Role[]) {
  return (request: Request, response: Response, next: NextFunction): void => {
    if (!request.user) {
      response.status(401).json({ error: 'Unauthorized.' });
      return;
    }
    if (!roles.includes(request.user.role)) {
      response.status(403).json({ error: 'Insufficient permissions for this resource.' });
      return;
    }
    next();
  };
}

export const requireCustomer = requireRole('customer');
export const requireManager = requireRole('manager');
export const requireAdmin = requireRole('admin');
/** Helper-doc name kept for parity; admin is one allowed role here, not token-trusted. */
export const verifyAdmin = requireAdmin;
