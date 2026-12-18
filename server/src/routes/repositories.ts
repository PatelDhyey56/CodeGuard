import { Router, Request, Response } from 'express';
import {
  activateRepositorySharePermission,
  canUserAccessRepository,
  createRepository,
  deleteRepository,
  getDb,
  getDecryptedUserGitCredentialToken,
  getRepositoryById,
  getRepositoryShareForUser,
  getUserByUserCode,
  listCodeReviews,
  listPendingPrivateRepositoryShares,
  listRepoFindingsHistory,
  listRepoIssueTopics,
  listRepositories,
  listUserDecryptedTokensForProvider,
  revokeRepositoryShare,
  shareRepositoryByUserCode,
  toPublicRepoDto,
  updateRepository,
  updateUserGitCredential,
  upsertAutoSavedGitCredential,
} from '../db/database.js';
import { AuthenticatedRequest } from '../middleware/auth.js';
import {
  fetchRepositoryBranches,
  parseGitRepositoryUrl,
  testRepositoryConnection,
} from '../services/gitProvider.js';
import crypto from 'node:crypto';
import {
  browseLocalDirectory,
  saveUploadedLocalWorkspace,
  scanLocalFolderForUpload,
  testLocalFolderConnection,
} from '../services/localFolderProvider.js';
import { resolveTopicManuallyAndSyncReview } from '../services/issueLifecycle.js';
import {
  runBranchComparisonReview,
  runRepositoryReview,
} from '../services/reviewOrchestrator.js';
import { refreshRepositoryContext } from '../services/repositoryContextService.js';
import {
  AiProviderType,
  AuthMethod,
  GitProvider,
  StandardSelectionMode,
} from '../types/index.js';
import { decryptSecret } from '../utils/crypto.js';

const router = Router();

router.get('/', (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const repos = listRepositories(userId);
    const pendingPrivateInvites = userId ? listPendingPrivateRepositoryShares(userId) : [];
    res.json({ repositories: repos, pendingPrivateInvites });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to list repositories.',
    });
  }
});

router.get('/local-browse', async (req: Request, res: Response) => {
  try {
    const dirPath = typeof req.query.path === 'string' ? req.query.path : undefined;
    const result = await browseLocalDirectory(dirPath);
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to browse local directory.',
    });
  }
});

router.post('/local-scan', async (req: Request, res: Response) => {
  try {
    const rawPath = typeof (req.body as { path?: unknown })?.path === 'string'
      ? (req.body as { path: string }).path
      : '';
    if (!rawPath.trim()) {
      res.status(400).json({ error: 'Folder path is required.' });
      return;
    }
    const result = await scanLocalFolderForUpload(rawPath);
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to scan selected local folder.',
    });
  }
});

router.post('/test-connection', async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const { url, provider, token, credentialId } = req.body as {
      url?: string;
      provider?: GitProvider;
      token?: string;
      credentialId?: string;
    };

    if (!url) {
      res.status(400).json({ error: 'Repository URL is required.' });
      return;
    }

    let resolvedToken = token?.trim() || undefined;
    if (!resolvedToken && credentialId && userId) {
      const saved = getDecryptedUserGitCredentialToken(credentialId, userId);
      if (saved?.token) {
        resolvedToken = saved.token;
      }
    }

    const result = await testRepositoryConnection({ url, provider, token: resolvedToken });
    res.json(result);
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Connection verification failed.',
    });
  }
});

