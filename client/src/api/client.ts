import {
  AiProviderType,
  AuthMethod,
  AuthUser,
  CodeReviewDetail,
  CodeReviewListItem,
  CodeSuggestion,
  CodingStandard,
  CodingStandardShare,
  ConnectionTestResult,
  DashboardAnalytics,
  DateRangePreset,
  GitCredential,
  GitCredentialProvider,
  GitProvider,
  MdRecommendationItem,
  PendingPrivateRepoInvite,
  PublicSettings,
  RepoIssueTopic,
  RepoVisibility,
  Repository,
  RepositoryIssuesOverview,
  RepositoryShare,
  ReviewType,
  RiskScoringPolicy,
  SeverityLevel,
  SlackLog,
  StandardSelectionMode,
  SuggestionStatus,
} from '../types';

const AUTH_TOKEN_STORAGE_KEY = 'codeguard_auth_token';
let unauthorizedHandler: (() => void) | null = null;

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string | null): boolean {
  try {
    if (token) {
      localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
    return true;
  } catch {
    return false;
  }
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const token = getAuthToken();
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options?.headers || {}),
    },
  });

  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/login') && !url.startsWith('/api/auth/register')) {
      setAuthToken(null);
      unauthorizedHandler?.();
    }
    throw new Error(data.error || `Request failed with HTTP ${res.status}`);
  }
  return data;
}

