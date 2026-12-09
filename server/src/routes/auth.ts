import { Request, Response, Router } from 'express';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth.js';
import {
  loginUser,
  logoutSessionToken,
  registerUserProfile,
} from '../services/authService.js';
import { ensureUserReviewMemoryStandard } from '../services/reviewMemoryService.js';

const router = Router();

router.post('/register', (req: Request, res: Response) => {
  try {
    const { username, displayName, password } = req.body as {
      username?: string;
      displayName?: string;
      password?: string;
    };

    const result = registerUserProfile({
      username: username || '',
      displayName: displayName || undefined,
      password: password || '',
    });
    ensureUserReviewMemoryStandard(result.user.id);
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to create user profile.',
    });
  }
});

router.post('/login', (req: Request, res: Response) => {
  try {
    const { identifier, username, password } = req.body as {
      identifier?: string;
      username?: string;
      password?: string;
    };

    const result = loginUser({
      identifier: identifier || username || '',
      password: password || '',
    });
    res.json(result);
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Invalid login credentials.',
    });
  }
});

router.post('/logout', requireAuth, (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  if (authReq.authToken) {
    logoutSessionToken(authReq.authToken);
  }
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  res.json({ user: authReq.authUser });
});

export default router;