router.post('/', async (req: Request, res: Response) => {
  try {
    const body = req.body as {
      name?: string;
      provider?: GitProvider;
      url?: string;
      visibility?: 'public' | 'private';
      defaultBranch?: string;
      selectedBranch?: string | null;
      authMethod?: AuthMethod;
      token?: string | null;
      credentialId?: string | null;
      gitUsername?: string | null;
      credentialLabel?: string | null;
      saveCredential?: boolean;
      tokenScopeSummary?: string | null;
      autoReviewEnabled?: boolean;
      slackEnabled?: boolean;
      slackChannelOverride?: string | null;
      runInitialAnalysis?: boolean;
    };

    if (!body.url) {
      res.status(400).json({ error: 'Repository URL or local folder path is required.' });
      return;
    }

    const userId = (req as AuthenticatedRequest).authUser?.id || null;
    const parsed = parseGitRepositoryUrl(body.url, body.provider);
    const repoName = body.name?.trim() || parsed.repoName;
    const isLocal = parsed.provider === 'local';

    let resolvedPlainToken = !isLocal ? body.token?.trim() || null : null;
    let resolvedAuthMethod: AuthMethod = isLocal
      ? 'none'
      : body.authMethod || (resolvedPlainToken ? 'pat' : 'none');
    let resolvedGitCredentialId: string | null = null;
    let resolvedGitUsername: string | null =
      !isLocal && body.gitUsername?.trim()
        ? body.gitUsername.trim().replace(/^@+/, '')
        : null;

    if (!isLocal && !resolvedPlainToken && body.credentialId && userId) {
      const saved = getDecryptedUserGitCredentialToken(body.credentialId, userId);
      if (!saved) {
        res.status(400).json({ error: 'Selected saved Git account/key was not found.' });
        return;
      }
      if (saved.credential.provider !== parsed.provider) {
        res.status(400).json({
          error: `Selected saved key is for ${saved.credential.provider}, not ${parsed.provider}.`,
        });
        return;
      }
      resolvedGitCredentialId = saved.credential.id;
      resolvedPlainToken = saved.token || null;
      if (resolvedPlainToken) {
        resolvedAuthMethod = saved.credential.authType === 'oauth' ? 'oauth' : 'pat';
      }
      if (!resolvedGitUsername && saved.credential.gitUsername) {
        resolvedGitUsername = saved.credential.gitUsername;
      }
    }

    let localHasGit = false;
    let resolvedVisibility: 'public' | 'private' = isLocal
      ? 'private'
      : body.visibility || 'public';
    let resolvedDefaultBranch = body.defaultBranch?.trim() || 'main';
    let resolvedScopeSummary =
      body.tokenScopeSummary ||
      (resolvedAuthMethod === 'none' ? 'Public Read-Only' : 'Read-Only Token');
    let verifiedHostUrl = parsed.provider === 'gitlab' ? parsed.apiBaseUrl : 'https://github.com';

    if (isLocal) {
      const localInfo = await testLocalFolderConnection(parsed.normalizedUrl);
      localHasGit = localInfo.hasGit;
      resolvedDefaultBranch = body.defaultBranch?.trim() || localInfo.defaultBranch;
      resolvedScopeSummary = localInfo.scopeSummary;
    } else {
      if (body.visibility === 'private' && !resolvedPlainToken && resolvedAuthMethod === 'none') {
        res.status(400).json({
          error: 'Private repositories require read-only OAuth or a Personal Access Token.',
        });
        return;
      }

      // Strictly verify that the GitHub / GitLab repository exists and is accessible
      let verified;
      try {
        verified = await testRepositoryConnection({
          url: parsed.normalizedUrl,
          provider: parsed.provider,
          token: resolvedPlainToken,
        });
      } catch (verifyErr) {
        const reason =
          verifyErr instanceof Error ? verifyErr.message : 'Unable to reach repository.';
        res.status(400).json({
          error: `Not a valid or accessible ${parsed.provider === 'github' ? 'GitHub' : 'GitLab'} repository (${parsed.normalizedUrl}): ${reason}. Repository was not added.`,
        });
        return;
      }

      if (!verified.ok) {
        res.status(400).json({
          error: `Repository verification failed for ${parsed.normalizedUrl}. Repository was not added.`,
        });
        return;
      }

      resolvedVisibility = verified.visibility;
      resolvedDefaultBranch = body.defaultBranch?.trim() || verified.defaultBranch || 'main';
      resolvedScopeSummary = verified.scopeSummary || resolvedScopeSummary;
      if (!resolvedGitUsername && verified.gitUsername) {
        resolvedGitUsername = verified.gitUsername;
      }
      if (verified.hostUrl) {
        verifiedHostUrl = verified.hostUrl;
      }

      // Auto-save or update user's GitHub/GitLab username & key when provided
      if (
        userId &&
        body.saveCredential !== false &&
        (parsed.provider === 'github' || parsed.provider === 'gitlab')
      ) {
        if (resolvedGitCredentialId) {
          if (body.gitUsername?.trim() || body.credentialLabel?.trim()) {
            try {
              updateUserGitCredential(resolvedGitCredentialId, userId, {
                ...(body.gitUsername?.trim()
                  ? { gitUsername: body.gitUsername.trim().replace(/^@+/, '') }
                  : {}),
                ...(body.credentialLabel?.trim()
                  ? { label: body.credentialLabel.trim() }
                  : {}),
              });
            } catch {
              // Non-fatal
            }
          }
        } else if (resolvedPlainToken || resolvedGitUsername) {
          try {
            const savedCred = upsertAutoSavedGitCredential({
              userId,
              provider: parsed.provider,
              label: body.credentialLabel?.trim() || undefined,
              gitUsername: resolvedGitUsername,
              hostUrl: verifiedHostUrl,
              authType: resolvedAuthMethod === 'oauth' ? 'oauth' : 'pat',
              plainToken: resolvedPlainToken,
              scopeSummary: resolvedScopeSummary,
              lastVerifiedAt: resolvedPlainToken ? new Date().toISOString() : null,
            });
            if (savedCred) {
              resolvedGitCredentialId = savedCred.id;
              if (!resolvedGitUsername && savedCred.gitUsername) {
                resolvedGitUsername = savedCred.gitUsername;
              }
            }
          } catch {
            // Non-fatal if saving credential fails
          }
        }
      }
    }

    const created = createRepository({
      name: repoName,
      provider: parsed.provider,
      url: parsed.normalizedUrl,
      owner: parsed.owner,
      repoName: parsed.repoName,
      visibility: resolvedVisibility,
      defaultBranch: resolvedDefaultBranch,
      selectedBranch: body.selectedBranch?.trim() || null,
      authMethod: resolvedAuthMethod,
      plainToken: isLocal ? null : resolvedPlainToken,
      tokenScopeSummary: resolvedScopeSummary,
      autoReviewEnabled: body.autoReviewEnabled ?? false,
      slackEnabled: body.slackEnabled ?? true,
      slackChannelOverride: body.slackChannelOverride?.trim() || null,
      localHasGit,
      ownerUserId: userId,
      gitCredentialId: resolvedGitCredentialId,
      gitUsername: resolvedGitUsername,
    });

    const createdRepo = getRepositoryById(created.id) || created;
    const refreshed = await refreshRepositoryContext(createdRepo).catch(() => createdRepo);
    res.status(201).json({
      repository: toPublicRepoDto(refreshed, userId || undefined),
      initialReview: null,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to create repository.',
    });
  }
});

