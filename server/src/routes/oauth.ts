import { Router, Request, Response } from 'express';
import envConfig from '../config/env.js';
import {
  consumeOAuthState,
  saveOAuthState,
  upsertAutoSavedGitCredential,
} from '../db/database.js';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth.js';
import { buildOAuthAuthorizeUrl, exchangeOAuthCode } from '../services/gitProvider.js';
import { GitCredentialProvider, GitProvider } from '../types/index.js';
import { decryptSecret, encryptSecret, generateRandomToken } from '../utils/crypto.js';

const router = Router();

// Temporary in-memory handoff map for browser redirect -> frontend onboarding modal (expires in 5 min)
const pendingOAuthTokens = new Map<
  string,
  {
    provider: GitProvider;
    encryptedToken: string;
    scopeSummary: string;
    gitUsername: string | null;
    credentialId: string | null;
    expiresAt: number;
  }
>();

router.get('/:provider/start', requireAuth, (req: Request, res: Response) => {
  try {
    const provider = String(req.params.provider) as GitProvider;
    if (provider !== 'github' && provider !== 'gitlab') {
      res.status(400).json({ error: 'Unsupported OAuth provider.' });
      return;
    }

    const userId = (req as AuthenticatedRequest).authUser?.id;
    const state = generateRandomToken(16);
    const gitlabBaseUrl = req.query.gitlabBaseUrl
      ? String(req.query.gitlabBaseUrl)
      : undefined;

    saveOAuthState(state, provider, { createdAt: Date.now(), userId: userId || null });
    const authorizeUrl = buildOAuthAuthorizeUrl(provider, state, gitlabBaseUrl, userId);
    res.json({ authorizeUrl, state });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to initiate OAuth flow.',
    });
  }
});

router.get('/:provider/callback', async (req: Request, res: Response) => {
  try {
    const provider = String(req.params.provider) as GitProvider;
    const code = req.query.code ? String(req.query.code) : '';
    const state = req.query.state ? String(req.query.state) : '';

    if (!code || !state) {
      res.redirect(
        `${envConfig.appBaseUrl}/?oauthError=${encodeURIComponent('Missing OAuth code or state')}`
      );
      return;
    }

    const storedState = consumeOAuthState(state);
    if (!storedState || storedState.provider !== provider) {
      res.redirect(
        `${envConfig.appBaseUrl}/?oauthError=${encodeURIComponent('Invalid or expired OAuth state')}`
      );
      return;
    }

    const stateUserId =
      typeof storedState.payload.userId === 'string' ? storedState.payload.userId : null;
    const exchanged = await exchangeOAuthCode(provider, code, stateUserId);
    const sessionKey = generateRandomToken(16);

    let savedCredentialId: string | null = null;
    if (stateUserId && (provider === 'github' || provider === 'gitlab')) {
      try {
        const saved = upsertAutoSavedGitCredential({
          userId: stateUserId,
          provider: provider as GitCredentialProvider,
          gitUsername: exchanged.gitUsername,
          hostUrl: exchanged.hostUrl,
          authType: 'oauth',
          plainToken: exchanged.accessToken,
          scopeSummary: exchanged.scopeSummary,
          lastVerifiedAt: new Date().toISOString(),
        });
        savedCredentialId = saved?.id || null;
      } catch {
        // Non-fatal if auto-save fails
      }
    }

    pendingOAuthTokens.set(sessionKey, {
      provider,
      encryptedToken: encryptSecret(exchanged.accessToken),
      scopeSummary: exchanged.scopeSummary,
      gitUsername: exchanged.gitUsername,
      credentialId: savedCredentialId,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });

    res.redirect(
      `${envConfig.appBaseUrl}/?oauthSession=${encodeURIComponent(
        sessionKey
      )}&oauthProvider=${encodeURIComponent(provider)}`
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'OAuth callback failed';
    res.redirect(`${envConfig.appBaseUrl}/?oauthError=${encodeURIComponent(msg)}`);
  }
});

router.get('/session/:key', requireAuth, (req: Request, res: Response) => {
  const key = String(req.params.key);
  const entry = pendingOAuthTokens.get(key);
  if (!entry || entry.expiresAt < Date.now()) {
    pendingOAuthTokens.delete(key);
    res.status(404).json({ error: 'OAuth session expired or not found.' });
    return;
  }
  pendingOAuthTokens.delete(key);
  res.json({
    provider: entry.provider,
    token: decryptSecret(entry.encryptedToken),
    scopeSummary: entry.scopeSummary,
    gitUsername: entry.gitUsername,
    credentialId: entry.credentialId,
  });
});

export default router;
