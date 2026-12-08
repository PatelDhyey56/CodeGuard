import { NextFunction, Request, Response } from 'express';
import { authenticateSessionToken } from '../services/authService.js';
import { PublicUserDto } from '../types/index.js';

export interface AuthenticatedRequest extends Request {
  authUser?: PublicUserDto;
  authToken?: string;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return null;
  }
  const token = header.slice('Bearer '.length).trim();
  return token || null;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please log in to continue.' });
    return;
  }

  const user = authenticateSessionToken(token);
  if (!user) {
    res.status(401).json({ error: 'Session expired or invalid. Please log in again.' });
    return;
  }

  const authReq = req as AuthenticatedRequest;
  authReq.authUser = user;
  authReq.authToken = token;
  next();
}