router.post('/upload-local', async (req: Request, res: Response) => {
  try {
    const body = req.body as {
      name?: string;
      folderLabel?: string;
      files?: Array<{ relativePath: string; content: string }>;
      autoReviewEnabled?: boolean;
      slackEnabled?: boolean;
      slackChannelOverride?: string | null;
      runInitialAnalysis?: boolean;
    };

    const files = Array.isArray(body.files) ? body.files : [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Please select or drop files/folder to upload.' });
      return;
    }

    const tempWorkspaceKey = `upload-${crypto.randomUUID().slice(0, 8)}`;
    const { workspaceDir, writtenCount } = await saveUploadedLocalWorkspace(
      tempWorkspaceKey,
      files
    );
    const localInfo = await testLocalFolderConnection(workspaceDir);
    const repoName =
      body.name?.trim() || body.folderLabel?.trim() || localInfo.folderName || 'local-upload';

    const userId = (req as AuthenticatedRequest).authUser?.id || null;
    const created = createRepository({
      name: repoName,
      provider: 'local',
      url: workspaceDir,
      owner: 'local-upload',
      repoName,
      visibility: 'private',
      defaultBranch: 'filesystem',
      selectedBranch: null,
      authMethod: 'none',
      plainToken: null,
      tokenScopeSummary: `Uploaded Snapshot (${writtenCount} files)`,
      autoReviewEnabled: body.autoReviewEnabled ?? false,
      slackEnabled: body.slackEnabled ?? true,
      slackChannelOverride: body.slackChannelOverride?.trim() || null,
      localHasGit: false,
      ownerUserId: userId,
    });

    const createdRepo = getRepositoryById(created.id) || created;
    const refreshed = await refreshRepositoryContext(createdRepo).catch(() => createdRepo);
    res.status(201).json({
      repository: toPublicRepoDto(refreshed, userId || undefined),
      initialReview: null,
      writtenCount,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to upload local folder project.',
    });
  }
});

