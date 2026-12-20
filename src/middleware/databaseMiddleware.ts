import type { NextFunction, Request, Response } from 'express';

import { connectToMongoDB } from '../config/db.js';

/** Ensures the database is reachable before module routes run (A9 pattern). */
export async function databaseMiddleware(
  _request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    await connectToMongoDB();
    next();
  } catch (error) {
    console.error('MongoDB connection error:', error instanceof Error ? error.message : error);
    response.status(503).json({ error: 'Database unavailable.' });
  }
}