export const api = {
  registerProfile(payload: { username: string; displayName: string; password: string }) {
    return request<{ user: AuthUser; token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  login(payload: { identifier: string; password: string }) {
    return request<{ user: AuthUser; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  logout() {
    return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },

  getMe() {
    return request<{ user: AuthUser }>('/api/auth/me');
  },

  getAnalytics(range: DateRangePreset, from?: string, to?: string) {
    const params = new URLSearchParams({ range });
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    return request<DashboardAnalytics>(`/api/dashboard/analytics?${params.toString()}`);
  },

  listRepositories() {
    return request<{
      repositories: Repository[];
      pendingPrivateInvites?: PendingPrivateRepoInvite[];
    }>('/api/repositories');
  },

  testConnection(payload: {
    url: string;
    provider?: GitProvider;
    token?: string;
    credentialId?: string;
  }) {
    return request<ConnectionTestResult>('/api/repositories/test-connection', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createRepository(payload: {
    name: string;
    provider: GitProvider;
    url: string;
    visibility: RepoVisibility;
    defaultBranch: string;
    selectedBranch: string | null;
    authMethod: AuthMethod;
    token?: string | null;
    credentialId?: string | null;
    gitUsername?: string | null;
    credentialLabel?: string | null;
    saveCredential?: boolean;
    tokenScopeSummary?: string | null;
    autoReviewEnabled: boolean;
    slackEnabled: boolean;
    slackChannelOverride?: string | null;
    runInitialAnalysis?: boolean;
  }) {
    return request<{ repository: Repository; initialReview: CodeReviewDetail | null }>(
      '/api/repositories',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  browseLocalDirectories(dirPath?: string) {
    const query = dirPath ? `?path=${encodeURIComponent(dirPath)}` : '';
    return request<{
      currentPath: string;
      parentPath: string | null;
      homePath: string;
      hasGitignore: boolean;
      hasGit: boolean;
      directories: Array<{ name: string; path: string }>;
    }>(`/api/repositories/local-browse${query}`);
  },

  scanLocalFolderPreview(dirPath: string) {
    return request<{
      folderLabel: string;
      resolvedPath: string;
      files: Array<{ fileName: string; relativePath: string; content: string }>;
      skippedCount: number;
      gitignoreSkippedCount: number;
      ignoredDirsSkippedCount: number;
      binarySkippedCount: number;
      totalBytes: number;
    }>('/api/repositories/local-scan', {
      method: 'POST',
      body: JSON.stringify({ path: dirPath }),
    });
  },

  uploadLocalRepository(payload: {
    name?: string;
    folderLabel?: string;
    files: Array<{ relativePath: string; content: string }>;
    autoReviewEnabled?: boolean;
    slackEnabled?: boolean;
    slackChannelOverride?: string | null;
    runInitialAnalysis?: boolean;
  }) {
    return request<{
      repository: Repository;
      initialReview: CodeReviewDetail | null;
      writtenCount: number;
    }>('/api/repositories/upload-local', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateLocalRepositoryUpload(
    id: string,
    payload: {
      name?: string;
      files: Array<{ relativePath: string; content: string }>;
      resetSnapshot?: boolean;
      runInitialAnalysis?: boolean;
      autoReviewEnabled?: boolean;
      slackEnabled?: boolean;
      slackChannelOverride?: string | null;
    }
  ) {
    return request<{
      repository: Repository;
      review: CodeReviewDetail | null;
      writtenCount: number;
    }>(`/api/repositories/${id}/upload-local`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateRepository(
    id: string,
    payload: Partial<{
      name: string;
      url: string;
      defaultBranch: string;
      selectedBranch: string | null;
      autoReviewEnabled: boolean;
      slackEnabled: boolean;
      slackChannelOverride: string | null;
      token: string | null;
      credentialId: string | null;
      gitUsername: string | null;
      credentialLabel: string | null;
      saveCredential: boolean;
      authMethod: AuthMethod;
      resetSnapshot: boolean;
    }>
  ) {
    return request<{ repository: Repository }>(`/api/repositories/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteRepository(id: string) {
    return request<{ deleted: boolean }>(`/api/repositories/${id}`, {
      method: 'DELETE',
    });
  },

  resolveIssueTopic(repositoryId: string, topicId: string) {
    return request<{
      solvedTopic: { id: string; title: string; status: string } | null;
      activeOpenCount: number;
      updatedReviewId: string | null;
    }>(`/api/repositories/${repositoryId}/issue-topics/${topicId}/resolve`, {
      method: 'POST',
    });
  },

  fetchBranches(id: string) {
    return request<{ branches: string[] }>(`/api/repositories/${id}/branches`);
  },

  pullAndReviewRepository(
    id: string,
    options?: {
      branch?: string;
      standardMode?: StandardSelectionMode;
      standardIds?: string[];
      mdFolderPath?: string;
      aiProvider?: AiProviderType;
      aiModel?: string;
    }
  ) {
    return request<{ review: CodeReviewDetail | null; repository: Repository }>(
      `/api/repositories/${id}/pull-and-review`,
      {
        method: 'POST',
        body: JSON.stringify(options || {}),
      }
    );
  },

  analyzeRepository(
    id: string,
    options?: {
      branch?: string;
      standardMode?: StandardSelectionMode;
      standardIds?: string[];
      mdFolderPath?: string;
      aiProvider?: AiProviderType;
      aiModel?: string;
    }
  ) {
    return request<{ review: CodeReviewDetail }>(`/api/repositories/${id}/analyze`, {
      method: 'POST',
      body: JSON.stringify(options || {}),
    });
  },

  compareBranches(
    id: string,
    payload: {
      baseBranch: string;
      targetBranch: string;
      sendSlack?: boolean;
      sendSlackIfHighRisk?: boolean;
      standardMode?: StandardSelectionMode;
      standardIds?: string[];
      mdFolderPath?: string;
      aiProvider?: AiProviderType;
      aiModel?: string;
    }
  ) {
    return request<{ review: CodeReviewDetail }>(
      `/api/repositories/${id}/compare-branches`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  scanMarkdownFolder(folderPath: string) {
    return request<{
      resolvedPath: string;
      standards: CodingStandard[];
      bundledFolderStandard?: CodingStandard;
    }>('/api/standards/scan-folder', {
      method: 'POST',
      body: JSON.stringify({ folderPath }),
    });
  },

  importMarkdownFolder(folderPath: string, isDefault = true) {
    return request<{
      resolvedPath: string;
      importedCount: number;
      fileCountInFolder?: number;
      standards: CodingStandard[];
    }>('/api/standards/import-folder', {
      method: 'POST',
      body: JSON.stringify({ folderPath, isDefault }),
    });
  },

  uploadMarkdownFiles(payload: {
    files: Array<{ fileName: string; relativePath?: string; content: string }>;
    isDefault?: boolean;
    folderLabel?: string;
    bundleAsFolder?: boolean;
  }) {
    return request<{
      uploadedCount: number;
      createdCount: number;
      updatedCount: number;
      skippedCount: number;
      bundledFolder?: boolean;
      fileCountInFolder?: number;
      standards: CodingStandard[];
    }>('/api/standards/upload-files', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  reviewAllReposWithStandards(payload: {
    standardMode: StandardSelectionMode;
    standardIds?: string[];
    mdFolderPath?: string;
    aiProvider?: AiProviderType;
    aiModel?: string;
  }) {
    return request<{
      totalRepos: number;
      reviewedCount: number;
      failedCount: number;
      results: Array<{
        repositoryId: string;
        repositoryName: string;
        ok: boolean;
        reviewId?: string;
        riskScore?: number;
        productionVerdict?: string;
        deduplicated?: boolean;
        lifecycleStatus?: string;
        openIssuesCount?: number;
        error?: string;
      }>;
    }>('/api/standards/review-all-repos', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listStandards(language?: string) {
    const params = new URLSearchParams();
    if (language && language !== 'all') params.set('language', language);
    return request<{
      standards: CodingStandard[];
      languages: Array<{ value: string; label: string }>;
    }>(`/api/standards?${params.toString()}`);
  },

  getStandardDetail(id: string) {
    return request<{
      standard: CodingStandard;
      extractedRules: Array<{
        id: string;
        title: string;
        description: string;
        severity: SeverityLevel;
        category: string;
        token: string;
      }>;
    }>(`/api/standards/${id}`);
  },

  createStandard(payload: {
    title: string;
    fileName: string;
    language: string;
    description?: string;
    content: string;
    isDefault: boolean;
  }) {
    return request<{ standard: CodingStandard; extractedRulesCount: number }>(
      '/api/standards',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  updateStandard(
    id: string,
    payload: Partial<{
      title: string;
      fileName: string;
      language: string;
      description: string;
      content: string;
      isDefault: boolean;
    }>
  ) {
    return request<{ standard: CodingStandard; extractedRulesCount: number }>(
      `/api/standards/${id}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  deleteStandard(id: string) {
    return request<{ deleted: boolean }>(`/api/standards/${id}`, {
      method: 'DELETE',
    });
  },

  listSuggestedProfiles() {
    return request<{
      profiles: Array<{
        key: string;
        language: string;
        title: string;
        fileName: string;
        tagline: string;
        focusAreas: string[];
      }>;
    }>('/api/standards/suggested-profiles');
  },

  generateAiStandard(payload: {
    language: string;
    title?: string;
    fileName?: string;
    focus?: string;
    saveImmediately?: boolean;
    targetStandardId?: string;
  }) {
    return request<{
      standard: CodingStandard | null;
      generatedContent: string;
      engineUsed: string;
      extractedRulesCount: number;
      revisionId: string;
      generatedAt: string;
    }>('/api/standards/generate-ai', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listReviews(filters?: {
    repositoryId?: string;
    reviewType?: ReviewType | 'all';
    status?: string;
    severity?: string;
  }) {
    const params = new URLSearchParams();
    if (filters?.repositoryId) params.set('repositoryId', filters.repositoryId);
    if (filters?.reviewType) params.set('reviewType', filters.reviewType);
    if (filters?.status) params.set('status', filters.status);
    if (filters?.severity) params.set('severity', filters.severity);
    return request<{ reviews: CodeReviewListItem[] }>(
      `/api/reviews?${params.toString()}`
    );
  },

  getReviewDetail(id: string) {
    return request<{ review: CodeReviewDetail }>(`/api/reviews/${id}`);
  },

  sendReviewToSlack(id: string) {
    return request<{ slackLog: SlackLog }>(`/api/reviews/${id}/send-slack`, {
      method: 'POST',
    });
  },

  rerunReview(
    id: string,
    options?: {
      standardMode?: StandardSelectionMode;
      standardIds?: string[];
      mdFolderPath?: string;
      aiProvider?: AiProviderType;
      aiModel?: string;
    }
  ) {
    return request<{ review: CodeReviewDetail }>(`/api/reviews/${id}/rerun`, {
      method: 'POST',
      body: JSON.stringify(options || {}),
    });
  },

  recalculateRiskScores() {
    return request<{ updatedCount: number }>('/api/reviews/recalculate-scores', {
      method: 'POST',
    });
  },

  listSlackLogs() {
    return request<{ logs: SlackLog[] }>('/api/slack/logs');
  },

  testSlack(channel?: string) {
    return request<{ log: SlackLog }>('/api/slack/test', {
      method: 'POST',
      body: JSON.stringify({ channel }),
    });
  },

  retrySlackLog(id: string) {
    return request<{ log: SlackLog }>(`/api/slack/logs/${id}/retry`, {
      method: 'POST',
    });
  },

  getSettings() {
    return request<{ settings: PublicSettings }>('/api/settings');
  },

  updateSettings(
    payload: Partial<{
      aiProvider: AiProviderType;
      aiApiKey: string;
      aiModel: string;
      aiBaseUrl: string;
      slackWebhookUrl: string;
      slackBotToken: string;
      slackChannelName: string;
      slackMinSeverity: SeverityLevel;
      slackEnabledGlobal: boolean;
      githubClientId: string;
      githubClientSecret: string;
      gitlabClientId: string;
      gitlabClientSecret: string;
      gitlabBaseUrl: string;
      pollIntervalSeconds: number;
      riskScoringPolicy: Partial<RiskScoringPolicy>;
      customRecommendations: MdRecommendationItem[];
      defaultMdFolderPath: string;
    }>
  ) {
    return request<{
      settings: PublicSettings;
      policySync?: {
        updatedCount: number;
        updatedProjectsCount: number;
        updatedMarkdownCount: number;
      };
    }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  testAiConnection(payload: {
    aiProvider: Exclude<AiProviderType, 'builtin'>;
    aiApiKey?: string;
    aiBaseUrl?: string;
  }) {
    return request<{ ok: boolean; provider: AiProviderType; message: string }>(
      '/api/settings/test-ai',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  seedSampleData() {
    return request<{ seeded: boolean; repositoriesCreated: number }>(
      '/api/settings/seed-sample',
      { method: 'POST' }
    );
  },

  startOAuth(provider: GitProvider, gitlabBaseUrl?: string) {
    const params = new URLSearchParams();
    if (gitlabBaseUrl) params.set('gitlabBaseUrl', gitlabBaseUrl);
    return request<{ authorizeUrl: string; state: string }>(
      `/api/oauth/${provider}/start?${params.toString()}`
    );
  },

  consumeOAuthSession(key: string) {
    return request<{
      provider: GitProvider;
      token: string;
      scopeSummary: string;
      gitUsername?: string | null;
      credentialId?: string | null;
    }>(`/api/oauth/session/${key}`);
  },

  listGitCredentials(provider?: GitCredentialProvider) {
    const params = new URLSearchParams();
    if (provider) params.set('provider', provider);
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request<{ credentials: GitCredential[] }>(`/api/git-credentials${suffix}`);
  },

  createGitCredential(payload: {
    provider: GitCredentialProvider;
    label?: string;
    gitUsername?: string;
    hostUrl?: string;
    token?: string;
    isDefault?: boolean;
    verify?: boolean;
  }) {
    return request<{ credential: GitCredential; warnings?: string[] }>(
      '/api/git-credentials',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  updateGitCredential(
    id: string,
    payload: {
      label?: string;
      gitUsername?: string;
      hostUrl?: string;
      token?: string;
      isDefault?: boolean;
      verify?: boolean;
    }
  ) {
    return request<{ credential: GitCredential; warnings?: string[] }>(
      `/api/git-credentials/${id}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  verifyGitCredential(id: string) {
    return request<{
      ok: boolean;
      credential: GitCredential;
      verification: {
        gitUsername: string;
        scopeSummary: string;
        warnings: string[];
      };
    }>(`/api/git-credentials/${id}/verify`, { method: 'POST' });
  },

  setDefaultGitCredential(id: string) {
    return request<{ credential: GitCredential }>(`/api/git-credentials/${id}/default`, {
      method: 'POST',
    });
  },

  deleteGitCredential(id: string) {
    return request<{ deleted: boolean }>(`/api/git-credentials/${id}`, {
      method: 'DELETE',
    });
  },

  shareRepository(
    repositoryId: string,
    targetUserCode: string,
    options?: {
      privateShareMode?: 'verify_recipient' | 'owner_granted';
      allowPrivateAccess?: boolean;
    }
  ) {
    return request<{ share: RepositoryShare; repository: Repository }>(
      `/api/repositories/${repositoryId}/share`,
      {
        method: 'POST',
        body: JSON.stringify({
          targetUserCode,
          ...(options || {}),
        }),
      }
    );
  },

  verifySharedRepoAccess(
    repositoryId: string,
    payload: { token?: string; credentialId?: string; saveCredential?: boolean }
  ) {
    return request<{ unlocked: boolean; repository: Repository }>(
      `/api/repositories/${repositoryId}/verify-access`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  declineSharedRepoInvite(repositoryId: string) {
    return request<{ declined: boolean }>(
      `/api/repositories/${repositoryId}/decline-share`,
      {
        method: 'DELETE',
      }
    );
  },

  revokeRepositoryShare(repositoryId: string, targetUserId: string) {
    return request<{ revoked: boolean; repository: Repository }>(
      `/api/repositories/${repositoryId}/share/${targetUserId}`,
      {
        method: 'DELETE',
      }
    );
  },

  shareStandard(standardId: string, targetUserCode: string) {
    return request<{ share: CodingStandardShare; standard: CodingStandard }>(
      `/api/standards/${standardId}/share`,
      {
        method: 'POST',
        body: JSON.stringify({ targetUserCode }),
      }
    );
  },

  revokeStandardShare(standardId: string, targetUserId: string) {
    return request<{ revoked: boolean; standard: CodingStandard }>(
      `/api/standards/${standardId}/share/${targetUserId}`,
      {
        method: 'DELETE',
      }
    );
  },

  refreshRepositoryContext(repositoryId: string) {
    return request<{ repository: Repository }>(
      `/api/repositories/${repositoryId}/context/refresh`,
      { method: 'POST' }
    );
  },

  getRepositoryIssuesOverview(repositoryId: string) {
    return request<RepositoryIssuesOverview>(
      `/api/repositories/${repositoryId}/issues-overview`
    );
  },

  listReviewSuggestions(reviewId: string) {
    return request<{
      suggestions: CodeSuggestion[];
      repositoryProvider: GitProvider;
      defaultBranch: string;
      isOwner: boolean;
    }>(`/api/reviews/${reviewId}/suggestions`);
  },

  updateReviewSuggestion(
    reviewId: string,
    suggestionId: string,
    payload: { status?: SuggestionStatus; suggestedCode?: string }
  ) {
    return request<{ suggestion: CodeSuggestion; memoryUpdated?: boolean }>(
      `/api/reviews/${reviewId}/suggestions/${suggestionId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  bulkUpdateReviewSuggestions(
    reviewId: string,
    payload: { status: SuggestionStatus; suggestionIds?: string[] }
  ) {
    return request<{ suggestions: CodeSuggestion[]; memoryUpdated?: boolean }>(
      `/api/reviews/${reviewId}/suggestions/bulk-status`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  commitReviewSuggestions(
    reviewId: string,
    payload: {
      suggestionIds?: string[];
      customFileContents?: Record<string, string>;
      branch?: string;
      commitMessage?: string;
      overrideToken?: string;
      credentialId?: string;
      saveCredential?: boolean;
      credentialLabel?: string;
    }
  ) {
    return request<{
      commitSha: string;
      branch: string;
      filesUpdated: string[];
      commitUrl: string | null;
      suggestions: CodeSuggestion[];
      solvedTopicsCount: number;
      solvedTopics: RepoIssueTopic[];
    }>(`/api/reviews/${reviewId}/suggestions/commit`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  downloadReviewSuggestions(
    reviewId: string,
    payload: {
      suggestionIds?: string[];
      customFileContents?: Record<string, string>;
      branch?: string;
      recordFixActivity?: boolean;
      finalApproval?: boolean;
    }
  ) {
    return request<{
      files: Array<{
        filePath: string;
        originalContent: string;
        updatedContent: string;
        appliedCount: number;
      }>;
      combinedPatch: string;
      zipBase64: string;
      zipFileName: string;
      suggestions?: CodeSuggestion[];
      solvedTopicsCount: number;
      solvedTopics: RepoIssueTopic[];
    }>(`/api/reviews/${reviewId}/suggestions/download`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getReviewFileContent(reviewId: string, filePath: string, branch?: string) {
    const params = new URLSearchParams({ filePath });
    if (branch) params.set('branch', branch);
    return request<{
      filePath: string;
      branch: string;
      originalContent: string;
      updatedContent: string;
      appliedCount: number;
      fromDiffFallback: boolean;
      suggestionLineMap: Record<string, number>;
    }>(`/api/reviews/${reviewId}/suggestions/file-content?${params.toString()}`);
  },
};