router.post('/:id/upload-local', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const existing = getRepositoryById(id);
    if (!existing) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (!userId || existing.ownerUserId !== userId) {
      res.status(403).json({ error: 'Only the repository creator/owner can update this folder.' });
      return;
    }

    const body = req.body as {
      name?: string;
      files?: Array<{ relativePath: string; content: string }>;
      resetSnapshot?: boolean;
      runInitialAnalysis?: boolean;
      autoReviewEnabled?: boolean;
      slackEnabled?: boolean;
      slackChannelOverride?: string | null;
    };

    const files = Array.isArray(body.files) ? body.files : [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Please select or drop updated files/folder.' });
      return;
    }

    const isManagedUpload = existing.owner === 'local-upload';
    const workspaceKey = isManagedUpload
      ? existing.url.split(/[\\/]/).pop() || `upload-${existing.id.slice(0, 8)}`
      : `upload-${existing.id.slice(0, 8)}`;

    const { workspaceDir, writtenCount } = await saveUploadedLocalWorkspace(
      workspaceKey,
      files
    );

    const updated = updateRepository(id, {
      name: body.name?.trim() || existing.name,
      url: workspaceDir,
      owner: 'local-upload',
      localHasGit: false,
      tokenScopeSummary: `Uploaded Snapshot (${writtenCount} files)`,
      autoReviewEnabled: body.autoReviewEnabled ?? existing.autoReviewEnabled,
      slackEnabled: body.slackEnabled ?? existing.slackEnabled,
      slackChannelOverride:
        body.slackChannelOverride !== undefined
          ? body.slackChannelOverride
          : existing.slackChannelOverride,
      ...(body.resetSnapshot ? { localSnapshotJson: 'null' } : {}),
    });

    const refreshed = await refreshRepositoryContext(updated!).catch(() => updated!);
    res.json({
      repository: toPublicRepoDto(refreshed, userId),
      review: null,
      writtenCount,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to update uploaded local folder.',
    });
  }
});

