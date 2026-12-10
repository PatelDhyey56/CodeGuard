import { Request, Response, Router } from 'express';
import {
  createUserGitCredential,
  deleteUserGitCredential,
  getDecryptedUserGitCredentialToken,
  getUserGitCredentialById,
  listUserGitCredentials,
  setDefaultUserGitCredential,
  updateUserGitCredential,
} from '../db/database.js';
import { AuthenticatedRequest } from '../middleware/auth.js';
import { verifyGitAccountToken } from '../services/gitProvider.js';
import { GitCredentialProvider } from '../types/index.js';

const router = Router();

router.get('/', (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    if (!userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const providerParam = req.query.provider ? String(req.query.provider) : undefined;
    const provider =
      providerParam === 'github' || providerParam === 'gitlab' ? providerParam : undefined;
    const credentials = listUserGitCredentials(userId, provider);
    res.json({ credentials });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load Git accounts and keys.',
    });
  }
});

router.post('/', async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    if (!userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const body = (req.body || {}) as {
      provider?: GitCredentialProvider;
      label?: string;
      gitUsername?: string;
      hostUrl?: string;
      authType?: 'pat' | 'oauth';
      token?: string;
      isDefault?: boolean;
      verify?: boolean;
    };

    if (body.provider !== 'github' && body.provider !== 'gitlab') {
      res.status(400).json({ error: 'Provider must be either "github" or "gitlab".' });
      return;
    }

    const plainToken = (body.token || '').trim();
    let resolvedUsername = (body.gitUsername || '').trim().replace(/^@+/, '');
    let resolvedHostUrl = (body.hostUrl || '').trim();
    let resolvedScopeSummary = '';
    let lastVerifiedAt: string | null = null;
    let verificationWarnings: string[] = [];

    if (plainToken && body.verify !== false) {
      const verification = await verifyGitAccountToken({
        provider: body.provider,
        token: plainToken,
        hostUrl: resolvedHostUrl || undefined,
      });
      if (!resolvedUsername && verification.gitUsername) {
        resolvedUsername = verification.gitUsername;
      }
      resolvedHostUrl = verification.hostUrl;
      resolvedScopeSummary = verification.scopeSummary;
      lastVerifiedAt = new Date().toISOString();
      verificationWarnings = verification.warnings;
    }

    const credential = createUserGitCredential({
      userId,
      provider: body.provider,
      label: body.label,
      gitUsername: resolvedUsername,
      hostUrl: resolvedHostUrl,
      authType: body.authType,
      plainToken: plainToken || null,
      scopeSummary: resolvedScopeSummary || undefined,
      isDefault: body.isDefault,
      lastVerifiedAt,
    });

    res.status(201).json({
      credential,
      warnings: verificationWarnings,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to save Git account and key.',
    });
  }
});

router.patch('/:id', async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    if (!userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const id = String(req.params.id);
    const existing = getUserGitCredentialById(id);
    if (!existing || existing.userId !== userId) {
      res.status(404).json({ error: 'Saved Git account not found.' });
      return;
    }

    const body = (req.body || {}) as {
      label?: string;
      gitUsername?: string;
      hostUrl?: string;
      token?: string;
      isDefault?: boolean;
      verify?: boolean;
    };

    let nextUsername = body.gitUsername;
    let nextHostUrl = body.hostUrl;
    let nextScopeSummary: string | undefined;
    let nextVerifiedAt: string | null | undefined;
    let verificationWarnings: string[] = [];

    const incomingToken = body.token !== undefined ? body.token.trim() : undefined;
    if (incomingToken && body.verify !== false) {
      const verification = await verifyGitAccountToken({
        provider: existing.provider,
        token: incomingToken,
        hostUrl: (body.hostUrl ?? existing.hostUrl) || undefined,
      });
      if ((!nextUsername || !nextUsername.trim()) && verification.gitUsername) {
        nextUsername = verification.gitUsername;
      }
      nextHostUrl = verification.hostUrl;
      nextScopeSummary = verification.scopeSummary;
      nextVerifiedAt = new Date().toISOString();
      verificationWarnings = verification.warnings;
    }

    const updated = updateUserGitCredential(id, userId, {
      label: body.label,
      gitUsername: nextUsername,
      hostUrl: nextHostUrl,
      ...(incomingToken !== undefined ? { plainToken: incomingToken } : {}),
      ...(nextScopeSummary !== undefined ? { scopeSummary: nextScopeSummary } : {}),
      ...(nextVerifiedAt !== undefined ? { lastVerifiedAt: nextVerifiedAt } : {}),
      isDefault: body.isDefault,
    });

    res.json({
      credential: updated,
      warnings: verificationWarnings,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to update Git account.',
    });
  }
});

router.post('/:id/verify', async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    if (!userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const id = String(req.params.id);
    const resolved = getDecryptedUserGitCredentialToken(id, userId);
    if (!resolved) {
      res.status(404).json({ error: 'Saved Git account not found.' });
      return;
    }
    if (!resolved.token) {
      res.status(400).json({
        error: 'This entry only stores a username and has no saved access token to verify.',
      });
      return;
    }

    const verification = await verifyGitAccountToken({
      provider: resolved.credential.provider,
      token: resolved.token,
      hostUrl: resolved.credential.hostUrl,
    });

    const updated = updateUserGitCredential(id, userId, {
      gitUsername: resolved.credential.gitUsername || verification.gitUsername,
      hostUrl: verification.hostUrl,
      scopeSummary: verification.scopeSummary,
      lastVerifiedAt: new Date().toISOString(),
    });

    res.json({
      ok: true,
      credential: updated,
      verification,
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Token verification failed.',
    });
  }
});

router.post('/:id/default', (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    if (!userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const id = String(req.params.id);
    const updated = setDefaultUserGitCredential(userId, id);
    if (!updated) {
      res.status(404).json({ error: 'Saved Git account not found.' });
      return;
    }
    res.json({ credential: updated });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to set default Git account.',
    });
  }
});

router.delete('/:id', (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    if (!userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const id = String(req.params.id);
    const deleted = deleteUserGitCredential(userId, id);
    if (!deleted) {
      res.status(404).json({ error: 'Saved Git account not found.' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to delete Git account.',
    });
  }
});

export default router;
