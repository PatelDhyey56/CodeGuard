import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import envConfig from '../config/env.js';
import {
  AiProviderType,
  AppliedCodingStandard,
  BranchCommitSummary,
  CodeReviewDetailDto,
  CodeReviewListDto,
  CodeReviewRecord,
  CodingStandardRecord,
  DiffFile,
  FindingCategory,
  FindingRecord,
  GitProvider,
  IssueLifecycleSummary,
  IssueTopicStatus,
  MajorProductionChange,
  MdRecommendationItem,
  ProductionVerdict,
  PublicSettingsDto,
  PublicUserDto,
  RepoIssueTopicRecord,
  RepositoryPublicDto,
  RepositoryRecord,
  RepositoryShareDto,
  ReviewStatus,
  ReviewType,
  RiskScoreBreakdown,
  RiskScoringPolicy,
  RuntimeSettings,
  SeverityLevel,
  SlackDeliveryStatus,
  SlackNotificationLogRecord,
  TriggerType,
  UserRecord,
} from '../types/index.js';
import { decryptSecret, encryptSecret, maskSecret } from '../utils/crypto.js';

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    dbInstance = new DatabaseSync(envConfig.dbPath);
    dbInstance.exec('PRAGMA journal_mode = WAL;');
    dbInstance.exec('PRAGMA foreign_keys = ON;');
    initializeSchema(dbInstance);
  }
  return dbInstance;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS repositories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      provider TEXT NOT NULL CHECK(provider IN ('github', 'gitlab', 'local')),
      url TEXT NOT NULL,
      owner TEXT NOT NULL,
      repo_name TEXT NOT NULL,
      visibility TEXT NOT NULL CHECK(visibility IN ('public', 'private')),
      default_branch TEXT NOT NULL DEFAULT 'main',
      selected_branch TEXT,
      auth_method TEXT NOT NULL CHECK(auth_method IN ('none', 'pat', 'oauth')),
      encrypted_token TEXT,
      token_scope_summary TEXT,
      auto_review_enabled INTEGER NOT NULL DEFAULT 1,
      slack_enabled INTEGER NOT NULL DEFAULT 1,
      slack_channel_override TEXT,
      webhook_secret TEXT NOT NULL,
      last_checked_commit_sha TEXT,
      last_review_status TEXT NOT NULL DEFAULT 'never',
      last_review_at TEXT,
      local_has_git INTEGER NOT NULL DEFAULT 0,
      local_snapshot_json TEXT NOT NULL DEFAULT 'null',
      owner_user_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      user_code TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS repository_shares (
      id TEXT PRIMARY KEY,
      repository_id TEXT NOT NULL,
      shared_with_user_id TEXT NOT NULL,
      shared_by_user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(repository_id, shared_with_user_id),
      FOREIGN KEY (repository_id) REFERENCES repositories(id) ON DELETE CASCADE,
      FOREIGN KEY (shared_with_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (shared_by_user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS code_reviews (
      id TEXT PRIMARY KEY,
      repository_id TEXT NOT NULL,
      review_type TEXT NOT NULL DEFAULT 'commit',
      branch TEXT NOT NULL,
      base_branch TEXT,
      target_branch TEXT,
      commits_count INTEGER NOT NULL DEFAULT 1,
      commit_sha TEXT NOT NULL,
      parent_commit_sha TEXT,
      commit_message TEXT NOT NULL,
      commit_author TEXT NOT NULL,
      commit_author_email TEXT,
      committed_at TEXT NOT NULL,
      compare_url TEXT,
      status TEXT NOT NULL CHECK(status IN ('queued', 'running', 'completed', 'failed')),
      trigger_type TEXT NOT NULL CHECK(trigger_type IN ('manual', 'auto_poll', 'webhook')),
      analyzer_engine TEXT NOT NULL,
      risk_score INTEGER NOT NULL DEFAULT 0,
      production_verdict TEXT NOT NULL DEFAULT 'SAFE_TO_DEPLOY',
      summary TEXT NOT NULL DEFAULT '',
      files_changed_count INTEGER NOT NULL DEFAULT 0,
      additions INTEGER NOT NULL DEFAULT 0,
      deletions INTEGER NOT NULL DEFAULT 0,
      critical_count INTEGER NOT NULL DEFAULT 0,
      high_count INTEGER NOT NULL DEFAULT 0,
      medium_count INTEGER NOT NULL DEFAULT 0,
      low_count INTEGER NOT NULL DEFAULT 0,
      diff_files_json TEXT NOT NULL DEFAULT '[]',
      commits_json TEXT NOT NULL DEFAULT '[]',
      major_changes_json TEXT NOT NULL DEFAULT '[]',
      risk_breakdown_json TEXT NOT NULL DEFAULT 'null',
      applied_standards_json TEXT NOT NULL DEFAULT '[]',
      error_message TEXT,
      duration_ms INTEGER,
      created_at TEXT NOT NULL,
      completed_at TEXT,
      FOREIGN KEY (repository_id) REFERENCES repositories(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS findings (
      id TEXT PRIMARY KEY,
      review_id TEXT NOT NULL,
      repository_id TEXT NOT NULL,
      severity TEXT NOT NULL CHECK(severity IN ('critical', 'high', 'medium', 'low')),
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      production_impact TEXT NOT NULL,
      recommendation TEXT NOT NULL,
      file_path TEXT NOT NULL,
      line_number INTEGER,
      code_snippet TEXT,
      rule_id TEXT NOT NULL,
      source TEXT NOT NULL CHECK(source IN ('static_engine', 'ai_llm')),
      created_at TEXT NOT NULL,
      FOREIGN KEY (review_id) REFERENCES code_reviews(id) ON DELETE CASCADE,
      FOREIGN KEY (repository_id) REFERENCES repositories(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS slack_notifications (
      id TEXT PRIMARY KEY,
      review_id TEXT,
      repository_id TEXT,
      channel TEXT NOT NULL,
      delivery_method TEXT NOT NULL CHECK(delivery_method IN ('webhook', 'bot_api')),
      status TEXT NOT NULL CHECK(status IN ('delivered', 'failed', 'pending', 'skipped')),
      http_status INTEGER,
      response_body TEXT,
      payload_json TEXT NOT NULL,
      error_message TEXT,
      sent_at TEXT NOT NULL,
      FOREIGN KEY (review_id) REFERENCES code_reviews(id) ON DELETE SET NULL,
      FOREIGN KEY (repository_id) REFERENCES repositories(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_states (
      state TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS coding_standards (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      file_name TEXT NOT NULL,
      language TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      extracted_rules_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS repo_issue_topics (
      id TEXT PRIMARY KEY,
      repository_id TEXT NOT NULL,
      scope_key TEXT NOT NULL,
      topic_key TEXT NOT NULL,
      rule_id TEXT NOT NULL,
      title TEXT NOT NULL,
      severity TEXT NOT NULL CHECK(severity IN ('critical', 'high', 'medium', 'low')),
      category TEXT NOT NULL,
      file_path TEXT NOT NULL,
      line_number INTEGER,
      recommendation TEXT NOT NULL DEFAULT '',
      first_commit_sha TEXT NOT NULL,
      last_commit_sha TEXT NOT NULL,
      resolved_commit_sha TEXT,
      status TEXT NOT NULL CHECK(status IN ('open', 'resolved')) DEFAULT 'open',
      occurrences_count INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      resolved_at TEXT,
      FOREIGN KEY (repository_id) REFERENCES repositories(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_reviews_repo_created ON code_reviews(repository_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reviews_created ON code_reviews(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_findings_review ON findings(review_id);
    CREATE INDEX IF NOT EXISTS idx_findings_severity ON findings(severity, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_slack_review ON slack_notifications(review_id, sent_at DESC);
    CREATE INDEX IF NOT EXISTS idx_standards_lang ON coding_standards(language, is_default DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_issue_topics_unique ON repo_issue_topics(repository_id, scope_key, topic_key);
    CREATE INDEX IF NOT EXISTS idx_issue_topics_status ON repo_issue_topics(repository_id, scope_key, status);
    CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON user_sessions(token_hash);
    CREATE INDEX IF NOT EXISTS idx_repo_shares_user ON repository_shares(shared_with_user_id);
  `);

  ensureRepositoriesSchema(db);
  ensureCodeReviewColumns(db);
  seedDefaultSettings(db);
}

function ensureRepositoriesSchema(db: DatabaseSync): void {
  const tableRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='repositories'")
    .get() as { sql?: string } | undefined;

  if (tableRow?.sql && !tableRow.sql.includes("'local'")) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN TRANSACTION;');
    try {
      db.exec(`
        CREATE TABLE repositories_new (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          provider TEXT NOT NULL CHECK(provider IN ('github', 'gitlab', 'local')),
          url TEXT NOT NULL,
          owner TEXT NOT NULL,
          repo_name TEXT NOT NULL,
          visibility TEXT NOT NULL CHECK(visibility IN ('public', 'private')),
          default_branch TEXT NOT NULL DEFAULT 'main',
          selected_branch TEXT,
          auth_method TEXT NOT NULL CHECK(auth_method IN ('none', 'pat', 'oauth')),
          encrypted_token TEXT,
          token_scope_summary TEXT,
          auto_review_enabled INTEGER NOT NULL DEFAULT 1,
          slack_enabled INTEGER NOT NULL DEFAULT 1,
          slack_channel_override TEXT,
          webhook_secret TEXT NOT NULL,
          last_checked_commit_sha TEXT,
          last_review_status TEXT NOT NULL DEFAULT 'never',
          last_review_at TEXT,
          local_has_git INTEGER NOT NULL DEFAULT 0,
          local_snapshot_json TEXT NOT NULL DEFAULT 'null',
          owner_user_id TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        INSERT INTO repositories_new (
          id, name, provider, url, owner, repo_name, visibility, default_branch, selected_branch,
          auth_method, encrypted_token, token_scope_summary, auto_review_enabled, slack_enabled,
          slack_channel_override, webhook_secret, last_checked_commit_sha, last_review_status,
          last_review_at, created_at, updated_at
        )
        SELECT
          id, name, provider, url, owner, repo_name, visibility, default_branch, selected_branch,
          auth_method, encrypted_token, token_scope_summary, auto_review_enabled, slack_enabled,
          slack_channel_override, webhook_secret, last_checked_commit_sha, last_review_status,
          last_review_at, created_at, updated_at
        FROM repositories;

        DROP TABLE repositories;
        ALTER TABLE repositories_new RENAME TO repositories;
      `);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
    return;
  }

  const columns = db.prepare('PRAGMA table_info(repositories)').all() as Array<{
    name: string;
  }>;
  const existing = new Set(columns.map((c) => c.name));
  if (!existing.has('local_has_git')) {
    db.exec('ALTER TABLE repositories ADD COLUMN local_has_git INTEGER NOT NULL DEFAULT 0;');
  }
  if (!existing.has('local_snapshot_json')) {
    db.exec("ALTER TABLE repositories ADD COLUMN local_snapshot_json TEXT NOT NULL DEFAULT 'null';");
  }
  if (!existing.has('owner_user_id')) {
    db.exec('ALTER TABLE repositories ADD COLUMN owner_user_id TEXT;');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_repos_owner ON repositories(owner_user_id);');
}

function ensureCodeReviewColumns(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(code_reviews)').all() as Array<{
    name: string;
  }>;
  const existing = new Set(columns.map((c) => c.name));

  const migrations: Array<[string, string]> = [
    ['review_type', "TEXT NOT NULL DEFAULT 'commit'"],
    ['base_branch', 'TEXT'],
    ['target_branch', 'TEXT'],
    ['commits_count', 'INTEGER NOT NULL DEFAULT 1'],
    ['commits_json', "TEXT NOT NULL DEFAULT '[]'"],
    ['major_changes_json', "TEXT NOT NULL DEFAULT '[]'"],
    ['risk_breakdown_json', "TEXT NOT NULL DEFAULT 'null'"],
    ['applied_standards_json', "TEXT NOT NULL DEFAULT '[]'"],
    ['issue_lifecycle_json', "TEXT NOT NULL DEFAULT 'null'"],
  ];

  for (const [col, definition] of migrations) {
    if (!existing.has(col)) {
      db.exec(`ALTER TABLE code_reviews ADD COLUMN ${col} ${definition};`);
    }
  }
}

export const DEFAULT_RISK_SCORING_POLICY: RiskScoringPolicy = {
  criticalWeight: 45,
  highWeight: 20,
  mediumWeight: 8,
  lowWeight: 2,
  blockThreshold: 70,
  reviewThreshold: 25,
};

function sanitizeRiskPolicy(raw: Partial<RiskScoringPolicy>): RiskScoringPolicy {
  const clamp = (val: unknown, min: number, max: number, fallback: number): number => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.round(n)));
  };
  const reviewThreshold = clamp(
    raw.reviewThreshold,
    5,
    90,
    DEFAULT_RISK_SCORING_POLICY.reviewThreshold
  );
  const blockThreshold = Math.max(
    reviewThreshold + 5,
    clamp(raw.blockThreshold, 15, 100, DEFAULT_RISK_SCORING_POLICY.blockThreshold)
  );
  return {
    criticalWeight: clamp(raw.criticalWeight, 10, 100, DEFAULT_RISK_SCORING_POLICY.criticalWeight),
    highWeight: clamp(raw.highWeight, 5, 60, DEFAULT_RISK_SCORING_POLICY.highWeight),
    mediumWeight: clamp(raw.mediumWeight, 1, 30, DEFAULT_RISK_SCORING_POLICY.mediumWeight),
    lowWeight: clamp(raw.lowWeight, 0, 15, DEFAULT_RISK_SCORING_POLICY.lowWeight),
    blockThreshold,
    reviewThreshold,
  };
}

function seedDefaultSettings(db: DatabaseSync): void {
  const now = new Date().toISOString();
  const defaults: Record<string, string> = {
    aiProvider: envConfig.aiProvider,
    aiApiKeyEncrypted: envConfig.aiApiKey ? encryptSecret(envConfig.aiApiKey) : '',
    aiModel: envConfig.aiModel,
    aiBaseUrl: envConfig.aiBaseUrl,
    slackWebhookUrlEncrypted: envConfig.slackWebhookUrl
      ? encryptSecret(envConfig.slackWebhookUrl)
      : '',
    slackBotTokenEncrypted: envConfig.slackBotToken
      ? encryptSecret(envConfig.slackBotToken)
      : '',
    slackChannelName: envConfig.slackChannelName,
    slackMinSeverity: 'low',
    slackEnabledGlobal: 'true',
    githubClientId: envConfig.githubClientId,
    githubClientSecretEncrypted: envConfig.githubClientSecret
      ? encryptSecret(envConfig.githubClientSecret)
      : '',
    gitlabClientId: envConfig.gitlabClientId,
    gitlabClientSecretEncrypted: envConfig.gitlabClientSecret
      ? encryptSecret(envConfig.gitlabClientSecret)
      : '',
    gitlabBaseUrl: envConfig.gitlabBaseUrl,
    pollIntervalSeconds: String(envConfig.pollIntervalSeconds),
    riskScoringPolicyJson: JSON.stringify(DEFAULT_RISK_SCORING_POLICY),
    customRecommendationsJson: '[]',
    defaultMdFolderPath: '',
  };

  const insertStmt = db.prepare(
    'INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)'
  );
  for (const [k, v] of Object.entries(defaults)) {
    insertStmt.run(k, v, now);
  }
}

export function getRuntimeSettings(): RuntimeSettings {
  const db = getDb();
  const rows = db.prepare('SELECT key, value FROM app_settings').all() as Array<{
    key: string;
    value: string;
  }>;
  const map = new Map<string, string>();
  for (const row of rows) {
    map.set(row.key, row.value);
  }

  return {
    aiProvider: (map.get('aiProvider') as AiProviderType) || 'builtin',
    aiApiKeyEncrypted: map.get('aiApiKeyEncrypted') || '',
    aiModel: map.get('aiModel') || 'default',
    aiBaseUrl: map.get('aiBaseUrl') || '',
    slackWebhookUrlEncrypted: map.get('slackWebhookUrlEncrypted') || '',
    slackBotTokenEncrypted: map.get('slackBotTokenEncrypted') || '',
    slackChannelName: map.get('slackChannelName') || '#prod-code-alerts',
    slackMinSeverity: (map.get('slackMinSeverity') as SeverityLevel) || 'low',
    slackEnabledGlobal: map.get('slackEnabledGlobal') !== 'false',
    githubClientId: map.get('githubClientId') || '',
    githubClientSecretEncrypted: map.get('githubClientSecretEncrypted') || '',
    gitlabClientId: map.get('gitlabClientId') || '',
    gitlabClientSecretEncrypted: map.get('gitlabClientSecretEncrypted') || '',
    gitlabBaseUrl: map.get('gitlabBaseUrl') || 'https://gitlab.com',
    pollIntervalSeconds: Number(map.get('pollIntervalSeconds') || 120),
    riskScoringPolicy: sanitizeRiskPolicy(
      safeJsonParse<Partial<RiskScoringPolicy>>(
        map.get('riskScoringPolicyJson') || '{}',
        {}
      )
    ),
    customRecommendations: safeJsonParse<MdRecommendationItem[]>(
      map.get('customRecommendationsJson') || '[]',
      []
    ),
    defaultMdFolderPath: map.get('defaultMdFolderPath') || '',
  };
}

export function getPublicSettings(): PublicSettingsDto {
  const s = getRuntimeSettings();
  const webhookPlain = decryptSecret(s.slackWebhookUrlEncrypted);
  const botTokenPlain = decryptSecret(s.slackBotTokenEncrypted);
  const aiKeyPlain = decryptSecret(s.aiApiKeyEncrypted);
  const ghSecretPlain = decryptSecret(s.githubClientSecretEncrypted);
  const glSecretPlain = decryptSecret(s.gitlabClientSecretEncrypted);

  return {
    aiProvider: s.aiProvider,
    aiModel: s.aiModel,
    aiBaseUrl: s.aiBaseUrl,
    hasAiApiKey: Boolean(aiKeyPlain),
    slackChannelName: s.slackChannelName,
    slackMinSeverity: s.slackMinSeverity,
    slackEnabledGlobal: s.slackEnabledGlobal,
    hasSlackWebhook: Boolean(webhookPlain),
    slackWebhookMasked: maskSecret(webhookPlain),
    hasSlackBotToken: Boolean(botTokenPlain),
    githubClientId: s.githubClientId,
    githubOAuthConfigured: Boolean(s.githubClientId && ghSecretPlain),
    gitlabClientId: s.gitlabClientId,
    gitlabOAuthConfigured: Boolean(s.gitlabClientId && glSecretPlain),
    gitlabBaseUrl: s.gitlabBaseUrl,
    pollIntervalSeconds: s.pollIntervalSeconds,
    riskScoringPolicy: s.riskScoringPolicy,
    customRecommendations: s.customRecommendations,
    defaultMdFolderPath: s.defaultMdFolderPath,
  };
}

export function updateSettings(updates: {
  aiProvider?: AiProviderType;
  aiApiKey?: string;
  aiModel?: string;
  aiBaseUrl?: string;
  slackWebhookUrl?: string;
  slackBotToken?: string;
  slackChannelName?: string;
  slackMinSeverity?: SeverityLevel;
  slackEnabledGlobal?: boolean;
  githubClientId?: string;
  githubClientSecret?: string;
  gitlabClientId?: string;
  gitlabClientSecret?: string;
  gitlabBaseUrl?: string;
  pollIntervalSeconds?: number;
  riskScoringPolicy?: Partial<RiskScoringPolicy>;
  customRecommendations?: MdRecommendationItem[];
  defaultMdFolderPath?: string;
}): PublicSettingsDto {
  const db = getDb();
  const now = new Date().toISOString();
  const upsert = db.prepare(
    'INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  );

  if (updates.aiProvider !== undefined) upsert.run('aiProvider', updates.aiProvider, now);
  if (updates.aiApiKey !== undefined) {
    upsert.run('aiApiKeyEncrypted', updates.aiApiKey ? encryptSecret(updates.aiApiKey) : '', now);
  }
  if (updates.aiModel !== undefined) upsert.run('aiModel', updates.aiModel, now);
  if (updates.aiBaseUrl !== undefined) upsert.run('aiBaseUrl', updates.aiBaseUrl, now);

  if (updates.slackWebhookUrl !== undefined) {
    upsert.run(
      'slackWebhookUrlEncrypted',
      updates.slackWebhookUrl ? encryptSecret(updates.slackWebhookUrl) : '',
      now
    );
  }
  if (updates.slackBotToken !== undefined) {
    upsert.run(
      'slackBotTokenEncrypted',
      updates.slackBotToken ? encryptSecret(updates.slackBotToken) : '',
      now
    );
  }
  if (updates.slackChannelName !== undefined) {
    upsert.run('slackChannelName', updates.slackChannelName, now);
  }
  if (updates.slackMinSeverity !== undefined) {
    upsert.run('slackMinSeverity', updates.slackMinSeverity, now);
  }
  if (updates.slackEnabledGlobal !== undefined) {
    upsert.run('slackEnabledGlobal', String(updates.slackEnabledGlobal), now);
  }
  if (updates.githubClientId !== undefined) upsert.run('githubClientId', updates.githubClientId, now);
  if (updates.githubClientSecret !== undefined) {
    upsert.run(
      'githubClientSecretEncrypted',
      updates.githubClientSecret ? encryptSecret(updates.githubClientSecret) : '',
      now
    );
  }
  if (updates.gitlabClientId !== undefined) upsert.run('gitlabClientId', updates.gitlabClientId, now);
  if (updates.gitlabClientSecret !== undefined) {
    upsert.run(
      'gitlabClientSecretEncrypted',
      updates.gitlabClientSecret ? encryptSecret(updates.gitlabClientSecret) : '',
      now
    );
  }
  if (updates.gitlabBaseUrl !== undefined) {
    upsert.run('gitlabBaseUrl', updates.gitlabBaseUrl.replace(/\/+$/, ''), now);
  }
  if (updates.pollIntervalSeconds !== undefined) {
    upsert.run('pollIntervalSeconds', String(Math.max(0, updates.pollIntervalSeconds)), now);
  }
  if (updates.riskScoringPolicy !== undefined) {
    const current = getRuntimeSettings().riskScoringPolicy;
    const nextPolicy = sanitizeRiskPolicy({ ...current, ...updates.riskScoringPolicy });
    upsert.run('riskScoringPolicyJson', JSON.stringify(nextPolicy), now);
  }
  if (updates.customRecommendations !== undefined) {
    upsert.run(
      'customRecommendationsJson',
      JSON.stringify(updates.customRecommendations),
      now
    );
  }
  if (updates.defaultMdFolderPath !== undefined) {
    upsert.run('defaultMdFolderPath', updates.defaultMdFolderPath.trim(), now);
  }

  return getPublicSettings();
}

function mapRepoRow(row: Record<string, unknown>): RepositoryRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    provider: row.provider as GitProvider,
    url: String(row.url),
    owner: String(row.owner),
    repoName: String(row.repo_name),
    visibility: row.visibility as RepositoryRecord['visibility'],
    defaultBranch: String(row.default_branch),
    selectedBranch: row.selected_branch ? String(row.selected_branch) : null,
    authMethod: row.auth_method as RepositoryRecord['authMethod'],
    encryptedToken: row.encrypted_token ? String(row.encrypted_token) : null,
    tokenScopeSummary: row.token_scope_summary ? String(row.token_scope_summary) : null,
    autoReviewEnabled: Boolean(row.auto_review_enabled),
    slackEnabled: Boolean(row.slack_enabled),
    slackChannelOverride: row.slack_channel_override ? String(row.slack_channel_override) : null,
    webhookSecret: String(row.webhook_secret),
    lastCheckedCommitSha: row.last_checked_commit_sha ? String(row.last_checked_commit_sha) : null,
    lastReviewStatus: row.last_review_status as RepositoryRecord['lastReviewStatus'],
    lastReviewAt: row.last_review_at ? String(row.last_review_at) : null,
    localHasGit: Boolean(row.local_has_git),
    localSnapshotJson: String(row.local_snapshot_json || 'null'),
    ownerUserId: row.owner_user_id ? String(row.owner_user_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

const VISIBLE_REPO_CLAUSE = `(r.owner_user_id = ? OR (r.provider != 'local' AND EXISTS (
  SELECT 1 FROM repository_shares rs
  WHERE rs.repository_id = r.id AND rs.shared_with_user_id = ?
)))`;

export function toPublicRepoDto(
  repo: RepositoryRecord,
  viewerUserId?: string
): RepositoryPublicDto {
  const db = getDb();
  const stats = db
    .prepare(
      `SELECT
        COUNT(*) as total_reviews,
        COALESCE(SUM(CASE WHEN status = 'completed' THEN critical_count ELSE 0 END), 0) as crit_sum,
        COALESCE(SUM(CASE WHEN status = 'completed' THEN high_count ELSE 0 END), 0) as high_sum,
        COALESCE(SUM(CASE WHEN issue_lifecycle_json != 'null' THEN 1 ELSE 0 END), 0) as lifecycle_count
      FROM code_reviews WHERE repository_id = ?`
    )
    .get(repo.id) as {
    total_reviews: number;
    crit_sum: number;
    high_sum: number;
    lifecycle_count: number;
  };

  const topicStats = db
    .prepare(
      `SELECT
        COUNT(*) as open_total,
        COALESCE(SUM(CASE WHEN severity = 'critical' THEN 1 ELSE 0 END), 0) as open_crit,
        COALESCE(SUM(CASE WHEN severity = 'high' THEN 1 ELSE 0 END), 0) as open_high
      FROM repo_issue_topics WHERE repository_id = ? AND status = 'open'`
    )
    .get(repo.id) as { open_total: number; open_crit: number; open_high: number };

  const ownerUser = repo.ownerUserId ? getUserById(repo.ownerUserId) : null;
  const isOwner = viewerUserId ? repo.ownerUserId === viewerUserId : true;
  const canShare = repo.provider !== 'local' && isOwner;
  const sharedWith = canShare ? listRepositoryShares(repo.id) : [];

  const useTopicCounts = Number(stats.lifecycle_count || 0) > 0;
  const { encryptedToken, webhookSecret: _ws, localSnapshotJson: _ls, ...rest } = repo;
  return {
    ...rest,
    hasToken: Boolean(encryptedToken),
    activeBranch: repo.selectedBranch || repo.defaultBranch,
    webhookUrl:
      repo.provider === 'local'
        ? ''
        : `${envConfig.apiBaseUrl}/api/webhooks/${repo.provider}/${repo.id}`,
    totalReviews: Number(stats.total_reviews || 0),
    openCriticalCount: useTopicCounts
      ? Number(topicStats.open_crit || 0)
      : Number(stats.crit_sum || 0),
    openHighCount: useTopicCounts
      ? Number(topicStats.open_high || 0)
      : Number(stats.high_sum || 0),
    activeOpenIssuesCount: Number(topicStats.open_total || 0),
    isOwner,
    ownerUserCode: ownerUser?.userCode || null,
    ownerDisplayName: ownerUser?.displayName || null,
    canShare,
    sharedWith,
  };
}

export function listRepositories(viewerUserId?: string): RepositoryPublicDto[] {
  const db = getDb();
  const rows = viewerUserId
    ? (db
        .prepare(
          `SELECT r.* FROM repositories r
           WHERE ${VISIBLE_REPO_CLAUSE}
           ORDER BY r.created_at DESC`
        )
        .all(viewerUserId, viewerUserId) as Array<Record<string, unknown>>)
    : (db
        .prepare('SELECT * FROM repositories ORDER BY created_at DESC')
        .all() as Array<Record<string, unknown>>);
  return rows.map((r) => toPublicRepoDto(mapRepoRow(r), viewerUserId));
}

export function listAutoReviewRepositories(): RepositoryRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM repositories WHERE auto_review_enabled = 1')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapRepoRow);
}

export function getRepositoryById(id: string): RepositoryRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM repositories WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapRepoRow(row) : null;
}

export function createRepository(input: {
  name: string;
  provider: GitProvider;
  url: string;
  owner: string;
  repoName: string;
  visibility: 'public' | 'private';
  defaultBranch: string;
  selectedBranch: string | null;
  authMethod: 'none' | 'pat' | 'oauth';
  plainToken?: string | null;
  tokenScopeSummary?: string | null;
  autoReviewEnabled: boolean;
  slackEnabled: boolean;
  slackChannelOverride?: string | null;
  localHasGit?: boolean;
  ownerUserId?: string | null;
}): RepositoryRecord {
  const db = getDb();
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const webhookSecret = crypto.randomBytes(20).toString('hex');
  const encryptedToken = input.plainToken ? encryptSecret(input.plainToken) : null;

  db.prepare(
    `INSERT INTO repositories (
      id, name, provider, url, owner, repo_name, visibility, default_branch, selected_branch,
      auth_method, encrypted_token, token_scope_summary, auto_review_enabled, slack_enabled,
      slack_channel_override, webhook_secret, last_review_status, local_has_git, owner_user_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'never', ?, ?, ?, ?)`
  ).run(
    id,
    input.name,
    input.provider,
    input.url,
    input.owner,
    input.repoName,
    input.visibility,
    input.defaultBranch,
    input.selectedBranch,
    input.authMethod,
    encryptedToken,
    input.tokenScopeSummary || null,
    input.autoReviewEnabled ? 1 : 0,
    input.slackEnabled ? 1 : 0,
    input.slackChannelOverride || null,
    webhookSecret,
    input.localHasGit ? 1 : 0,
    input.ownerUserId || null,
    now,
    now
  );

  return getRepositoryById(id)!;
}

export function updateRepository(
  id: string,
  updates: Partial<{
    name: string;
    url: string;
    owner: string;
    repoName: string;
    visibility: 'public' | 'private';
    defaultBranch: string;
    selectedBranch: string | null;
    authMethod: 'none' | 'pat' | 'oauth';
    plainToken: string | null;
    tokenScopeSummary: string | null;
    autoReviewEnabled: boolean;
    slackEnabled: boolean;
    slackChannelOverride: string | null;
    lastCheckedCommitSha: string | null;
    lastReviewStatus: 'never' | 'completed' | 'failed' | 'running';
    lastReviewAt: string | null;
    localHasGit: boolean;
    localSnapshotJson: string;
  }>
): RepositoryRecord | null {
  const existing = getRepositoryById(id);
  if (!existing) return null;

  const db = getDb();
  const now = new Date().toISOString();

  const nextEncryptedToken =
    updates.plainToken !== undefined
      ? updates.plainToken
        ? encryptSecret(updates.plainToken)
        : null
      : existing.encryptedToken;

  db.prepare(
    `UPDATE repositories SET
      name = ?,
      url = ?,
      owner = ?,
      repo_name = ?,
      visibility = ?,
      default_branch = ?,
      selected_branch = ?,
      auth_method = ?,
      encrypted_token = ?,
      token_scope_summary = ?,
      auto_review_enabled = ?,
      slack_enabled = ?,
      slack_channel_override = ?,
      last_checked_commit_sha = ?,
      last_review_status = ?,
      last_review_at = ?,
      local_has_git = ?,
      local_snapshot_json = ?,
      updated_at = ?
    WHERE id = ?`
  ).run(
    updates.name ?? existing.name,
    updates.url ?? existing.url,
    updates.owner ?? existing.owner,
    updates.repoName ?? existing.repoName,
    updates.visibility ?? existing.visibility,
    updates.defaultBranch ?? existing.defaultBranch,
    updates.selectedBranch !== undefined ? updates.selectedBranch : existing.selectedBranch,
    updates.authMethod ?? existing.authMethod,
    nextEncryptedToken,
    updates.tokenScopeSummary !== undefined
      ? updates.tokenScopeSummary
      : existing.tokenScopeSummary,
    updates.autoReviewEnabled !== undefined
      ? updates.autoReviewEnabled
        ? 1
        : 0
      : existing.autoReviewEnabled
      ? 1
      : 0,
    updates.slackEnabled !== undefined
      ? updates.slackEnabled
        ? 1
        : 0
      : existing.slackEnabled
      ? 1
      : 0,
    updates.slackChannelOverride !== undefined
      ? updates.slackChannelOverride
      : existing.slackChannelOverride,
    updates.lastCheckedCommitSha !== undefined
      ? updates.lastCheckedCommitSha
      : existing.lastCheckedCommitSha,
    updates.lastReviewStatus ?? existing.lastReviewStatus,
    updates.lastReviewAt !== undefined ? updates.lastReviewAt : existing.lastReviewAt,
    updates.localHasGit !== undefined
      ? updates.localHasGit
        ? 1
        : 0
      : existing.localHasGit
      ? 1
      : 0,
    updates.localSnapshotJson !== undefined
      ? updates.localSnapshotJson
      : existing.localSnapshotJson,
    now,
    id
  );

  return getRepositoryById(id);
}

export function deleteRepository(id: string): boolean {
  const db = getDb();
  const result = db.prepare('DELETE FROM repositories WHERE id = ?').run(id);
  return Number(result.changes) > 0;
}

export function createCodeReview(input: {
  repositoryId: string;
  reviewType?: ReviewType;
  branch: string;
  baseBranch?: string | null;
  targetBranch?: string | null;
  commitsCount?: number;
  commitSha: string;
  parentCommitSha: string | null;
  commitMessage: string;
  commitAuthor: string;
  commitAuthorEmail: string | null;
  committedAt: string;
  compareUrl: string | null;
  status: ReviewStatus;
  triggerType: TriggerType;
  analyzerEngine: AiProviderType;
}): CodeReviewRecord {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO code_reviews (
      id, repository_id, review_type, branch, base_branch, target_branch, commits_count,
      commit_sha, parent_commit_sha, commit_message,
      commit_author, commit_author_email, committed_at, compare_url, status,
      trigger_type, analyzer_engine, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.repositoryId,
    input.reviewType || 'commit',
    input.branch,
    input.baseBranch || null,
    input.targetBranch || null,
    input.commitsCount ?? 1,
    input.commitSha,
    input.parentCommitSha,
    input.commitMessage,
    input.commitAuthor,
    input.commitAuthorEmail,
    input.committedAt,
    input.compareUrl,
    input.status,
    input.triggerType,
    input.analyzerEngine,
    now
  );

  return getCodeReviewRecordById(id)!;
}

export function completeCodeReview(
  reviewId: string,
  data: {
    status: 'completed' | 'failed';
    analyzerEngine: AiProviderType;
    riskScore: number;
    productionVerdict: ProductionVerdict;
    summary: string;
    filesChangedCount: number;
    additions: number;
    deletions: number;
    criticalCount: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
    diffFiles: DiffFile[];
    commits?: BranchCommitSummary[];
    majorChanges?: MajorProductionChange[];
    riskBreakdown?: RiskScoreBreakdown | null;
    appliedStandards?: AppliedCodingStandard[];
    issueLifecycle?: IssueLifecycleSummary | null;
    errorMessage?: string | null;
    durationMs: number;
  }
): void {
  const db = getDb();
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE code_reviews SET
      status = ?,
      analyzer_engine = ?,
      risk_score = ?,
      production_verdict = ?,
      summary = ?,
      files_changed_count = ?,
      additions = ?,
      deletions = ?,
      critical_count = ?,
      high_count = ?,
      medium_count = ?,
      low_count = ?,
      diff_files_json = ?,
      commits_json = ?,
      major_changes_json = ?,
      risk_breakdown_json = ?,
      applied_standards_json = ?,
      issue_lifecycle_json = ?,
      error_message = ?,
      duration_ms = ?,
      completed_at = ?
    WHERE id = ?`
  ).run(
    data.status,
    data.analyzerEngine,
    data.riskScore,
    data.productionVerdict,
    data.summary,
    data.filesChangedCount,
    data.additions,
    data.deletions,
    data.criticalCount,
    data.highCount,
    data.mediumCount,
    data.lowCount,
    JSON.stringify(data.diffFiles),
    JSON.stringify(data.commits || []),
    JSON.stringify(data.majorChanges || []),
    JSON.stringify(data.riskBreakdown || null),
    JSON.stringify(data.appliedStandards || []),
    JSON.stringify(data.issueLifecycle ?? null),
    data.errorMessage || null,
    data.durationMs,
    now,
    reviewId
  );
}

export function updateReviewScoreAndVerdict(
  reviewId: string,
  data: {
    riskScore: number;
    productionVerdict: ProductionVerdict;
    riskBreakdown: RiskScoreBreakdown;
    majorChanges?: MajorProductionChange[];
  }
): void {
  const db = getDb();
  if (data.majorChanges !== undefined) {
    db.prepare(
      `UPDATE code_reviews SET
        risk_score = ?,
        production_verdict = ?,
        risk_breakdown_json = ?,
        major_changes_json = ?
      WHERE id = ?`
    ).run(
      data.riskScore,
      data.productionVerdict,
      JSON.stringify(data.riskBreakdown),
      JSON.stringify(data.majorChanges),
      reviewId
    );
    return;
  }
  db.prepare(
    `UPDATE code_reviews SET
      risk_score = ?,
      production_verdict = ?,
      risk_breakdown_json = ?
    WHERE id = ?`
  ).run(
    data.riskScore,
    data.productionVerdict,
    JSON.stringify(data.riskBreakdown),
    reviewId
  );
}

export function insertFindings(
  reviewId: string,
  repositoryId: string,
  findings: Array<{
    severity: SeverityLevel;
    category: FindingCategory;
    title: string;
    description: string;
    productionImpact: string;
    recommendation: string;
    filePath: string;
    lineNumber: number | null;
    codeSnippet: string | null;
    ruleId: string;
    source: 'static_engine' | 'ai_llm';
  }>
): FindingRecord[] {
  const db = getDb();
  const now = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO findings (
      id, review_id, repository_id, severity, category, title, description,
      production_impact, recommendation, file_path, line_number, code_snippet,
      rule_id, source, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const inserted: FindingRecord[] = [];
  for (const f of findings) {
    const id = crypto.randomUUID();
    stmt.run(
      id,
      reviewId,
      repositoryId,
      f.severity,
      f.category,
      f.title,
      f.description,
      f.productionImpact,
      f.recommendation,
      f.filePath,
      f.lineNumber,
      f.codeSnippet,
      f.ruleId,
      f.source,
      now
    );
    inserted.push({
      id,
      reviewId,
      repositoryId,
      ...f,
      createdAt: now,
    });
  }
  return inserted;
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapReviewRow(row: Record<string, unknown>): CodeReviewRecord {
  return {
    id: String(row.id),
    repositoryId: String(row.repository_id),
    reviewType: (row.review_type === 'branch_diff' ? 'branch_diff' : 'commit') as ReviewType,
    branch: String(row.branch),
    baseBranch: row.base_branch ? String(row.base_branch) : null,
    targetBranch: row.target_branch ? String(row.target_branch) : null,
    commitsCount: Number(row.commits_count || 1),
    commitSha: String(row.commit_sha),
    parentCommitSha: row.parent_commit_sha ? String(row.parent_commit_sha) : null,
    commitMessage: String(row.commit_message),
    commitAuthor: String(row.commit_author),
    commitAuthorEmail: row.commit_author_email ? String(row.commit_author_email) : null,
    committedAt: String(row.committed_at),
    compareUrl: row.compare_url ? String(row.compare_url) : null,
    status: row.status as ReviewStatus,
    triggerType: row.trigger_type as TriggerType,
    analyzerEngine: row.analyzer_engine as AiProviderType,
    riskScore: Number(row.risk_score || 0),
    productionVerdict: row.production_verdict as ProductionVerdict,
    summary: String(row.summary || ''),
    filesChangedCount: Number(row.files_changed_count || 0),
    additions: Number(row.additions || 0),
    deletions: Number(row.deletions || 0),
    criticalCount: Number(row.critical_count || 0),
    highCount: Number(row.high_count || 0),
    mediumCount: Number(row.medium_count || 0),
    lowCount: Number(row.low_count || 0),
    diffFilesJson: String(row.diff_files_json || '[]'),
    commitsJson: String(row.commits_json || '[]'),
    majorChangesJson: String(row.major_changes_json || '[]'),
    riskBreakdownJson: String(row.risk_breakdown_json || 'null'),
    appliedStandardsJson: String(row.applied_standards_json || '[]'),
    issueLifecycleJson: String(row.issue_lifecycle_json || 'null'),
    errorMessage: row.error_message ? String(row.error_message) : null,
    durationMs: row.duration_ms !== null ? Number(row.duration_ms) : null,
    createdAt: String(row.created_at),
    completedAt: row.completed_at ? String(row.completed_at) : null,
  };
}

function mapFindingRow(row: Record<string, unknown>): FindingRecord {
  return {
    id: String(row.id),
    reviewId: String(row.review_id),
    repositoryId: String(row.repository_id),
    severity: row.severity as SeverityLevel,
    category: row.category as FindingCategory,
    title: String(row.title),
    description: String(row.description),
    productionImpact: String(row.production_impact),
    recommendation: String(row.recommendation),
    filePath: String(row.file_path),
    lineNumber: row.line_number !== null ? Number(row.line_number) : null,
    codeSnippet: row.code_snippet ? String(row.code_snippet) : null,
    ruleId: String(row.rule_id),
    source: row.source as 'static_engine' | 'ai_llm',
    createdAt: String(row.created_at),
  };
}

export function getCodeReviewRecordById(id: string): CodeReviewRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM code_reviews WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapReviewRow(row) : null;
}

export function listCodeReviews(filters?: {
  repositoryId?: string;
  reviewType?: ReviewType | 'all';
  status?: string;
  severity?: string;
  from?: string;
  to?: string;
  limit?: number;
  viewerUserId?: string;
}): CodeReviewListDto[] {
  const db = getDb();
  const conditions: string[] = ['1=1'];
  const params: Array<string | number> = [];

  if (filters?.viewerUserId) {
    conditions.push(VISIBLE_REPO_CLAUSE);
    params.push(filters.viewerUserId, filters.viewerUserId);
  }
  if (filters?.repositoryId) {
    conditions.push('cr.repository_id = ?');
    params.push(filters.repositoryId);
  }
  if (filters?.reviewType && filters.reviewType !== 'all') {
    conditions.push('cr.review_type = ?');
    params.push(filters.reviewType);
  }
  if (filters?.status && filters.status !== 'all') {
    conditions.push('cr.status = ?');
    params.push(filters.status);
  }
  if (filters?.severity === 'critical') {
    conditions.push('cr.critical_count > 0');
  } else if (filters?.severity === 'high') {
    conditions.push('cr.high_count > 0');
  }
  if (filters?.from) {
    conditions.push('cr.created_at >= ?');
    params.push(filters.from);
  }
  if (filters?.to) {
    conditions.push('cr.created_at <= ?');
    params.push(filters.to);
  }

  const limit = filters?.limit ?? 100;
  params.push(limit);

  const sql = `
    SELECT
      cr.*,
      r.name AS repo_name,
      r.provider AS repo_provider,
      (
        SELECT sn.status FROM slack_notifications sn
        WHERE sn.review_id = cr.id
        ORDER BY sn.sent_at DESC LIMIT 1
      ) AS slack_status
    FROM code_reviews cr
    JOIN repositories r ON r.id = cr.repository_id
    WHERE ${conditions.join(' AND ')}
    ORDER BY cr.created_at DESC
    LIMIT ?
  `;

  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return rows.map((row) => {
    const base = mapReviewRow(row);
    const {
      diffFilesJson: _df,
      commitsJson: _cj,
      majorChangesJson,
      riskBreakdownJson: _rb,
      appliedStandardsJson,
      issueLifecycleJson,
      ...rest
    } = base;
    const majorChanges = safeJsonParse<MajorProductionChange[]>(majorChangesJson, []);
    const appliedStandards = safeJsonParse<AppliedCodingStandard[]>(appliedStandardsJson, []);
    const issueLifecycle = safeJsonParse<IssueLifecycleSummary | null>(
      issueLifecycleJson,
      null
    );
    return {
      ...rest,
      repositoryName: String(row.repo_name),
      provider: row.repo_provider as GitProvider,
      slackStatus: row.slack_status ? (row.slack_status as SlackDeliveryStatus) : null,
      majorChangesCount: majorChanges.length,
      appliedStandardsCount: appliedStandards.length,
      issueLifecycle,
    };
  });
}

export function getCodeReviewDetail(reviewId: string): CodeReviewDetailDto | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT cr.*, r.name AS repo_name, r.provider AS repo_provider
       FROM code_reviews cr
       JOIN repositories r ON r.id = cr.repository_id
       WHERE cr.id = ?`
    )
    .get(reviewId) as Record<string, unknown> | undefined;

  if (!row) return null;

  const base = mapReviewRow(row);
  const diffFiles = safeJsonParse<DiffFile[]>(base.diffFilesJson, []);
  const commits = safeJsonParse<BranchCommitSummary[]>(base.commitsJson, []);
  const majorChanges = safeJsonParse<MajorProductionChange[]>(base.majorChangesJson, []);
  const riskBreakdown = safeJsonParse<RiskScoreBreakdown | null>(base.riskBreakdownJson, null);
  const appliedStandards = safeJsonParse<AppliedCodingStandard[]>(
    base.appliedStandardsJson,
    []
  );
  const issueLifecycle = safeJsonParse<IssueLifecycleSummary | null>(
    base.issueLifecycleJson,
    null
  );

  const findingRows = db
    .prepare(
      `SELECT * FROM findings WHERE review_id = ?
       ORDER BY CASE severity
         WHEN 'critical' THEN 1
         WHEN 'high' THEN 2
         WHEN 'medium' THEN 3
         ELSE 4
       END, created_at ASC`
    )
    .all(reviewId) as Array<Record<string, unknown>>;

  const slackRows = db
    .prepare('SELECT * FROM slack_notifications WHERE review_id = ? ORDER BY sent_at DESC')
    .all(reviewId) as Array<Record<string, unknown>>;

  const slackLogs: SlackNotificationLogRecord[] = slackRows.map((s) => ({
    id: String(s.id),
    reviewId: s.review_id ? String(s.review_id) : null,
    repositoryId: s.repository_id ? String(s.repository_id) : null,
    channel: String(s.channel),
    deliveryMethod: s.delivery_method as 'webhook' | 'bot_api',
    status: s.status as SlackDeliveryStatus,
    httpStatus: s.http_status !== null ? Number(s.http_status) : null,
    responseBody: s.response_body ? String(s.response_body) : null,
    payloadJson: String(s.payload_json),
    errorMessage: s.error_message ? String(s.error_message) : null,
    sentAt: String(s.sent_at),
  }));

  const {
    diffFilesJson: _df,
    commitsJson: _cj,
    majorChangesJson: _mj,
    riskBreakdownJson: _rb,
    appliedStandardsJson: _as,
    issueLifecycleJson: _il,
    ...rest
  } = base;
  return {
    ...rest,
    repositoryName: String(row.repo_name),
    provider: row.repo_provider as GitProvider,
    slackStatus: slackLogs[0]?.status || null,
    majorChangesCount: majorChanges.length,
    appliedStandardsCount: appliedStandards.length,
    diffFiles,
    commits,
    majorChanges,
    riskBreakdown,
    appliedStandards,
    issueLifecycle,
    findings: findingRows.map(mapFindingRow),
    slackLogs,
  };
}

export function createSlackLog(input: {
  reviewId: string | null;
  repositoryId: string | null;
  channel: string;
  deliveryMethod: 'webhook' | 'bot_api';
  status: SlackDeliveryStatus;
  httpStatus: number | null;
  responseBody: string | null;
  payloadJson: string;
  errorMessage: string | null;
}): SlackNotificationLogRecord {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO slack_notifications (
      id, review_id, repository_id, channel, delivery_method, status,
      http_status, response_body, payload_json, error_message, sent_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.reviewId,
    input.repositoryId,
    input.channel,
    input.deliveryMethod,
    input.status,
    input.httpStatus,
    input.responseBody,
    input.payloadJson,
    input.errorMessage,
    now
  );

  return {
    id,
    ...input,
    sentAt: now,
  };
}

export function listSlackLogs(limit = 100, viewerUserId?: string): SlackNotificationLogRecord[] {
  const db = getDb();
  const rows = viewerUserId
    ? (db
        .prepare(
          `SELECT sn.*, r.name AS repo_name, cr.commit_sha AS commit_sha
           FROM slack_notifications sn
           JOIN repositories r ON r.id = sn.repository_id
           LEFT JOIN code_reviews cr ON cr.id = sn.review_id
           WHERE ${VISIBLE_REPO_CLAUSE}
           ORDER BY sn.sent_at DESC
           LIMIT ?`
        )
        .all(viewerUserId, viewerUserId, limit) as Array<Record<string, unknown>>)
    : (db
        .prepare(
          `SELECT sn.*, r.name AS repo_name, cr.commit_sha AS commit_sha
           FROM slack_notifications sn
           LEFT JOIN repositories r ON r.id = sn.repository_id
           LEFT JOIN code_reviews cr ON cr.id = sn.review_id
           ORDER BY sn.sent_at DESC
           LIMIT ?`
        )
        .all(limit) as Array<Record<string, unknown>>);

  return rows.map((s) => ({
    id: String(s.id),
    reviewId: s.review_id ? String(s.review_id) : null,
    repositoryId: s.repository_id ? String(s.repository_id) : null,
    repositoryName: s.repo_name ? String(s.repo_name) : null,
    commitSha: s.commit_sha ? String(s.commit_sha) : null,
    channel: String(s.channel),
    deliveryMethod: s.delivery_method as 'webhook' | 'bot_api',
    status: s.status as SlackDeliveryStatus,
    httpStatus: s.http_status !== null ? Number(s.http_status) : null,
    responseBody: s.response_body ? String(s.response_body) : null,
    payloadJson: String(s.payload_json),
    errorMessage: s.error_message ? String(s.error_message) : null,
    sentAt: String(s.sent_at),
  }));
}

export function getSlackLogById(id: string): SlackNotificationLogRecord | null {
  const db = getDb();
  const s = db
    .prepare('SELECT * FROM slack_notifications WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  if (!s) return null;
  return {
    id: String(s.id),
    reviewId: s.review_id ? String(s.review_id) : null,
    repositoryId: s.repository_id ? String(s.repository_id) : null,
    channel: String(s.channel),
    deliveryMethod: s.delivery_method as 'webhook' | 'bot_api',
    status: s.status as SlackDeliveryStatus,
    httpStatus: s.http_status !== null ? Number(s.http_status) : null,
    responseBody: s.response_body ? String(s.response_body) : null,
    payloadJson: String(s.payload_json),
    errorMessage: s.error_message ? String(s.error_message) : null,
    sentAt: String(s.sent_at),
  };
}

export function saveOAuthState(
  state: string,
  provider: GitProvider,
  payload: Record<string, unknown>
): void {
  const db = getDb();
  db.prepare(
    'INSERT INTO oauth_states (state, provider, payload_json, created_at) VALUES (?, ?, ?, ?)'
  ).run(state, provider, JSON.stringify(payload), new Date().toISOString());
}

export function consumeOAuthState(
  state: string
): { provider: GitProvider; payload: Record<string, unknown> } | null {
  const db = getDb();
  const row = db
    .prepare('SELECT provider, payload_json FROM oauth_states WHERE state = ?')
    .get(state) as { provider: string; payload_json: string } | undefined;
  if (!row) return null;
  db.prepare('DELETE FROM oauth_states WHERE state = ?').run(state);
  return {
    provider: row.provider as GitProvider,
    payload: JSON.parse(row.payload_json) as Record<string, unknown>,
  };
}

export interface DashboardAnalytics {
  kpis: {
    totalRepositories: number;
    totalReviews: number;
    criticalIssues: number;
    highIssues: number;
    mediumIssues: number;
    lowIssues: number;
    repositoriesRequiringAttention: number;
    successfulJobs: number;
    failedJobs: number;
    slackDelivered: number;
    slackFailed: number;
    slackSkipped: number;
  };
  latestCommitAnalysis: CodeReviewListDto | null;
  recentFindings: Array<FindingRecord & { repositoryName: string; commitSha: string }>;
  attentionRepositories: Array<{
    id: string;
    name: string;
    provider: GitProvider;
    criticalCount: number;
    highCount: number;
    lastVerdict: ProductionVerdict | null;
    lastReviewAt: string | null;
  }>;
  charts: {
    issuesOverTime: Array<{
      date: string;
      critical: number;
      high: number;
      medium: number;
      low: number;
      total: number;
    }>;
    repositoryIssueDistribution: Array<{
      repository: string;
      critical: number;
      high: number;
      medium: number;
      low: number;
      total: number;
    }>;
    severityDistribution: Array<{
      severity: string;
      count: number;
    }>;
    reviewActivityOverTime: Array<{
      date: string;
      completed: number;
      failed: number;
      total: number;
    }>;
    mostAffectedRepositories: Array<{
      repository: string;
      issues: number;
      reviews: number;
      avgRiskScore: number;
    }>;
    commonProblemCategories: Array<{
      category: string;
      count: number;
    }>;
  };
}

export function getDashboardAnalytics(
  fromIso: string,
  toIso: string,
  viewerUserId?: string
): DashboardAnalytics {
  const db = getDb();
  const repoScopeSql = viewerUserId ? VISIBLE_REPO_CLAUSE : '1=1';
  const scopeParams = viewerUserId ? [viewerUserId, viewerUserId] : [];

  const repoCountRow = db
    .prepare(`SELECT COUNT(*) as cnt FROM repositories r WHERE ${repoScopeSql}`)
    .get(...scopeParams) as { cnt: number };

  const reviewStats = db
    .prepare(
      `SELECT
        COUNT(*) as total_reviews,
        COALESCE(SUM(CASE WHEN cr.status = 'completed' THEN 1 ELSE 0 END), 0) as successful_jobs,
        COALESCE(SUM(CASE WHEN cr.status = 'failed' THEN 1 ELSE 0 END), 0) as failed_jobs,
        COALESCE(SUM(cr.critical_count), 0) as critical_issues,
        COALESCE(SUM(cr.high_count), 0) as high_issues,
        COALESCE(SUM(cr.medium_count), 0) as medium_issues,
        COALESCE(SUM(cr.low_count), 0) as low_issues
      FROM code_reviews cr
      JOIN repositories r ON r.id = cr.repository_id
      WHERE cr.created_at >= ? AND cr.created_at <= ? AND ${repoScopeSql}`
    )
    .get(fromIso, toIso, ...scopeParams) as Record<string, number>;

  const slackStats = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN sn.status = 'delivered' THEN 1 ELSE 0 END), 0) as delivered,
        COALESCE(SUM(CASE WHEN sn.status = 'failed' THEN 1 ELSE 0 END), 0) as failed,
        COALESCE(SUM(CASE WHEN sn.status = 'skipped' THEN 1 ELSE 0 END), 0) as skipped
      FROM slack_notifications sn
      JOIN repositories r ON r.id = sn.repository_id
      WHERE sn.sent_at >= ? AND sn.sent_at <= ? AND ${repoScopeSql}`
    )
    .get(fromIso, toIso, ...scopeParams) as Record<string, number>;

  const attentionRepos = db
    .prepare(
      `SELECT
        r.id,
        r.name,
        r.provider,
        COALESCE(SUM(cr.critical_count), 0) AS critical_count,
        COALESCE(SUM(cr.high_count), 0) AS high_count,
        (
          SELECT production_verdict FROM code_reviews cr2
          WHERE cr2.repository_id = r.id AND cr2.status = 'completed'
          ORDER BY cr2.created_at DESC LIMIT 1
        ) AS last_verdict,
        r.last_review_at
      FROM repositories r
      LEFT JOIN code_reviews cr
        ON cr.repository_id = r.id
        AND cr.created_at >= ? AND cr.created_at <= ?
      WHERE ${repoScopeSql}
      GROUP BY r.id
      HAVING critical_count > 0 OR high_count > 0 OR r.last_review_status = 'failed'
      ORDER BY critical_count DESC, high_count DESC`
    )
    .all(fromIso, toIso, ...scopeParams) as Array<Record<string, unknown>>;

  const latestReviews = listCodeReviews({
    from: fromIso,
    to: toIso,
    limit: 1,
    viewerUserId,
  });
  const latestCommitAnalysis =
    latestReviews[0] || listCodeReviews({ limit: 1, viewerUserId })[0] || null;

  const recentFindingRows = db
    .prepare(
      `SELECT f.*, r.name AS repo_name, cr.commit_sha AS commit_sha
       FROM findings f
       JOIN repositories r ON r.id = f.repository_id
       JOIN code_reviews cr ON cr.id = f.review_id
       WHERE f.created_at >= ? AND f.created_at <= ? AND ${repoScopeSql}
       ORDER BY CASE f.severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END, f.created_at DESC
       LIMIT 12`
    )
    .all(fromIso, toIso, ...scopeParams) as Array<Record<string, unknown>>;

  const issuesTimeRows = db
    .prepare(
      `SELECT
        substr(cr.created_at, 1, 10) AS day,
        COALESCE(SUM(cr.critical_count), 0) AS critical,
        COALESCE(SUM(cr.high_count), 0) AS high,
        COALESCE(SUM(cr.medium_count), 0) AS medium,
        COALESCE(SUM(cr.low_count), 0) AS low
      FROM code_reviews cr
      JOIN repositories r ON r.id = cr.repository_id
      WHERE cr.created_at >= ? AND cr.created_at <= ? AND cr.status = 'completed' AND ${repoScopeSql}
      GROUP BY substr(cr.created_at, 1, 10)
      ORDER BY day ASC`
    )
    .all(fromIso, toIso, ...scopeParams) as Array<Record<string, unknown>>;

  const repoDistRows = db
    .prepare(
      `SELECT
        r.name AS repo_name,
        COALESCE(SUM(cr.critical_count), 0) AS critical,
        COALESCE(SUM(cr.high_count), 0) AS high,
        COALESCE(SUM(cr.medium_count), 0) AS medium,
        COALESCE(SUM(cr.low_count), 0) AS low,
        COUNT(cr.id) AS review_count,
        COALESCE(AVG(cr.risk_score), 0) AS avg_risk
      FROM repositories r
      LEFT JOIN code_reviews cr
        ON cr.repository_id = r.id
        AND cr.created_at >= ? AND cr.created_at <= ?
        AND cr.status = 'completed'
      WHERE ${repoScopeSql}
      GROUP BY r.id
      ORDER BY (critical * 4 + high * 3 + medium * 2 + low) DESC`
    )
    .all(fromIso, toIso, ...scopeParams) as Array<Record<string, unknown>>;

  const activityRows = db
    .prepare(
      `SELECT
        substr(cr.created_at, 1, 10) AS day,
        COALESCE(SUM(CASE WHEN cr.status = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
        COALESCE(SUM(CASE WHEN cr.status = 'failed' THEN 1 ELSE 0 END), 0) AS failed,
        COUNT(*) AS total
      FROM code_reviews cr
      JOIN repositories r ON r.id = cr.repository_id
      WHERE cr.created_at >= ? AND cr.created_at <= ? AND ${repoScopeSql}
      GROUP BY substr(cr.created_at, 1, 10)
      ORDER BY day ASC`
    )
    .all(fromIso, toIso, ...scopeParams) as Array<Record<string, unknown>>;

  const categoryRows = db
    .prepare(
      `SELECT f.category, COUNT(*) AS cnt
       FROM findings f
       JOIN repositories r ON r.id = f.repository_id
       WHERE f.created_at >= ? AND f.created_at <= ? AND ${repoScopeSql}
       GROUP BY f.category
       ORDER BY cnt DESC`
    )
    .all(fromIso, toIso, ...scopeParams) as Array<{ category: string; cnt: number }>;

  const critical = Number(reviewStats.critical_issues || 0);
  const high = Number(reviewStats.high_issues || 0);
  const medium = Number(reviewStats.medium_issues || 0);
  const low = Number(reviewStats.low_issues || 0);

  return {
    kpis: {
      totalRepositories: Number(repoCountRow.cnt || 0),
      totalReviews: Number(reviewStats.total_reviews || 0),
      criticalIssues: critical,
      highIssues: high,
      mediumIssues: medium,
      lowIssues: low,
      repositoriesRequiringAttention: attentionRepos.length,
      successfulJobs: Number(reviewStats.successful_jobs || 0),
      failedJobs: Number(reviewStats.failed_jobs || 0),
      slackDelivered: Number(slackStats.delivered || 0),
      slackFailed: Number(slackStats.failed || 0),
      slackSkipped: Number(slackStats.skipped || 0),
    },
    latestCommitAnalysis,
    recentFindings: recentFindingRows.map((row) => ({
      ...mapFindingRow(row),
      repositoryName: String(row.repo_name),
      commitSha: String(row.commit_sha),
    })),
    attentionRepositories: attentionRepos.map((a) => ({
      id: String(a.id),
      name: String(a.name),
      provider: a.provider as GitProvider,
      criticalCount: Number(a.critical_count || 0),
      highCount: Number(a.high_count || 0),
      lastVerdict: a.last_verdict ? (a.last_verdict as ProductionVerdict) : null,
      lastReviewAt: a.last_review_at ? String(a.last_review_at) : null,
    })),
    charts: {
      issuesOverTime: issuesTimeRows.map((r) => {
        const c = Number(r.critical || 0);
        const h = Number(r.high || 0);
        const m = Number(r.medium || 0);
        const l = Number(r.low || 0);
        return {
          date: String(r.day),
          critical: c,
          high: h,
          medium: m,
          low: l,
          total: c + h + m + l,
        };
      }),
      repositoryIssueDistribution: repoDistRows.map((r) => {
        const c = Number(r.critical || 0);
        const h = Number(r.high || 0);
        const m = Number(r.medium || 0);
        const l = Number(r.low || 0);
        return {
          repository: String(r.repo_name),
          critical: c,
          high: h,
          medium: m,
          low: l,
          total: c + h + m + l,
        };
      }),
      severityDistribution: [
        { severity: 'Critical', count: critical },
        { severity: 'High', count: high },
        { severity: 'Medium', count: medium },
        { severity: 'Low', count: low },
      ],
      reviewActivityOverTime: activityRows.map((r) => ({
        date: String(r.day),
        completed: Number(r.completed || 0),
        failed: Number(r.failed || 0),
        total: Number(r.total || 0),
      })),
      mostAffectedRepositories: repoDistRows
        .map((r) => ({
          repository: String(r.repo_name),
          issues:
            Number(r.critical || 0) +
            Number(r.high || 0) +
            Number(r.medium || 0) +
            Number(r.low || 0),
          reviews: Number(r.review_count || 0),
          avgRiskScore: Math.round(Number(r.avg_risk || 0)),
        }))
        .sort((a, b) => b.issues - a.issues)
        .slice(0, 8),
      commonProblemCategories: categoryRows.map((c) => ({
        category: c.category,
        count: Number(c.cnt || 0),
      })),
    },
  };
}

function mapCodingStandardRow(row: Record<string, unknown>): CodingStandardRecord {
  return {
    id: String(row.id),
    title: String(row.title),
    fileName: String(row.file_name),
    language: String(row.language),
    description: String(row.description || ''),
    content: String(row.content || ''),
    isDefault: Boolean(row.is_default),
    extractedRulesCount: Number(row.extracted_rules_count || 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listCodingStandards(language?: string): CodingStandardRecord[] {
  const db = getDb();
  const rows = language && language !== 'all'
    ? (db
        .prepare(
          'SELECT * FROM coding_standards WHERE LOWER(language) = LOWER(?) ORDER BY is_default DESC, updated_at DESC'
        )
        .all(language) as Array<Record<string, unknown>>)
    : (db
        .prepare('SELECT * FROM coding_standards ORDER BY is_default DESC, language ASC, updated_at DESC')
        .all() as Array<Record<string, unknown>>);

  return rows.map(mapCodingStandardRow);
}

export function listDefaultCodingStandards(): CodingStandardRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM coding_standards WHERE is_default = 1 ORDER BY language ASC, updated_at DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapCodingStandardRow);
}

export function getCodingStandardById(id: string): CodingStandardRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM coding_standards WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapCodingStandardRow(row) : null;
}

export function createCodingStandard(input: {
  title: string;
  fileName: string;
  language: string;
  description?: string;
  content: string;
  isDefault?: boolean;
  extractedRulesCount?: number;
}): CodingStandardRecord {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO coding_standards (
      id, title, file_name, language, description, content, is_default,
      extracted_rules_count, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.title.trim(),
    input.fileName.trim(),
    input.language.trim(),
    (input.description || '').trim(),
    input.content,
    input.isDefault ? 1 : 0,
    input.extractedRulesCount ?? 0,
    now,
    now
  );

  return getCodingStandardById(id)!;
}

export function updateCodingStandard(
  id: string,
  updates: Partial<{
    title: string;
    fileName: string;
    language: string;
    description: string;
    content: string;
    isDefault: boolean;
    extractedRulesCount: number;
  }>
): CodingStandardRecord | null {
  const existing = getCodingStandardById(id);
  if (!existing) return null;

  const db = getDb();
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE coding_standards SET
      title = ?,
      file_name = ?,
      language = ?,
      description = ?,
      content = ?,
      is_default = ?,
      extracted_rules_count = ?,
      updated_at = ?
    WHERE id = ?`
  ).run(
    updates.title !== undefined ? updates.title.trim() : existing.title,
    updates.fileName !== undefined ? updates.fileName.trim() : existing.fileName,
    updates.language !== undefined ? updates.language.trim() : existing.language,
    updates.description !== undefined ? updates.description.trim() : existing.description,
    updates.content !== undefined ? updates.content : existing.content,
    updates.isDefault !== undefined ? (updates.isDefault ? 1 : 0) : existing.isDefault ? 1 : 0,
    updates.extractedRulesCount !== undefined
      ? updates.extractedRulesCount
      : existing.extractedRulesCount,
    now,
    id
  );

  return getCodingStandardById(id);
}

export function deleteCodingStandard(id: string): boolean {
  const db = getDb();
  const res = db.prepare('DELETE FROM coding_standards WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

function mapIssueTopicRow(row: Record<string, unknown>): RepoIssueTopicRecord {
  return {
    id: String(row.id),
    repositoryId: String(row.repository_id),
    scopeKey: String(row.scope_key),
    topicKey: String(row.topic_key),
    ruleId: String(row.rule_id),
    title: String(row.title),
    severity: row.severity as SeverityLevel,
    category: row.category as FindingCategory,
    filePath: String(row.file_path),
    lineNumber: row.line_number !== null ? Number(row.line_number) : null,
    recommendation: String(row.recommendation || ''),
    firstCommitSha: String(row.first_commit_sha),
    lastCommitSha: String(row.last_commit_sha),
    resolvedCommitSha: row.resolved_commit_sha ? String(row.resolved_commit_sha) : null,
    status: (row.status === 'resolved' ? 'resolved' : 'open') as IssueTopicStatus,
    occurrencesCount: Number(row.occurrences_count || 1),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
  };
}

export function listRepoIssueTopics(
  repositoryId: string,
  options?: { scopeKey?: string; status?: IssueTopicStatus }
): RepoIssueTopicRecord[] {
  const db = getDb();
  const clauses = ['repository_id = ?'];
  const params: Array<string> = [repositoryId];

  if (options?.scopeKey) {
    clauses.push('scope_key = ?');
    params.push(options.scopeKey);
  }
  if (options?.status) {
    clauses.push('status = ?');
    params.push(options.status);
  }

  const rows = db
    .prepare(
      `SELECT * FROM repo_issue_topics WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC`
    )
    .all(...params) as Array<Record<string, unknown>>;

  return rows.map(mapIssueTopicRow);
}

export function findLatestCompletedReviewForScope(
  repositoryId: string,
  reviewType: ReviewType,
  branch: string,
  baseBranch?: string | null,
  targetBranch?: string | null
): CodeReviewRecord | null {
  const db = getDb();
  let row: Record<string, unknown> | undefined;

  if (reviewType === 'branch_diff' && baseBranch && targetBranch) {
    row = db
      .prepare(
        `SELECT * FROM code_reviews
         WHERE repository_id = ? AND review_type = 'branch_diff'
           AND base_branch = ? AND target_branch = ? AND status = 'completed'
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(repositoryId, baseBranch, targetBranch) as Record<string, unknown> | undefined;
  } else {
    row = db
      .prepare(
        `SELECT * FROM code_reviews
         WHERE repository_id = ? AND review_type = 'commit'
           AND branch = ? AND status = 'completed'
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(repositoryId, branch) as Record<string, unknown> | undefined;
  }

  return row ? mapReviewRow(row) : null;
}

export function upsertOpenRepoIssueTopic(input: {
  repositoryId: string;
  scopeKey: string;
  topicKey: string;
  ruleId: string;
  title: string;
  severity: SeverityLevel;
  category: FindingCategory;
  filePath: string;
  lineNumber: number | null;
  recommendation: string;
  commitSha: string;
}): { record: RepoIssueTopicRecord; isNewlyCreated: boolean } {
  const db = getDb();
  const now = new Date().toISOString();
  const existing = db
    .prepare(
      `SELECT * FROM repo_issue_topics
       WHERE repository_id = ? AND scope_key = ? AND topic_key = ?`
    )
    .get(input.repositoryId, input.scopeKey, input.topicKey) as
    | Record<string, unknown>
    | undefined;

  if (existing) {
    const wasResolved = existing.status === 'resolved';
    const nextOccurrences = wasResolved ? 1 : Number(existing.occurrences_count || 1) + 1;
    db.prepare(
      `UPDATE repo_issue_topics SET
        rule_id = ?,
        title = ?,
        severity = ?,
        category = ?,
        file_path = ?,
        line_number = ?,
        recommendation = ?,
        first_commit_sha = ?,
        last_commit_sha = ?,
        resolved_commit_sha = NULL,
        status = 'open',
        occurrences_count = ?,
        updated_at = ?,
        resolved_at = NULL
      WHERE id = ?`
    ).run(
      input.ruleId,
      input.title,
      input.severity,
      input.category,
      input.filePath,
      input.lineNumber,
      input.recommendation,
      wasResolved ? input.commitSha : String(existing.first_commit_sha),
      input.commitSha,
      nextOccurrences,
      now,
      String(existing.id)
    );

    const updated = db
      .prepare('SELECT * FROM repo_issue_topics WHERE id = ?')
      .get(String(existing.id)) as Record<string, unknown>;
    return { record: mapIssueTopicRow(updated), isNewlyCreated: wasResolved };
  }

  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO repo_issue_topics (
      id, repository_id, scope_key, topic_key, rule_id, title, severity, category,
      file_path, line_number, recommendation, first_commit_sha, last_commit_sha,
      resolved_commit_sha, status, occurrences_count, created_at, updated_at, resolved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'open', 1, ?, ?, NULL)`
  ).run(
    id,
    input.repositoryId,
    input.scopeKey,
    input.topicKey,
    input.ruleId,
    input.title,
    input.severity,
    input.category,
    input.filePath,
    input.lineNumber,
    input.recommendation,
    input.commitSha,
    input.commitSha,
    now,
    now
  );

  const inserted = db
    .prepare('SELECT * FROM repo_issue_topics WHERE id = ?')
    .get(id) as Record<string, unknown>;
  return { record: mapIssueTopicRow(inserted), isNewlyCreated: true };
}

export function resolveRepoIssueTopicsByIds(
  topicIds: string[],
  resolvedCommitSha: string
): RepoIssueTopicRecord[] {
  if (topicIds.length === 0) return [];
  const db = getDb();
  const now = new Date().toISOString();
  const updateStmt = db.prepare(
    `UPDATE repo_issue_topics SET
      status = 'resolved',
      resolved_commit_sha = ?,
      resolved_at = ?,
      updated_at = ?
    WHERE id = ? AND status = 'open'`
  );
  const selectStmt = db.prepare('SELECT * FROM repo_issue_topics WHERE id = ?');

  const resolved: RepoIssueTopicRecord[] = [];
  for (const id of topicIds) {
    updateStmt.run(resolvedCommitSha, now, now, id);
    const row = selectStmt.get(id) as Record<string, unknown> | undefined;
    if (row) resolved.push(mapIssueTopicRow(row));
  }
  return resolved;
}

function mapUserRow(row: Record<string, unknown>): UserRecord {
  return {
    id: String(row.id),
    userCode: String(row.user_code),
    username: String(row.username),
    displayName: String(row.display_name),
    passwordHash: String(row.password_hash),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function toPublicUserDto(user: UserRecord): PublicUserDto {
  return {
    id: user.id,
    userCode: user.userCode,
    username: user.username,
    displayName: user.displayName,
    createdAt: user.createdAt,
  };
}

export function countUsers(): number {
  const db = getDb();
  const row = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  return Number(row.cnt || 0);
}

export function getUserById(id: string): UserRecord | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapUserRow(row) : null;
}

export function getUserByUserCode(userCode: string): UserRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM users WHERE UPPER(user_code) = UPPER(?)')
    .get(userCode.trim()) as Record<string, unknown> | undefined;
  return row ? mapUserRow(row) : null;
}

export function getUserByUsername(username: string): UserRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?)')
    .get(username.trim()) as Record<string, unknown> | undefined;
  return row ? mapUserRow(row) : null;
}

export function getUserByUsernameOrCode(identifier: string): UserRecord | null {
  const normalized = identifier.trim();
  if (!normalized) return null;
  return getUserByUsername(normalized) || getUserByUserCode(normalized);
}

export function createUserProfile(input: {
  userCode: string;
  username: string;
  displayName: string;
  passwordHash: string;
}): UserRecord {
  const db = getDb();
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const isFirstUser = countUsers() === 0;

  db.prepare(
    `INSERT INTO users (id, user_code, username, display_name, password_hash, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.userCode.trim().toUpperCase(),
    input.username.trim().toLowerCase(),
    input.displayName.trim(),
    input.passwordHash,
    now,
    now
  );

  // Claim pre-existing legacy repositories only for the very first created profile
  if (isFirstUser) {
    db.prepare('UPDATE repositories SET owner_user_id = ? WHERE owner_user_id IS NULL').run(id);
  }

  return getUserById(id)!;
}

export function createUserSession(input: {
  userId: string;
  tokenHash: string;
  expiresAt: string;
}): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO user_sessions (id, user_id, token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), input.userId, input.tokenHash, input.expiresAt, now);
}

export function getSessionUserByTokenHash(tokenHash: string): PublicUserDto | null {
  const db = getDb();
  const now = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT u.*
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`
    )
    .get(tokenHash, now) as Record<string, unknown> | undefined;
  return row ? toPublicUserDto(mapUserRow(row)) : null;
}

export function deleteSessionByTokenHash(tokenHash: string): void {
  const db = getDb();
  db.prepare('DELETE FROM user_sessions WHERE token_hash = ?').run(tokenHash);
}

export function canUserAccessRepository(userId: string, repositoryId: string): boolean {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT 1 AS allowed
       FROM repositories r
       WHERE r.id = ? AND ${VISIBLE_REPO_CLAUSE}
       LIMIT 1`
    )
    .get(repositoryId, userId, userId) as { allowed?: number } | undefined;
  return Boolean(row?.allowed);
}

export function listRepositoryShares(repositoryId: string): RepositoryShareDto[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT
        rs.*,
        u.user_code AS target_user_code,
        u.username AS target_username,
        u.display_name AS target_display_name
       FROM repository_shares rs
       JOIN users u ON u.id = rs.shared_with_user_id
       WHERE rs.repository_id = ?
       ORDER BY rs.created_at DESC`
    )
    .all(repositoryId) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    id: String(row.id),
    repositoryId: String(row.repository_id),
    sharedWithUserId: String(row.shared_with_user_id),
    sharedWithUserCode: String(row.target_user_code),
    sharedWithUsername: String(row.target_username),
    sharedWithDisplayName: String(row.target_display_name),
    sharedByUserId: String(row.shared_by_user_id),
    createdAt: String(row.created_at),
  }));
}

export function shareRepositoryByUserCode(input: {
  repositoryId: string;
  ownerUserId: string;
  targetUserCode: string;
}): RepositoryShareDto {
  const db = getDb();
  const repo = getRepositoryById(input.repositoryId);
  if (!repo) {
    throw new Error('Repository not found.');
  }
  if (repo.ownerUserId !== input.ownerUserId) {
    throw new Error('Only the repository owner can share this repository.');
  }
  if (repo.provider === 'local') {
    throw new Error('Local files and local repositories are strictly private and cannot be shared.');
  }

  const normalizedCode = input.targetUserCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(normalizedCode)) {
    throw new Error('Share User ID must be an exact 10-character alphanumeric ID.');
  }

  const targetUser = getUserByUserCode(normalizedCode);
  if (!targetUser) {
    throw new Error(`No user profile found for 10-character ID "${normalizedCode}".`);
  }
  if (targetUser.id === input.ownerUserId) {
    throw new Error('You already own this repository and cannot share it with yourself.');
  }

  const existing = db
    .prepare(
      `SELECT id FROM repository_shares
       WHERE repository_id = ? AND shared_with_user_id = ?`
    )
    .get(repo.id, targetUser.id) as { id: string } | undefined;

  if (existing) {
    throw new Error(
      `Repository is already shared with ${targetUser.displayName} (${targetUser.userCode}).`
    );
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO repository_shares (id, repository_id, shared_with_user_id, shared_by_user_id, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(id, repo.id, targetUser.id, input.ownerUserId, now);

  return {
    id,
    repositoryId: repo.id,
    sharedWithUserId: targetUser.id,
    sharedWithUserCode: targetUser.userCode,
    sharedWithUsername: targetUser.username,
    sharedWithDisplayName: targetUser.displayName,
    sharedByUserId: input.ownerUserId,
    createdAt: now,
  };
}

export function revokeRepositoryShare(input: {
  repositoryId: string;
  ownerUserId: string;
  targetUserId: string;
}): boolean {
  const db = getDb();
  const repo = getRepositoryById(input.repositoryId);
  if (!repo) {
    throw new Error('Repository not found.');
  }
  if (repo.ownerUserId !== input.ownerUserId) {
    throw new Error('Only the repository owner can revoke sharing access.');
  }
  const result = db
    .prepare(
      `DELETE FROM repository_shares
       WHERE repository_id = ? AND shared_with_user_id = ?`
    )
    .run(repo.id, input.targetUserId);
  return Number(result.changes || 0) > 0;
}