router.patch('/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const existing = getRepositoryById(id);
    if (!existing) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (!userId || existing.ownerUserId !== userId) {
      res.status(403).json({ error: 'Only the repository creator/owner can edit repository settings.' });
      return;
    }

    const body = req.body as {
      name?: string;
      url?: string;
      visibility?: 'public' | 'private';
      defaultBranch?: string;
      selectedBranch?: string | null;
      authMethod?: AuthMethod;
      token?: string | null;
      credentialId?: string | null;
      gitUsername?: string | null;
      credentialLabel?: string | null;
      saveCredential?: boolean;
      tokenScopeSummary?: string | null;
      autoReviewEnabled?: boolean;
      slackEnabled?: boolean;
      slackChannelOverride?: string | null;
      resetSnapshot?: boolean;
    };

    let urlUpdates: Partial<{
      url: string;
      owner: string;
      repoName: string;
      visibility: 'public' | 'private';
      localHasGit: boolean;
      localSnapshotJson: string;
      tokenScopeSummary: string | null;
      defaultBranch: string;
    }> = {};

    let resolvedPatchToken = body.token;
    let resolvedPatchAuthMethod = body.authMethod;
    let resolvedPatchCredentialId =
      body.credentialId !== undefined ? body.credentialId : existing.gitCredentialId;
    let resolvedPatchGitUsername =
      body.gitUsername !== undefined
        ? body.gitUsername?.trim().replace(/^@+/, '') || null
        : existing.gitUsername;

    if (existing.provider !== 'local' && !resolvedPatchToken && body.credentialId && userId) {
      const saved = getDecryptedUserGitCredentialToken(body.credentialId, userId);
      if (!saved) {
        res.status(400).json({ error: 'Selected saved Git account/key was not found.' });
        return;
      }
      if (saved.credential.provider !== existing.provider) {
        res.status(400).json({
          error: `Selected saved key is for ${saved.credential.provider}, not ${existing.provider}.`,
        });
        return;
      }
      resolvedPatchToken = saved.token || undefined;
      if (saved.token) {
        resolvedPatchAuthMethod = saved.credential.authType === 'oauth' ? 'oauth' : 'pat';
      }
      if (!resolvedPatchGitUsername && saved.credential.gitUsername) {
        resolvedPatchGitUsername = saved.credential.gitUsername;
      }
    }

    const nextTokenForCheck =
      resolvedPatchToken !== undefined
        ? resolvedPatchToken
        : existing.encryptedToken
          ? decryptSecret(existing.encryptedToken)
          : null;

    let verifiedForSave: { scopeSummary?: string; gitUsername?: string | null; hostUrl?: string } | null =
      null;

    const urlChanged = Boolean(body.url && body.url.trim() && body.url.trim() !== existing.url);
    const tokenChanged = Boolean(
      (body.token && body.token.trim()) ||
        (body.credentialId && body.credentialId !== existing.gitCredentialId)
    );

    if (urlChanged && body.url) {
      const parsed = parseGitRepositoryUrl(body.url, existing.provider);
      urlUpdates.url = parsed.normalizedUrl;
      urlUpdates.owner = parsed.owner;
      urlUpdates.repoName = parsed.repoName;

      if (existing.provider === 'local') {
        const localInfo = await testLocalFolderConnection(parsed.normalizedUrl);
        urlUpdates.localHasGit = localInfo.hasGit;
        urlUpdates.tokenScopeSummary = localInfo.scopeSummary;
        if (!body.defaultBranch) {
          urlUpdates.defaultBranch = localInfo.defaultBranch;
        }
        if (parsed.normalizedUrl !== existing.url || body.resetSnapshot) {
          urlUpdates.localSnapshotJson = 'null';
        }
      } else {
        const verified = await testRepositoryConnection({
          url: parsed.normalizedUrl,
          provider: existing.provider,
          token: nextTokenForCheck,
        });
        verifiedForSave = verified;
        urlUpdates.visibility = verified.visibility;
        urlUpdates.tokenScopeSummary = verified.scopeSummary;
        if (!body.defaultBranch) {
          urlUpdates.defaultBranch = verified.defaultBranch;
        }
      }
    } else if (existing.provider === 'local') {
      // Refresh local folder Git/file status if requested or on folder update
      const localInfo = await testLocalFolderConnection(existing.url);
      urlUpdates.localHasGit = localInfo.hasGit;
      urlUpdates.tokenScopeSummary = localInfo.scopeSummary;
      if (body.resetSnapshot) {
        urlUpdates.localSnapshotJson = 'null';
      }
    } else if (tokenChanged && resolvedPatchToken && resolvedPatchToken.trim()) {
      const verified = await testRepositoryConnection({
        url: existing.url,
        provider: existing.provider,
        token: resolvedPatchToken.trim(),
      });
      verifiedForSave = verified;
      urlUpdates.visibility = verified.visibility;
      urlUpdates.tokenScopeSummary = verified.scopeSummary;
    }

    if (existing.provider !== 'local' && userId) {
      if (!resolvedPatchGitUsername && verifiedForSave?.gitUsername) {
        resolvedPatchGitUsername = verifiedForSave.gitUsername;
      }
      const existingPlainToken = existing.encryptedToken
        ? decryptSecret(existing.encryptedToken)
        : '';
      const newTokenProvided = Boolean(body.token && body.token.trim());
      const usernameProvided = Boolean(body.gitUsername && body.gitUsername.trim());
      const labelProvided = Boolean(body.credentialLabel && body.credentialLabel.trim());

      if (body.saveCredential !== false) {
        if (newTokenProvided) {
          try {
            const savedCred = upsertAutoSavedGitCredential({
              userId,
              provider: existing.provider,
              label: body.credentialLabel?.trim() || undefined,
              gitUsername: resolvedPatchGitUsername,
              hostUrl: verifiedForSave?.hostUrl,
              authType: resolvedPatchAuthMethod === 'oauth' ? 'oauth' : 'pat',
              plainToken: body.token!.trim(),
              scopeSummary:
                urlUpdates.tokenScopeSummary || body.tokenScopeSummary || existing.tokenScopeSummary,
              lastVerifiedAt: new Date().toISOString(),
            });
            if (savedCred) {
              resolvedPatchCredentialId = savedCred.id;
            }
          } catch {
            // Non-fatal
          }
        } else if (resolvedPatchCredentialId && (usernameProvided || labelProvided)) {
          try {
            updateUserGitCredential(resolvedPatchCredentialId, userId, {
              ...(usernameProvided
                ? { gitUsername: body.gitUsername!.trim().replace(/^@+/, '') }
                : {}),
              ...(labelProvided ? { label: body.credentialLabel!.trim() } : {}),
            });
          } catch {
            // Non-fatal
          }
        } else if (usernameProvided || labelProvided) {
          try {
            const savedCred = upsertAutoSavedGitCredential({
              userId,
              provider: existing.provider,
              label: body.credentialLabel?.trim() || undefined,
              gitUsername: resolvedPatchGitUsername,
              hostUrl: verifiedForSave?.hostUrl,
              authType: resolvedPatchAuthMethod === 'oauth' ? 'oauth' : 'pat',
              plainToken: existingPlainToken || null,
              scopeSummary:
                urlUpdates.tokenScopeSummary || body.tokenScopeSummary || existing.tokenScopeSummary,
              lastVerifiedAt: existingPlainToken ? new Date().toISOString() : null,
            });
            if (savedCred) {
              resolvedPatchCredentialId = savedCred.id;
            }
          } catch {
            // Non-fatal
          }
        }
      }
    }

    const updated = updateRepository(id, {
      name: body.name,
      visibility: body.visibility ?? urlUpdates.visibility,
      defaultBranch: body.defaultBranch ?? urlUpdates.defaultBranch,
      selectedBranch: body.selectedBranch,
      authMethod: resolvedPatchAuthMethod,
      plainToken: resolvedPatchToken,
      tokenScopeSummary:
        body.tokenScopeSummary !== undefined
          ? body.tokenScopeSummary
          : urlUpdates.tokenScopeSummary,
      autoReviewEnabled: body.autoReviewEnabled,
      slackEnabled: body.slackEnabled,
      slackChannelOverride: body.slackChannelOverride,
      url: urlUpdates.url,
      owner: urlUpdates.owner,
      repoName: urlUpdates.repoName,
      localHasGit: urlUpdates.localHasGit,
      localSnapshotJson: urlUpdates.localSnapshotJson,
      gitCredentialId: resolvedPatchCredentialId,
      gitUsername: resolvedPatchGitUsername,
    });

    res.json({ repository: toPublicRepoDto(updated!, userId) });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to update repository.',
    });
  }
});

router.delete('/:id', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const existing = getRepositoryById(id);
    if (!existing) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (!userId || existing.ownerUserId !== userId) {
      res.status(403).json({ error: 'Only the repository creator/owner can disconnect this repository.' });
      return;
    }
    const ok = deleteRepository(id);
    if (!ok) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to delete repository.',
    });
  }
});

router.post('/:id/share', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const ownerUserId = (req as AuthenticatedRequest).authUser?.id;
    if (!ownerUserId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const {
      targetUserCode,
      privateShareMode,
      allowPrivateAccess,
    } = (req.body || {}) as {
      targetUserCode?: string;
      privateShareMode?: 'verify_recipient' | 'owner_granted';
      allowPrivateAccess?: boolean;
    };

    const repo = getRepositoryById(id);
    let preVerified = false;
    if (
      repo &&
      repo.visibility === 'private' &&
      (repo.provider === 'github' || repo.provider === 'gitlab') &&
      privateShareMode === 'verify_recipient'
    ) {
      const normalizedCode = (targetUserCode || '').trim().toUpperCase();
      const targetUser = /^[A-Z0-9]{10}$/.test(normalizedCode)
        ? getUserByUserCode(normalizedCode)
        : null;
      if (targetUser) {
        const candidateTokens = listUserDecryptedTokensForProvider(targetUser.id, repo.provider);
        for (const candidate of candidateTokens) {
          try {
            const check = await testRepositoryConnection({
              url: repo.url,
              provider: repo.provider,
              token: candidate.token,
            });
            if (check.ok) {
              preVerified = true;
              break;
            }
          } catch {
            // Try next saved token
          }
        }
      }
    }

    const share = shareRepositoryByUserCode({
      repositoryId: id,
      ownerUserId,
      targetUserCode: targetUserCode || '',
      privateShareMode,
      allowPrivateAccess,
      preVerified,
    });
    const refreshed = getRepositoryById(id)!;
    res.status(201).json({
      share,
      repository: toPublicRepoDto(refreshed, ownerUserId),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to share repository.',
    });
  }
});

router.post('/:id/verify-access', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    if (!userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const repo = getRepositoryById(id);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (repo.provider === 'local') {
      res.status(403).json({ error: 'Local folders cannot be shared.' });
      return;
    }
    const share = getRepositoryShareForUser(id, userId);
    if (!share) {
      res.status(404).json({ error: 'No pending share invitation found for your account.' });
      return;
    }
    if (share.accessStatus === 'active') {
      res.json({ unlocked: true, repository: toPublicRepoDto(repo, userId) });
      return;
    }

    const { token, credentialId, saveCredential } = (req.body || {}) as {
      token?: string;
      credentialId?: string;
      saveCredential?: boolean;
    };

    const candidateTokens: string[] = [];
    if (token?.trim()) {
      candidateTokens.push(token.trim());
    } else if (credentialId) {
      const resolved = getDecryptedUserGitCredentialToken(credentialId, userId);
      if (!resolved?.token) {
        res.status(400).json({ error: 'Selected saved Git key was not found or has no token.' });
        return;
      }
      candidateTokens.push(resolved.token);
    } else {
      const savedList = listUserDecryptedTokensForProvider(userId, repo.provider);
      for (const item of savedList) {
        candidateTokens.push(item.token);
      }
    }

    if (candidateTokens.length === 0) {
      res.status(400).json({
        error: `Please select a saved ${repo.provider === 'github' ? 'GitHub' : 'GitLab'} key or paste a token with read access to "${repo.name}" to verify your permission.`,
      });
      return;
    }

    let verifiedResult: Awaited<ReturnType<typeof testRepositoryConnection>> | null = null;
    let workingToken = '';
    let lastError = 'Access denied by repository host.';

    for (const candidate of candidateTokens) {
      try {
        const result = await testRepositoryConnection({
          url: repo.url,
          provider: repo.provider,
          token: candidate,
        });
        if (result.ok) {
          verifiedResult = result;
          workingToken = candidate;
          break;
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : lastError;
      }
    }

    if (!verifiedResult) {
      res.status(403).json({
        error: `Your ${repo.provider === 'github' ? 'GitHub' : 'GitLab'} key does not have permission to access this private repository (${lastError}).`,
      });
      return;
    }

    if (token?.trim() && saveCredential !== false && workingToken) {
      try {
        upsertAutoSavedGitCredential({
          userId,
          provider: repo.provider,
          label: `${repo.name} Access Key`,
          gitUsername: verifiedResult.gitUsername,
          hostUrl: verifiedResult.hostUrl,
          authType: 'pat',
          plainToken: workingToken,
          scopeSummary: verifiedResult.scopeSummary,
          lastVerifiedAt: new Date().toISOString(),
        });
      } catch {
        // Non-fatal
      }
    }

    activateRepositorySharePermission(id, userId, 'recipient_key_verified');
    res.json({
      unlocked: true,
      repository: toPublicRepoDto(getRepositoryById(id)!, userId),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to verify private repository access.',
    });
  }
});

router.delete('/:id/decline-share', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    if (!userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const db = getDb();
    const result = db
      .prepare('DELETE FROM repository_shares WHERE repository_id = ? AND shared_with_user_id = ?')
      .run(id, userId);
    res.json({ declined: Number(result.changes || 0) > 0 });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to decline repository share.',
    });
  }
});

router.delete('/:id/share/:targetUserId', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const targetUserId = String(req.params.targetUserId);
    const ownerUserId = (req as AuthenticatedRequest).authUser?.id;
    if (!ownerUserId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const revoked = revokeRepositoryShare({
      repositoryId: id,
      ownerUserId,
      targetUserId,
    });
    const refreshed = getRepositoryById(id)!;
    res.json({
      revoked,
      repository: toPublicRepoDto(refreshed, ownerUserId),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to revoke repository share.',
    });
  }
});

router.get('/:id/branches', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const repo = getRepositoryById(id);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, id)) {
      res.status(403).json({ error: 'Access denied for this repository.' });
      return;
    }
    const branches = await fetchRepositoryBranches(repo);
    res.json({ branches });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to fetch branches.',
    });
  }
});

router.post('/:id/test', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const repo = getRepositoryById(id);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, id)) {
      res.status(403).json({ error: 'Access denied for this repository.' });
      return;
    }
    const token = decryptSecret(repo.encryptedToken);
    const result = await testRepositoryConnection({
      url: repo.url,
      provider: repo.provider,
      token: token || null,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Connection test failed.',
    });
  }
});

router.get('/:id/issue-topics', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const repo = getRepositoryById(id);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, id)) {
      res.status(403).json({ error: 'Access denied for this repository.' });
      return;
    }
    const statusParam = req.query.status ? String(req.query.status) : undefined;
    const status =
      statusParam === 'open' || statusParam === 'resolved' ? statusParam : undefined;
    const topics = listRepoIssueTopics(id, { status });
    res.json({ topics });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to list repository issue topics.',
    });
  }
});

router.post('/:id/context/refresh', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const repo = getRepositoryById(id);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, id)) {
      res.status(403).json({ error: 'Access denied for this repository.' });
      return;
    }
    const refreshed = await refreshRepositoryContext(repo);
    res.json({ repository: toPublicRepoDto(refreshed, userId) });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to refresh repository agent context.',
    });
  }
});

router.get('/:id/issues-overview', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const repo = getRepositoryById(id);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, id)) {
      res.status(403).json({ error: 'Access denied for this repository.' });
      return;
    }

    const topics = listRepoIssueTopics(id);
    const findings = listRepoFindingsHistory(id, 400);
    const reviews = listCodeReviews({ repositoryId: id, limit: 100, viewerUserId: userId });

    const openTopicsList = topics.filter((t) => t.status === 'open');
    const resolvedTopicsList = topics.filter((t) => t.status === 'resolved');

    res.json({
      repository: toPublicRepoDto(repo, userId),
      topics,
      findings,
      reviews,
      summary: {
        openTopics: openTopicsList.length,
        resolvedTopics: resolvedTopicsList.length,
        criticalOpen: openTopicsList.filter((t) => t.severity === 'critical').length,
        highOpen: openTopicsList.filter((t) => t.severity === 'high').length,
        mediumOpen: openTopicsList.filter((t) => t.severity === 'medium').length,
        lowOpen: openTopicsList.filter((t) => t.severity === 'low').length,
        totalFindings: findings.length,
        totalReviews: reviews.length,
      },
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load repository issues overview.',
    });
  }
});

router.post('/:id/issue-topics/:topicId/resolve', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const topicId = String(req.params.topicId);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const repo = getRepositoryById(id);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, id)) {
      res.status(403).json({ error: 'Access denied for this repository.' });
      return;
    }

    const result = resolveTopicManuallyAndSyncReview({
      repositoryId: id,
      topicId,
    });
    if (!result.solvedTopic) {
      res.status(404).json({ error: 'Issue topic not found on this repository.' });
      return;
    }

    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to mark issue topic as solved.',
    });
  }
});

router.post('/:id/pull-and-review', async (req: Request, res: Response) => {
  try {
    const repoId = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const repo = getRepositoryById(repoId);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (repo.provider === 'local') {
      res.status(400).json({ error: 'Pull & Review is available only for GitHub and GitLab repositories.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, repoId)) {
      res.status(403).json({ error: 'Access denied for this repository.' });
      return;
    }

    const body = (req.body || {}) as {
      branch?: string;
      standardMode?: StandardSelectionMode;
      standardIds?: string[];
      mdFolderPath?: string;
      aiProvider?: AiProviderType;
      aiModel?: string;
    };

    const review = await runRepositoryReview(repoId, 'manual', {
      branchOverride: body.branch ? String(body.branch) : undefined,
      standardMode: body.standardMode,
      standardIds: body.standardIds,
      mdFolderPath: body.mdFolderPath,
      aiProvider: body.aiProvider,
      aiModel: body.aiModel,
      viewerUserId: userId,
      forceRecheck: true,
    });

    const refreshed = getRepositoryById(repoId);
    res.json({
      review,
      repository: refreshed ? toPublicRepoDto(refreshed, userId) : toPublicRepoDto(repo, userId),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to pull and review repository.',
    });
  }
});

router.post('/:id/analyze', async (req: Request, res: Response) => {
  try {
    const repoId = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const repo = getRepositoryById(repoId);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, repoId)) {
      res.status(403).json({ error: 'Access denied for this repository.' });
      return;
    }
    const {
      branch,
      standardMode,
      standardId,
      standardIds,
      mdFolderPath,
      aiProvider,
      aiModel,
    } = (req.body || {}) as {
      branch?: string;
      standardMode?: StandardSelectionMode;
      standardId?: string;
      standardIds?: string[];
      mdFolderPath?: string;
      aiProvider?: AiProviderType;
      aiModel?: string;
    };

    const resolvedIds = Array.isArray(standardIds)
      ? standardIds
      : standardId
      ? [standardId]
      : undefined;

    const review = await runRepositoryReview(repoId, 'manual', {
      branchOverride: branch ? String(branch) : undefined,
      standardMode,
      standardIds: resolvedIds,
      mdFolderPath,
      aiProvider,
      aiModel,
      viewerUserId: userId,
    });
    res.json({ review });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Code analysis failed.',
    });
  }
});

router.post('/:id/compare-branches', async (req: Request, res: Response) => {
  try {
    const repoId = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const repo = getRepositoryById(repoId);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, repoId)) {
      res.status(403).json({ error: 'Access denied for this repository.' });
      return;
    }
    const {
      baseBranch,
      targetBranch,
      sendSlack,
      sendSlackIfHighRisk,
      standardMode,
      standardId,
      standardIds,
      mdFolderPath,
      aiProvider,
      aiModel,
    } = req.body as {
      baseBranch?: string;
      targetBranch?: string;
      sendSlack?: boolean;
      sendSlackIfHighRisk?: boolean;
      standardMode?: StandardSelectionMode;
      standardId?: string;
      standardIds?: string[];
      mdFolderPath?: string;
      aiProvider?: AiProviderType;
      aiModel?: string;
    };

    if (!baseBranch || !targetBranch) {
      res.status(400).json({
        error: 'Both baseBranch and targetBranch are required.',
      });
      return;
    }

    const resolvedIds = Array.isArray(standardIds)
      ? standardIds
      : standardId
      ? [standardId]
      : undefined;

    if ((sendSlack || sendSlackIfHighRisk) && (!userId || repo.ownerUserId !== userId)) {
      res.status(403).json({
        error: 'Only the repository creator can trigger Slack notifications.',
      });
      return;
    }

    const review = await runBranchComparisonReview(repoId, baseBranch, targetBranch, {
      sendSlack: Boolean(sendSlack),
      sendSlackIfHighRisk: Boolean(sendSlackIfHighRisk),
      standardMode,
      standardIds: resolvedIds,
      mdFolderPath,
      aiProvider,
      aiModel,
      viewerUserId: userId,
    });
    res.json({ review });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Branch comparison failed.',
    });
  }
});

export default router;
