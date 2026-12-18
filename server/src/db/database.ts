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
  CodeSuggestionRecord,
  CodingStandardRecord,
  CodingStandardShareDto,
  DiffFile,
  FindingCategory,
  FindingRecord,
  GitCredentialLinkedRepoDto,
  GitCredentialProvider,
  GitCredentialPublicDto,
  GitCredentialRecord,
  GitProvider,
  IssueLifecycleSummary,
  IssueTopicStatus,
  MajorProductionChange,
  MdRecommendationItem,
  PendingPrivateRepoInviteDto,
  ProductionVerdict,
  PublicSettingsDto,
  PublicUserDto,
  RepoFindingHistoryItem,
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
  ShareAccessStatus,
  SharePermissionMethod,
  SlackDeliveryStatus,
  SlackNotificationLogRecord,
  StandardKind,
  SuggestionStatus,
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
      repository_context_markdown TEXT NOT NULL DEFAULT '',
      repository_context_updated_at TEXT,
      repository_context_source_sha TEXT,
      owner_user_id TEXT,
      git_credential_id TEXT,
      git_username TEXT,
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
      access_status TEXT NOT NULL DEFAULT 'active',
      permission_method TEXT NOT NULL DEFAULT 'public',
      verified_at TEXT,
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

    CREATE TABLE IF NOT EXISTS user_settings (
      user_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, key),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_git_credentials (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      provider TEXT NOT NULL CHECK(provider IN ('github', 'gitlab')),
      label TEXT NOT NULL,
      git_username TEXT NOT NULL DEFAULT '',
      host_url TEXT NOT NULL,
      auth_type TEXT NOT NULL CHECK(auth_type IN ('pat', 'oauth')) DEFAULT 'pat',
      encrypted_token TEXT NOT NULL DEFAULT '',
      token_fingerprint TEXT NOT NULL DEFAULT '',
      scope_summary TEXT NOT NULL DEFAULT '',
      is_default INTEGER NOT NULL DEFAULT 0,
      last_verified_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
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
      standard_kind TEXT NOT NULL DEFAULT 'manual',
      owner_user_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS code_suggestions (
      id TEXT PRIMARY KEY,
      review_id TEXT NOT NULL,
      repository_id TEXT NOT NULL,
      finding_id TEXT,
      rule_id TEXT NOT NULL,
      severity TEXT NOT NULL CHECK(severity IN ('critical', 'high', 'medium', 'low')),
      title TEXT NOT NULL,
      file_path TEXT NOT NULL,
      line_number INTEGER,
      original_code TEXT NOT NULL,
      suggested_code TEXT NOT NULL,
      explanation TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending', 'approved', 'rejected', 'committed')) DEFAULT 'pending',
      reviewed_by_user_id TEXT,
      committed_sha TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (review_id) REFERENCES code_reviews(id) ON DELETE CASCADE,
      FOREIGN KEY (repository_id) REFERENCES repositories(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS coding_standard_shares (
      id TEXT PRIMARY KEY,
      standard_id TEXT NOT NULL,
      shared_with_user_id TEXT NOT NULL,
      shared_by_user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(standard_id, shared_with_user_id),
      FOREIGN KEY (standard_id) REFERENCES coding_standards(id) ON DELETE CASCADE,
      FOREIGN KEY (shared_with_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (shared_by_user_id) REFERENCES users(id) ON DELETE CASCADE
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
    CREATE INDEX IF NOT EXISTS idx_standard_shares_user ON coding_standard_shares(shared_with_user_id);
    CREATE INDEX IF NOT EXISTS idx_user_settings_user ON user_settings(user_id);
    CREATE INDEX IF NOT EXISTS idx_user_git_creds_user ON user_git_credentials(user_id, provider);
    CREATE INDEX IF NOT EXISTS idx_suggestions_review ON code_suggestions(review_id, created_at ASC);
  `);

  ensureRepositoriesSchema(db);
  ensureRepositorySharesSchema(db);
  ensureCodingStandardsSchema(db);
  ensureCodeReviewColumns(db);
  seedDefaultSettings(db);
  ensureUserSettingsSchema(db);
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
          repository_context_markdown TEXT NOT NULL DEFAULT '',
          repository_context_updated_at TEXT,
          repository_context_source_sha TEXT,
          owner_user_id TEXT,
          git_credential_id TEXT,
          git_username TEXT,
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
  if (!existing.has('repository_context_markdown')) {
    db.exec("ALTER TABLE repositories ADD COLUMN repository_context_markdown TEXT NOT NULL DEFAULT '';" );
  }
  if (!existing.has('repository_context_updated_at')) {
    db.exec('ALTER TABLE repositories ADD COLUMN repository_context_updated_at TEXT;');
  }
  if (!existing.has('repository_context_source_sha')) {
    db.exec('ALTER TABLE repositories ADD COLUMN repository_context_source_sha TEXT;');
  }
  if (!existing.has('owner_user_id')) {
    db.exec('ALTER TABLE repositories ADD COLUMN owner_user_id TEXT;');
  }
  if (!existing.has('git_credential_id')) {
    db.exec('ALTER TABLE repositories ADD COLUMN git_credential_id TEXT;');
  }
  if (!existing.has('git_username')) {
    db.exec('ALTER TABLE repositories ADD COLUMN git_username TEXT;');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_repos_owner ON repositories(owner_user_id);');
}

function ensureRepositorySharesSchema(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(repository_shares)').all() as Array<{
    name: string;
  }>;
  const existing = new Set(columns.map((c) => c.name));
  if (!existing.has('access_status')) {
    db.exec("ALTER TABLE repository_shares ADD COLUMN access_status TEXT NOT NULL DEFAULT 'active';");
  }
  if (!existing.has('permission_method')) {
    db.exec("ALTER TABLE repository_shares ADD COLUMN permission_method TEXT NOT NULL DEFAULT 'public';");
  }
  if (!existing.has('verified_at')) {
    db.exec('ALTER TABLE repository_shares ADD COLUMN verified_at TEXT;');
  }
}

function ensureCodingStandardsSchema(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(coding_standards)').all() as Array<{
    name: string;
  }>;
  const existing = new Set(columns.map((c) => c.name));
  if (!existing.has('owner_user_id')) {
    db.exec('ALTER TABLE coding_standards ADD COLUMN owner_user_id TEXT;');
  }
  if (!existing.has('standard_kind')) {
    db.exec("ALTER TABLE coding_standards ADD COLUMN standard_kind TEXT NOT NULL DEFAULT 'manual';");
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_standards_owner ON coding_standards(owner_user_id);');

  // If users already exist and legacy coding standards have no owner, assign them to the earliest user
  const nullRow = db
    .prepare('SELECT 1 AS has_null FROM coding_standards WHERE owner_user_id IS NULL LIMIT 1')
    .get() as { has_null?: number } | undefined;
  if (nullRow?.has_null) {
    const firstUser = db
      .prepare('SELECT id FROM users ORDER BY created_at ASC LIMIT 1')
      .get() as { id?: string } | undefined;
    if (firstUser?.id) {
      db.prepare('UPDATE coding_standards SET owner_user_id = ? WHERE owner_user_id IS NULL').run(
        firstUser.id
      );
    }
  }
}

function ensureUserSettingsSchema(db: DatabaseSync): void {
  const hasUserSettings = db
    .prepare('SELECT 1 AS has_rows FROM user_settings LIMIT 1')
    .get() as { has_rows?: number } | undefined;
  if (hasUserSettings?.has_rows) return;

  const firstUser = db
    .prepare('SELECT id FROM users ORDER BY created_at ASC LIMIT 1')
    .get() as { id?: string } | undefined;
  if (!firstUser?.id) return;

  const appRows = db.prepare('SELECT key, value, updated_at FROM app_settings').all() as Array<{
    key: string;
    value: string;
    updated_at: string;
  }>;
  const insert = db.prepare(
    'INSERT OR IGNORE INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)'
  );
  for (const row of appRows) {
    insert.run(firstUser.id, row.key, row.value, row.updated_at);
  }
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
  blockCriticalCount: 1,
  blockHighCount: 4,
  blockMediumCount: 0,
  blockLowCount: 0,
  reviewCriticalCount: 1,
  reviewHighCount: 1,
  reviewMediumCount: 3,
  reviewLowCount: 0,
  blockOnCriticalAreaChanges: false,
  reviewOnMajorChanges: true,
  maxDeletedFilesBeforeBlock: 0,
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
    blockCriticalCount: clamp(
      raw.blockCriticalCount,
      0,
      50,
      DEFAULT_RISK_SCORING_POLICY.blockCriticalCount ?? 1
    ),
    blockHighCount: clamp(
      raw.blockHighCount,
      0,
      100,
      DEFAULT_RISK_SCORING_POLICY.blockHighCount ?? 4
    ),
    blockMediumCount: clamp(
      raw.blockMediumCount,
      0,
      200,
      DEFAULT_RISK_SCORING_POLICY.blockMediumCount ?? 0
    ),
    blockLowCount: clamp(
      raw.blockLowCount,
      0,
      500,
      DEFAULT_RISK_SCORING_POLICY.blockLowCount ?? 0
    ),
    reviewCriticalCount: clamp(
      raw.reviewCriticalCount,
      0,
      50,
      DEFAULT_RISK_SCORING_POLICY.reviewCriticalCount ?? 1
    ),
    reviewHighCount: clamp(
      raw.reviewHighCount,
      0,
      100,
      DEFAULT_RISK_SCORING_POLICY.reviewHighCount ?? 1
    ),
    reviewMediumCount: clamp(
      raw.reviewMediumCount,
      0,
      200,
      DEFAULT_RISK_SCORING_POLICY.reviewMediumCount ?? 3
    ),
    reviewLowCount: clamp(
      raw.reviewLowCount,
      0,
      500,
      DEFAULT_RISK_SCORING_POLICY.reviewLowCount ?? 0
    ),
    blockOnCriticalAreaChanges:
      typeof raw.blockOnCriticalAreaChanges === 'boolean'
        ? raw.blockOnCriticalAreaChanges
        : DEFAULT_RISK_SCORING_POLICY.blockOnCriticalAreaChanges,
    reviewOnMajorChanges:
      typeof raw.reviewOnMajorChanges === 'boolean'
        ? raw.reviewOnMajorChanges
        : DEFAULT_RISK_SCORING_POLICY.reviewOnMajorChanges,
    maxDeletedFilesBeforeBlock: clamp(
      raw.maxDeletedFilesBeforeBlock,
      0,
      500,
      DEFAULT_RISK_SCORING_POLICY.maxDeletedFilesBeforeBlock ?? 0
    ),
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
    aiProvider: 'openai',
    aiApiKeyEncrypted: '',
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

function buildDefaultSettingsMap(): Map<string, string> {
  return new Map<string, string>([
    ['aiProvider', 'openai'],
    ['aiApiKeyEncrypted', ''],
    ['aiModel', envConfig.aiModel],
    ['aiBaseUrl', envConfig.aiBaseUrl],
    ['slackWebhookUrlEncrypted', envConfig.slackWebhookUrl ? encryptSecret(envConfig.slackWebhookUrl) : ''],
    ['slackBotTokenEncrypted', envConfig.slackBotToken ? encryptSecret(envConfig.slackBotToken) : ''],
    ['slackChannelName', envConfig.slackChannelName],
    ['slackMinSeverity', 'low'],
    ['slackEnabledGlobal', 'true'],
    ['githubClientId', envConfig.githubClientId],
    ['githubClientSecretEncrypted', envConfig.githubClientSecret ? encryptSecret(envConfig.githubClientSecret) : ''],
    ['gitlabClientId', envConfig.gitlabClientId],
    ['gitlabClientSecretEncrypted', envConfig.gitlabClientSecret ? encryptSecret(envConfig.gitlabClientSecret) : ''],
    ['gitlabBaseUrl', envConfig.gitlabBaseUrl],
    ['pollIntervalSeconds', String(envConfig.pollIntervalSeconds)],
    ['riskScoringPolicyJson', JSON.stringify(DEFAULT_RISK_SCORING_POLICY)],
    ['customRecommendationsJson', '[]'],
    ['defaultMdFolderPath', ''],
  ]);
}

const AI_CREDENTIAL_PROVIDERS: Exclude<AiProviderType, 'builtin'>[] = [
  'openai',
  'gemini',
  'anthropic',
  'custom',
];

function parseAiCredentials(
  raw: string
): Partial<Record<AiProviderType, string>> {
  const parsed = safeJsonParse<Record<string, unknown>>(raw || '{}', {});
  const credentials: Partial<Record<AiProviderType, string>> = {};
  for (const provider of AI_CREDENTIAL_PROVIDERS) {
    const encryptedKey = parsed[provider];
    if (typeof encryptedKey === 'string' && encryptedKey) {
      credentials[provider] = encryptedKey;
    }
  }
  return credentials;
}

export function getRuntimeSettings(userId?: string | null): RuntimeSettings {
  const db = getDb();
  const map = buildDefaultSettingsMap();
  const rows = userId
    ? (db.prepare('SELECT key, value FROM user_settings WHERE user_id = ?').all(userId) as Array<{
        key: string;
        value: string;
      }>)
    : (db.prepare('SELECT key, value FROM app_settings').all() as Array<{
        key: string;
        value: string;
      }>);

  for (const row of rows) {
    map.set(row.key, row.value);
  }

  const aiProvider = (map.get('aiProvider') as AiProviderType) || 'openai';
  const aiCredentialsEncryptedJson = map.get('aiCredentialsEncryptedJson') || '';
  const aiCredentialsEncrypted = parseAiCredentials(aiCredentialsEncryptedJson);
  const legacyAiApiKeyEncrypted = map.get('aiApiKeyEncrypted') || '';
  const aiApiKeyEncrypted =
    aiCredentialsEncrypted[aiProvider] ||
    (Object.keys(aiCredentialsEncrypted).length === 0 ? legacyAiApiKeyEncrypted : '');

  return {
    aiProvider,
    aiApiKeyEncrypted,
    aiCredentialsEncryptedJson,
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

export function getPublicSettings(userId?: string | null): PublicSettingsDto {
  const s = getRuntimeSettings(userId);
  const webhookPlain = decryptSecret(s.slackWebhookUrlEncrypted);
  const botTokenPlain = decryptSecret(s.slackBotTokenEncrypted);
  const aiKeyPlain = decryptSecret(s.aiApiKeyEncrypted);
  const aiCredentials = Object.entries(parseAiCredentials(s.aiCredentialsEncryptedJson))
    .map(([provider, encryptedKey]) => ({
      provider: provider as AiProviderType,
      maskedKey: maskSecret(decryptSecret(encryptedKey)),
    }))
    .filter((credential) => Boolean(credential.maskedKey));
  if (
    aiCredentials.length === 0 &&
    aiKeyPlain &&
    s.aiProvider !== 'builtin'
  ) {
    aiCredentials.push({
      provider: s.aiProvider,
      maskedKey: maskSecret(aiKeyPlain),
    });
  }
  const ghSecretPlain = decryptSecret(s.githubClientSecretEncrypted);
  const glSecretPlain = decryptSecret(s.gitlabClientSecretEncrypted);

  return {
    aiProvider: s.aiProvider,
    aiModel: s.aiModel,
    aiBaseUrl: s.aiBaseUrl,
    hasAiApiKey: Boolean(aiKeyPlain),
    aiCredentials,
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

export function normalizeAiApiKey(raw: string): string {
  return raw
    .trim()
    .replace(/^Bearer\s+/i, '')
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

export function resolveUserAiAgentConfig(
  userId?: string | null,
  preferredProvider?: AiProviderType
): {
  provider: AiProviderType;
  apiKey: string;
  baseUrl: string;
  model: string;
} {
  const settings = getRuntimeSettings(userId);
  const credentials = parseAiCredentials(settings.aiCredentialsEncryptedJson);

  if (preferredProvider === 'builtin') {
    return {
      provider: 'builtin',
      apiKey: '',
      baseUrl: settings.aiBaseUrl,
      model: settings.aiModel,
    };
  }

  let targetProvider: AiProviderType = preferredProvider || settings.aiProvider;
  if (!preferredProvider && targetProvider === 'builtin') {
    const firstSaved = AI_CREDENTIAL_PROVIDERS.find((p) => Boolean(credentials[p]));
    if (firstSaved) {
      targetProvider = firstSaved;
    }
  }

  let encryptedKey = '';
  if (targetProvider !== 'builtin') {
    encryptedKey =
      credentials[targetProvider] ||
      (settings.aiProvider === targetProvider ? settings.aiApiKeyEncrypted : '');
  }

  const apiKey = encryptedKey ? normalizeAiApiKey(decryptSecret(encryptedKey)) : '';
  return {
    provider: targetProvider,
    apiKey,
    baseUrl: settings.aiBaseUrl,
    model: settings.aiModel,
  };
}

export function requireConfiguredUserAiAgent(
  userId?: string | null,
  preferredProvider?: AiProviderType
): {
  provider: Exclude<AiProviderType, 'builtin'>;
  apiKey: string;
  baseUrl: string;
  model: string;
} {
  if (preferredProvider === 'builtin') {
    throw new Error(
      'Local built-in analyzer is disabled. Please configure and use your own AI agent API key (OpenAI, Gemini, Anthropic, or Custom) in Settings -> AI Engine before reviewing code.'
    );
  }
  const resolved = resolveUserAiAgentConfig(userId, preferredProvider);
  if (resolved.provider === 'builtin' || !resolved.apiKey) {
    throw new Error(
      'AI agent API key required: Please add your own AI agent key in Settings -> AI Engine before reviewing code.'
    );
  }
  return {
    provider: resolved.provider,
    apiKey: resolved.apiKey,
    baseUrl: resolved.baseUrl,
    model: resolved.model,
  };
}

export function updateSettings(
  updates: {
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
  },
  userId?: string | null
): PublicSettingsDto {
  const db = getDb();
  const now = new Date().toISOString();
  const upsertGlobal = db.prepare(
    'INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  );
  const upsertUser = db.prepare(
    'INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  );
  const writeSetting = (key: string, value: string): void => {
    if (userId) {
      upsertUser.run(userId, key, value, now);
    } else {
      upsertGlobal.run(key, value, now);
    }
  };

  const currentSettings = getRuntimeSettings(userId);
  const nextAiProvider = updates.aiProvider ?? currentSettings.aiProvider;
  if (updates.aiProvider !== undefined) writeSetting('aiProvider', updates.aiProvider);
  if (updates.aiProvider !== undefined || updates.aiApiKey !== undefined) {
    const credentials = parseAiCredentials(currentSettings.aiCredentialsEncryptedJson);
    if (
      Object.keys(credentials).length === 0 &&
      currentSettings.aiApiKeyEncrypted &&
      currentSettings.aiProvider !== 'builtin'
    ) {
      credentials[currentSettings.aiProvider] = currentSettings.aiApiKeyEncrypted;
    }

    if (updates.aiApiKey !== undefined && nextAiProvider !== 'builtin') {
      const cleanedKey = normalizeAiApiKey(updates.aiApiKey);
      if (cleanedKey) {
        credentials[nextAiProvider] = encryptSecret(cleanedKey);
      } else {
        delete credentials[nextAiProvider];
      }
    }

    writeSetting('aiCredentialsEncryptedJson', JSON.stringify(credentials));
    writeSetting('aiApiKeyEncrypted', credentials[nextAiProvider] || '');
  }
  if (updates.aiModel !== undefined) writeSetting('aiModel', updates.aiModel);
  if (updates.aiBaseUrl !== undefined) writeSetting('aiBaseUrl', updates.aiBaseUrl);

  if (updates.slackWebhookUrl !== undefined) {
    writeSetting(
      'slackWebhookUrlEncrypted',
      updates.slackWebhookUrl ? encryptSecret(updates.slackWebhookUrl) : ''
    );
  }
  if (updates.slackBotToken !== undefined) {
    writeSetting(
      'slackBotTokenEncrypted',
      updates.slackBotToken ? encryptSecret(updates.slackBotToken) : ''
    );
  }
  if (updates.slackChannelName !== undefined) {
    writeSetting('slackChannelName', updates.slackChannelName);
  }
  if (updates.slackMinSeverity !== undefined) {
    writeSetting('slackMinSeverity', updates.slackMinSeverity);
  }
  if (updates.slackEnabledGlobal !== undefined) {
    writeSetting('slackEnabledGlobal', String(updates.slackEnabledGlobal));
  }
  if (updates.githubClientId !== undefined) writeSetting('githubClientId', updates.githubClientId);
  if (updates.githubClientSecret !== undefined) {
    writeSetting(
      'githubClientSecretEncrypted',
      updates.githubClientSecret ? encryptSecret(updates.githubClientSecret) : ''
    );
  }
  if (updates.gitlabClientId !== undefined) writeSetting('gitlabClientId', updates.gitlabClientId);
  if (updates.gitlabClientSecret !== undefined) {
    writeSetting(
      'gitlabClientSecretEncrypted',
      updates.gitlabClientSecret ? encryptSecret(updates.gitlabClientSecret) : ''
    );
  }
  if (updates.gitlabBaseUrl !== undefined) {
    writeSetting('gitlabBaseUrl', updates.gitlabBaseUrl.replace(/\/+$/, ''));
  }
  if (updates.pollIntervalSeconds !== undefined) {
    const nextInterval = String(Math.max(0, updates.pollIntervalSeconds));
    writeSetting('pollIntervalSeconds', nextInterval);
    upsertGlobal.run('pollIntervalSeconds', nextInterval, now);
  }
  if (updates.riskScoringPolicy !== undefined) {
    const current = getRuntimeSettings(userId).riskScoringPolicy;
    const nextPolicy = sanitizeRiskPolicy({ ...current, ...updates.riskScoringPolicy });
    writeSetting('riskScoringPolicyJson', JSON.stringify(nextPolicy));
  }
  if (updates.customRecommendations !== undefined) {
    writeSetting('customRecommendationsJson', JSON.stringify(updates.customRecommendations));
  }
  if (updates.defaultMdFolderPath !== undefined) {
    writeSetting('defaultMdFolderPath', updates.defaultMdFolderPath.trim());
  }

  return getPublicSettings(userId);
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
    repositoryContextMarkdown: String(row.repository_context_markdown || ''),
    repositoryContextUpdatedAt: row.repository_context_updated_at ? String(row.repository_context_updated_at) : null,
    repositoryContextSourceSha: row.repository_context_source_sha ? String(row.repository_context_source_sha) : null,
    ownerUserId: row.owner_user_id ? String(row.owner_user_id) : null,
    gitCredentialId: row.git_credential_id ? String(row.git_credential_id) : null,
    gitUsername: row.git_username ? String(row.git_username) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

const VISIBLE_REPO_CLAUSE = `(r.owner_user_id = ? OR (r.provider != 'local' AND EXISTS (
  SELECT 1 FROM repository_shares rs
  WHERE rs.repository_id = r.id
    AND rs.shared_with_user_id = ?
    AND rs.access_status = 'active'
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

  let shareAccessStatus: ShareAccessStatus | null = null;
  let sharePermissionMethod: SharePermissionMethod | null = null;
  if (!isOwner && viewerUserId) {
    const shareRow = db
      .prepare(
        `SELECT access_status, permission_method
         FROM repository_shares
         WHERE repository_id = ? AND shared_with_user_id = ?
         LIMIT 1`
      )
      .get(repo.id, viewerUserId) as
      | { access_status?: string; permission_method?: string }
      | undefined;
    if (shareRow) {
      shareAccessStatus =
        shareRow.access_status === 'pending_verification' ? 'pending_verification' : 'active';
      sharePermissionMethod = (shareRow.permission_method || 'public') as SharePermissionMethod;
    }
  }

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
    shareAccessStatus,
    sharePermissionMethod,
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
  gitCredentialId?: string | null;
  gitUsername?: string | null;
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
      slack_channel_override, webhook_secret, last_review_status, local_has_git, owner_user_id,
      git_credential_id, git_username, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'never', ?, ?, ?, ?, ?, ?)`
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
    input.gitCredentialId || null,
    input.gitUsername || null,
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
    repositoryContextMarkdown: string;
    repositoryContextUpdatedAt: string | null;
    repositoryContextSourceSha: string | null;
    gitCredentialId: string | null;
    gitUsername: string | null;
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
      repository_context_markdown = ?,
      repository_context_updated_at = ?,
      repository_context_source_sha = ?,
      git_credential_id = ?,
      git_username = ?,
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
    updates.repositoryContextMarkdown !== undefined
      ? updates.repositoryContextMarkdown
      : existing.repositoryContextMarkdown,
    updates.repositoryContextUpdatedAt !== undefined
      ? updates.repositoryContextUpdatedAt
      : existing.repositoryContextUpdatedAt,
    updates.repositoryContextSourceSha !== undefined
      ? updates.repositoryContextSourceSha
      : existing.repositoryContextSourceSha,
    updates.gitCredentialId !== undefined
      ? updates.gitCredentialId
      : existing.gitCredentialId || null,
    updates.gitUsername !== undefined
      ? updates.gitUsername
      : existing.gitUsername || null,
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
    summary?: string;
  }
): void {
  const db = getDb();
  if (data.majorChanges !== undefined && data.summary !== undefined) {
    db.prepare(
      `UPDATE code_reviews SET
        risk_score = ?,
        production_verdict = ?,
        risk_breakdown_json = ?,
        major_changes_json = ?,
        summary = ?
      WHERE id = ?`
    ).run(
      data.riskScore,
      data.productionVerdict,
      JSON.stringify(data.riskBreakdown),
      JSON.stringify(data.majorChanges),
      data.summary,
      reviewId
    );
    return;
  }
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

export function updateReviewIssueLifecycle(
  reviewId: string,
  issueLifecycle: IssueLifecycleSummary
): void {
  const db = getDb();
  db.prepare(
    `UPDATE code_reviews
     SET issue_lifecycle_json = ?
     WHERE id = ?`
  ).run(JSON.stringify(issueLifecycle), reviewId);
}

export function updateReviewAfterFixes(
  reviewId: string,
  data: {
    riskScore: number;
    productionVerdict: ProductionVerdict;
    criticalCount: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
    summary: string;
    issueLifecycle: IssueLifecycleSummary;
  }
): void {
  const db = getDb();
  db.prepare(
    `UPDATE code_reviews SET
      risk_score = ?,
      production_verdict = ?,
      critical_count = ?,
      high_count = ?,
      medium_count = ?,
      low_count = ?,
      summary = ?,
      issue_lifecycle_json = ?
    WHERE id = ?`
  ).run(
    data.riskScore,
    data.productionVerdict,
    data.criticalCount,
    data.highCount,
    data.mediumCount,
    data.lowCount,
    data.summary,
    JSON.stringify(data.issueLifecycle),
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

export function findCompletedReviewForCommit(
  repositoryId: string,
  reviewType: ReviewType,
  branch: string,
  commitSha: string,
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
           AND base_branch = ? AND target_branch = ? AND commit_sha = ? AND status = 'completed'
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(repositoryId, baseBranch, targetBranch, commitSha) as
      | Record<string, unknown>
      | undefined;
  } else {
    row = db
      .prepare(
        `SELECT * FROM code_reviews
         WHERE repository_id = ? AND review_type = 'commit'
           AND commit_sha = ? AND status = 'completed'
         ORDER BY CASE WHEN branch = ? THEN 0 ELSE 1 END, created_at DESC
         LIMIT 1`
      )
      .get(repositoryId, commitSha, branch) as Record<string, unknown> | undefined;
  }

  return row ? mapReviewRow(row) : null;
}

export function findLatestReviewForScope(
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
           AND base_branch = ? AND target_branch = ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(repositoryId, baseBranch, targetBranch) as
      | Record<string, unknown>
      | undefined;
  } else {
    row = db
      .prepare(
        `SELECT * FROM code_reviews
         WHERE repository_id = ? AND review_type = 'commit' AND branch = ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(repositoryId, branch) as Record<string, unknown> | undefined;
  }

  return row ? mapReviewRow(row) : null;
}

export function updateCodeReviewSnapshot(
  reviewId: string,
  snapshot: {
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
    triggerType: TriggerType;
  }
): void {
  const db = getDb();
  db.prepare(
    `UPDATE code_reviews SET
      branch = ?,
      base_branch = ?,
      target_branch = ?,
      commits_count = ?,
      commit_sha = ?,
      parent_commit_sha = ?,
      commit_message = ?,
      commit_author = ?,
      commit_author_email = ?,
      committed_at = ?,
      compare_url = ?,
      status = 'running',
      trigger_type = ?,
      error_message = NULL,
      completed_at = NULL
    WHERE id = ?`
  ).run(
    snapshot.branch,
    snapshot.baseBranch ?? null,
    snapshot.targetBranch ?? null,
    snapshot.commitsCount ?? 1,
    snapshot.commitSha,
    snapshot.parentCommitSha,
    snapshot.commitMessage,
    snapshot.commitAuthor,
    snapshot.commitAuthorEmail,
    snapshot.committedAt,
    snapshot.compareUrl,
    snapshot.triggerType,
    reviewId
  );
}

export function resetCodeReviewResults(reviewId: string): void {
  const db = getDb();
  db.prepare('DELETE FROM code_suggestions WHERE review_id = ?').run(reviewId);
  db.prepare('DELETE FROM findings WHERE review_id = ?').run(reviewId);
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
    suggestions: listCodeSuggestionsByReview(reviewId),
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

const VISIBLE_STANDARD_CLAUSE = `(cs.owner_user_id = ? OR EXISTS (
  SELECT 1 FROM coding_standard_shares css
  WHERE css.standard_id = cs.id AND css.shared_with_user_id = ?
))`;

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
    standardKind: (row.standard_kind === 'review_memory' ? 'review_memory' : 'manual') as StandardKind,
    ownerUserId: row.owner_user_id ? String(row.owner_user_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function toPublicStandardDto(
  std: CodingStandardRecord,
  viewerUserId?: string
): CodingStandardRecord {
  const ownerUser = std.ownerUserId ? getUserById(std.ownerUserId) : null;
  const isOwner = viewerUserId ? std.ownerUserId === viewerUserId : true;
  const canShare = isOwner;
  const sharedWith = canShare ? listStandardShares(std.id) : [];

  return {
    ...std,
    isOwner,
    ownerUserCode: ownerUser?.userCode || null,
    ownerDisplayName: ownerUser?.displayName || null,
    canShare,
    sharedWith,
  };
}

export function listCodingStandards(
  language?: string,
  viewerUserId?: string
): CodingStandardRecord[] {
  const db = getDb();
  const hasLang = Boolean(language && language !== 'all');
  let rows: Array<Record<string, unknown>>;

  if (viewerUserId) {
    rows = hasLang
      ? (db
          .prepare(
            `SELECT cs.* FROM coding_standards cs
             WHERE ${VISIBLE_STANDARD_CLAUSE} AND LOWER(cs.language) = LOWER(?)
             ORDER BY cs.is_default DESC, cs.updated_at DESC`
          )
          .all(viewerUserId, viewerUserId, language!) as Array<Record<string, unknown>>)
      : (db
          .prepare(
            `SELECT cs.* FROM coding_standards cs
             WHERE ${VISIBLE_STANDARD_CLAUSE}
             ORDER BY cs.is_default DESC, cs.language ASC, cs.updated_at DESC`
          )
          .all(viewerUserId, viewerUserId) as Array<Record<string, unknown>>);
  } else {
    rows = hasLang
      ? (db
          .prepare(
            'SELECT * FROM coding_standards WHERE LOWER(language) = LOWER(?) ORDER BY is_default DESC, updated_at DESC'
          )
          .all(language!) as Array<Record<string, unknown>>)
      : (db
          .prepare('SELECT * FROM coding_standards ORDER BY is_default DESC, language ASC, updated_at DESC')
          .all() as Array<Record<string, unknown>>);
  }

  return rows.map((r) => toPublicStandardDto(mapCodingStandardRow(r), viewerUserId));
}

export function listOwnedCodingStandards(ownerUserId: string): CodingStandardRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT * FROM coding_standards WHERE owner_user_id = ? ORDER BY is_default DESC, updated_at DESC'
    )
    .all(ownerUserId) as Array<Record<string, unknown>>;
  return rows.map((r) => toPublicStandardDto(mapCodingStandardRow(r), ownerUserId));
}

export function listDefaultCodingStandards(viewerUserId?: string): CodingStandardRecord[] {
  const db = getDb();
  const rows = viewerUserId
    ? (db
        .prepare(
          `SELECT cs.* FROM coding_standards cs
           WHERE cs.is_default = 1 AND ${VISIBLE_STANDARD_CLAUSE}
           ORDER BY cs.language ASC, cs.updated_at DESC`
        )
        .all(viewerUserId, viewerUserId) as Array<Record<string, unknown>>)
    : (db
        .prepare('SELECT * FROM coding_standards WHERE is_default = 1 ORDER BY language ASC, updated_at DESC')
        .all() as Array<Record<string, unknown>>);
  return rows.map((r) => toPublicStandardDto(mapCodingStandardRow(r), viewerUserId));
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
  standardKind?: StandardKind;
  ownerUserId?: string | null;
}): CodingStandardRecord {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO coding_standards (
      id, title, file_name, language, description, content, is_default,
      extracted_rules_count, standard_kind, owner_user_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.title.trim(),
    input.fileName.trim(),
    input.language.trim(),
    (input.description || '').trim(),
    input.content,
    input.isDefault ? 1 : 0,
    input.extractedRulesCount ?? 0,
    input.standardKind || 'manual',
    input.ownerUserId || null,
    now,
    now
  );

  return toPublicStandardDto(getCodingStandardById(id)!, input.ownerUserId || undefined);
}

export function getUserReviewMemoryStandard(ownerUserId: string): CodingStandardRecord | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT * FROM coding_standards
       WHERE owner_user_id = ? AND standard_kind = 'review_memory'
       LIMIT 1`
    )
    .get(ownerUserId) as Record<string, unknown> | undefined;
  return row ? toPublicStandardDto(mapCodingStandardRow(row), ownerUserId) : null;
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

  // Claim pre-existing legacy repositories, coding standards & settings only for the very first created profile
  if (isFirstUser) {
    db.prepare('UPDATE repositories SET owner_user_id = ? WHERE owner_user_id IS NULL').run(id);
    db.prepare('UPDATE coding_standards SET owner_user_id = ? WHERE owner_user_id IS NULL').run(id);
    const appRows = db.prepare('SELECT key, value, updated_at FROM app_settings').all() as Array<{
      key: string;
      value: string;
      updated_at: string;
    }>;
    const insertSetting = db.prepare(
      'INSERT OR IGNORE INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)'
    );
    for (const row of appRows) {
      insertSetting.run(id, row.key, row.value, row.updated_at);
    }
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
    accessStatus: (
      row.access_status === 'pending_verification' ? 'pending_verification' : 'active'
    ) as ShareAccessStatus,
    permissionMethod: (row.permission_method || 'public') as SharePermissionMethod,
    verifiedAt: row.verified_at ? String(row.verified_at) : null,
    createdAt: String(row.created_at),
  }));
}

export function listPendingPrivateRepositoryShares(
  userId: string
): PendingPrivateRepoInviteDto[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT
        rs.id AS share_id,
        rs.created_at AS share_created_at,
        r.id AS repository_id,
        r.name AS repository_name,
        r.provider AS provider,
        r.url AS url,
        u.display_name AS owner_display_name,
        u.user_code AS owner_user_code
       FROM repository_shares rs
       JOIN repositories r ON r.id = rs.repository_id
       LEFT JOIN users u ON u.id = r.owner_user_id
       WHERE rs.shared_with_user_id = ?
         AND rs.access_status = 'pending_verification'
         AND r.provider != 'local'
       ORDER BY rs.created_at DESC`
    )
    .all(userId) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    shareId: String(row.share_id),
    repositoryId: String(row.repository_id),
    repositoryName: String(row.repository_name),
    provider: row.provider as GitProvider,
    url: String(row.url),
    ownerDisplayName: String(row.owner_display_name || 'Owner'),
    ownerUserCode: String(row.owner_user_code || ''),
    createdAt: String(row.share_created_at),
  }));
}

export function getRepositoryShareForUser(
  repositoryId: string,
  userId: string
): RepositoryShareDto | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT
        rs.*,
        u.user_code AS target_user_code,
        u.username AS target_username,
        u.display_name AS target_display_name
       FROM repository_shares rs
       JOIN users u ON u.id = rs.shared_with_user_id
       WHERE rs.repository_id = ? AND rs.shared_with_user_id = ?
       LIMIT 1`
    )
    .get(repositoryId, userId) as Record<string, unknown> | undefined;

  if (!row) return null;
  return {
    id: String(row.id),
    repositoryId: String(row.repository_id),
    sharedWithUserId: String(row.shared_with_user_id),
    sharedWithUserCode: String(row.target_user_code),
    sharedWithUsername: String(row.target_username),
    sharedWithDisplayName: String(row.target_display_name),
    sharedByUserId: String(row.shared_by_user_id),
    accessStatus: (
      row.access_status === 'pending_verification' ? 'pending_verification' : 'active'
    ) as ShareAccessStatus,
    permissionMethod: (row.permission_method || 'public') as SharePermissionMethod,
    verifiedAt: row.verified_at ? String(row.verified_at) : null,
    createdAt: String(row.created_at),
  };
}

export function activateRepositorySharePermission(
  repositoryId: string,
  userId: string,
  permissionMethod: SharePermissionMethod = 'recipient_key_verified'
): RepositoryShareDto | null {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE repository_shares
     SET access_status = 'active', permission_method = ?, verified_at = ?
     WHERE repository_id = ? AND shared_with_user_id = ?`
  ).run(permissionMethod, now, repositoryId, userId);
  return getRepositoryShareForUser(repositoryId, userId);
}

export function listUserDecryptedTokensForProvider(
  userId: string,
  provider: GitCredentialProvider
): Array<{ id: string; token: string }> {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, encrypted_token
       FROM user_git_credentials
       WHERE user_id = ? AND provider = ? AND encrypted_token != ''
       ORDER BY is_default DESC, updated_at DESC`
    )
    .all(userId, provider) as Array<{ id: string; encrypted_token: string }>;

  return rows
    .map((r) => ({ id: r.id, token: decryptSecret(r.encrypted_token) }))
    .filter((item) => Boolean(item.token));
}

export function shareRepositoryByUserCode(input: {
  repositoryId: string;
  ownerUserId: string;
  targetUserCode: string;
  privateShareMode?: 'verify_recipient' | 'owner_granted';
  allowPrivateAccess?: boolean;
  preVerified?: boolean;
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

  let accessStatus: ShareAccessStatus = 'active';
  let permissionMethod: SharePermissionMethod = 'public';
  let verifiedAt: string | null = new Date().toISOString();

  if (repo.visibility === 'private') {
    const mode =
      input.privateShareMode || (input.allowPrivateAccess ? 'owner_granted' : undefined);
    if (!mode) {
      throw new Error(
        'Private repositories cannot be shared openly. Select recipient access verification or explicitly grant private access permission.'
      );
    }
    if (mode === 'owner_granted') {
      accessStatus = 'active';
      permissionMethod = 'owner_granted';
    } else if (input.preVerified) {
      accessStatus = 'active';
      permissionMethod = 'recipient_key_verified';
    } else {
      accessStatus = 'pending_verification';
      permissionMethod = 'pending';
      verifiedAt = null;
    }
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
    `INSERT INTO repository_shares (
      id, repository_id, shared_with_user_id, shared_by_user_id,
      access_status, permission_method, verified_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    repo.id,
    targetUser.id,
    input.ownerUserId,
    accessStatus,
    permissionMethod,
    verifiedAt,
    now
  );

  return {
    id,
    repositoryId: repo.id,
    sharedWithUserId: targetUser.id,
    sharedWithUserCode: targetUser.userCode,
    sharedWithUsername: targetUser.username,
    sharedWithDisplayName: targetUser.displayName,
    sharedByUserId: input.ownerUserId,
    accessStatus,
    permissionMethod,
    verifiedAt,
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

export function canUserAccessStandard(userId: string, standardId: string): boolean {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT 1 AS allowed
       FROM coding_standards cs
       WHERE cs.id = ? AND ${VISIBLE_STANDARD_CLAUSE}
       LIMIT 1`
    )
    .get(standardId, userId, userId) as { allowed?: number } | undefined;
  return Boolean(row?.allowed);
}

export function listStandardShares(standardId: string): CodingStandardShareDto[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT
        css.*,
        u.user_code AS target_user_code,
        u.username AS target_username,
        u.display_name AS target_display_name
       FROM coding_standard_shares css
       JOIN users u ON u.id = css.shared_with_user_id
       WHERE css.standard_id = ?
       ORDER BY css.created_at DESC`
    )
    .all(standardId) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    id: String(row.id),
    standardId: String(row.standard_id),
    sharedWithUserId: String(row.shared_with_user_id),
    sharedWithUserCode: String(row.target_user_code),
    sharedWithUsername: String(row.target_username),
    sharedWithDisplayName: String(row.target_display_name),
    sharedByUserId: String(row.shared_by_user_id),
    createdAt: String(row.created_at),
  }));
}

export function shareStandardByUserCode(input: {
  standardId: string;
  ownerUserId: string;
  targetUserCode: string;
}): CodingStandardShareDto {
  const db = getDb();
  const std = getCodingStandardById(input.standardId);
  if (!std) {
    throw new Error('Coding standard (.md file or folder) not found.');
  }
  if (std.ownerUserId !== input.ownerUserId) {
    throw new Error('Only the owner can share this .md file or folder.');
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
    throw new Error('You already own this .md file/folder and cannot share it with yourself.');
  }

  const existing = db
    .prepare(
      `SELECT id FROM coding_standard_shares
       WHERE standard_id = ? AND shared_with_user_id = ?`
    )
    .get(std.id, targetUser.id) as { id: string } | undefined;

  if (existing) {
    throw new Error(
      `Already shared with ${targetUser.displayName} (${targetUser.userCode}).`
    );
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO coding_standard_shares (id, standard_id, shared_with_user_id, shared_by_user_id, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(id, std.id, targetUser.id, input.ownerUserId, now);

  return {
    id,
    standardId: std.id,
    sharedWithUserId: targetUser.id,
    sharedWithUserCode: targetUser.userCode,
    sharedWithUsername: targetUser.username,
    sharedWithDisplayName: targetUser.displayName,
    sharedByUserId: input.ownerUserId,
    createdAt: now,
  };
}

export function revokeStandardShare(input: {
  standardId: string;
  ownerUserId: string;
  targetUserId: string;
}): boolean {
  const db = getDb();
  const std = getCodingStandardById(input.standardId);
  if (!std) {
    throw new Error('Coding standard (.md file or folder) not found.');
  }
  if (std.ownerUserId !== input.ownerUserId) {
    throw new Error('Only the owner can revoke sharing access.');
  }
  const result = db
    .prepare(
      `DELETE FROM coding_standard_shares
       WHERE standard_id = ? AND shared_with_user_id = ?`
    )
    .run(std.id, input.targetUserId);
  return Number(result.changes || 0) > 0;
}

export function listRepoFindingsHistory(
  repositoryId: string,
  limit = 300
): RepoFindingHistoryItem[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT
        f.*,
        cr.commit_sha AS commit_sha,
        cr.branch AS branch,
        cr.review_type AS review_type,
        cr.created_at AS review_created_at
       FROM findings f
       JOIN code_reviews cr ON cr.id = f.review_id
       WHERE f.repository_id = ?
       ORDER BY
         CASE f.severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END,
         f.created_at DESC
       LIMIT ?`
    )
    .all(repositoryId, limit) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    ...mapFindingRow(row),
    commitSha: String(row.commit_sha || ''),
    branch: String(row.branch || ''),
    reviewType: (row.review_type === 'branch_diff' ? 'branch_diff' : 'commit') as ReviewType,
    reviewCreatedAt: String(row.review_created_at || row.created_at),
  }));
}

function mapCodeSuggestionRow(row: Record<string, unknown>): CodeSuggestionRecord {
  return {
    id: String(row.id),
    reviewId: String(row.review_id),
    repositoryId: String(row.repository_id),
    findingId: row.finding_id ? String(row.finding_id) : null,
    ruleId: String(row.rule_id),
    severity: row.severity as SeverityLevel,
    title: String(row.title),
    filePath: String(row.file_path),
    lineNumber: row.line_number !== null ? Number(row.line_number) : null,
    originalCode: String(row.original_code || ''),
    suggestedCode: String(row.suggested_code || ''),
    explanation: String(row.explanation || ''),
    status: (row.status || 'pending') as SuggestionStatus,
    reviewedByUserId: row.reviewed_by_user_id ? String(row.reviewed_by_user_id) : null,
    committedSha: row.committed_sha ? String(row.committed_sha) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function insertCodeSuggestions(
  reviewId: string,
  repositoryId: string,
  items: Array<{
    findingId?: string | null;
    ruleId: string;
    severity: SeverityLevel;
    title: string;
    filePath: string;
    lineNumber: number | null;
    originalCode: string;
    suggestedCode: string;
    explanation: string;
  }>
): CodeSuggestionRecord[] {
  const db = getDb();
  const now = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO code_suggestions (
      id, review_id, repository_id, finding_id, rule_id, severity, title, file_path,
      line_number, original_code, suggested_code, explanation, status, reviewed_by_user_id,
      committed_sha, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, ?, ?)`
  );

  const inserted: CodeSuggestionRecord[] = [];
  for (const item of items) {
    const id = crypto.randomUUID();
    stmt.run(
      id,
      reviewId,
      repositoryId,
      item.findingId || null,
      item.ruleId,
      item.severity,
      item.title,
      item.filePath,
      item.lineNumber,
      item.originalCode,
      item.suggestedCode,
      item.explanation,
      now,
      now
    );
    const created = getCodeSuggestionById(id);
    if (created) inserted.push(created);
  }
  return inserted;
}

export function listCodeSuggestionsByReview(reviewId: string): CodeSuggestionRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM code_suggestions
       WHERE review_id = ?
       ORDER BY CASE severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END, created_at ASC`
    )
    .all(reviewId) as Array<Record<string, unknown>>;
  return rows.map(mapCodeSuggestionRow);
}

export function getCodeSuggestionById(id: string): CodeSuggestionRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM code_suggestions WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapCodeSuggestionRow(row) : null;
}

export function updateCodeSuggestion(
  id: string,
  updates: Partial<{
    status: SuggestionStatus;
    suggestedCode: string;
    reviewedByUserId: string | null;
    committedSha: string | null;
  }>
): CodeSuggestionRecord | null {
  const existing = getCodeSuggestionById(id);
  if (!existing) return null;

  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE code_suggestions SET
      status = ?,
      suggested_code = ?,
      reviewed_by_user_id = ?,
      committed_sha = ?,
      updated_at = ?
     WHERE id = ?`
  ).run(
    updates.status ?? existing.status,
    updates.suggestedCode ?? existing.suggestedCode,
    updates.reviewedByUserId !== undefined ? updates.reviewedByUserId : existing.reviewedByUserId,
    updates.committedSha !== undefined ? updates.committedSha : existing.committedSha,
    now,
    id
  );
  return getCodeSuggestionById(id);
}

export function markCodeSuggestionsCommitted(
  ids: string[],
  committedSha: string,
  reviewedByUserId?: string | null
): CodeSuggestionRecord[] {
  const updated: CodeSuggestionRecord[] = [];
  for (const id of ids) {
    const rec = updateCodeSuggestion(id, {
      status: 'committed',
      committedSha,
      reviewedByUserId: reviewedByUserId ?? undefined,
    });
    if (rec) updated.push(rec);
  }
  return updated;
}

function normalizeGitHostUrl(provider: GitCredentialProvider, rawHost?: string): string {
  const fallback = provider === 'github' ? 'https://github.com' : 'https://gitlab.com';
  const trimmed = (rawHost || '').trim().replace(/\/+$/, '');
  if (!trimmed) return fallback;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  return `https://${trimmed}`;
}

function computeTokenFingerprint(plainToken: string): string {
  const trimmed = plainToken.trim();
  if (!trimmed) return '';
  return crypto.createHash('sha256').update(trimmed).digest('hex');
}

function mapGitCredentialRow(row: Record<string, unknown>): GitCredentialRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    provider: row.provider as GitCredentialProvider,
    label: String(row.label || ''),
    gitUsername: String(row.git_username || ''),
    hostUrl: String(row.host_url || ''),
    authType: (row.auth_type === 'oauth' ? 'oauth' : 'pat') as 'pat' | 'oauth',
    encryptedToken: String(row.encrypted_token || ''),
    tokenFingerprint: String(row.token_fingerprint || ''),
    scopeSummary: String(row.scope_summary || ''),
    isDefault: Boolean(row.is_default),
    lastVerifiedAt: row.last_verified_at ? String(row.last_verified_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function toPublicGitCredentialDto(record: GitCredentialRecord): GitCredentialPublicDto {
  const db = getDb();
  const plainToken = decryptSecret(record.encryptedToken);
  const linkedRows = db
    .prepare(
      `SELECT id, name, url, visibility
       FROM repositories
       WHERE owner_user_id = ? AND provider = ? AND (
         git_credential_id = ?
         OR (? != '' AND LOWER(COALESCE(git_username, '')) = LOWER(?))
         OR (? != '' AND LOWER(owner) = LOWER(?))
       )
       ORDER BY created_at DESC`
    )
    .all(
      record.userId,
      record.provider,
      record.id,
      record.gitUsername,
      record.gitUsername,
      record.gitUsername,
      record.gitUsername
    ) as Array<Record<string, unknown>>;

  const linkedRepositories: GitCredentialLinkedRepoDto[] = linkedRows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    url: String(r.url),
    visibility: r.visibility as GitCredentialLinkedRepoDto['visibility'],
  }));

  return {
    id: record.id,
    userId: record.userId,
    provider: record.provider,
    label: record.label,
    gitUsername: record.gitUsername,
    hostUrl: record.hostUrl,
    authType: record.authType,
    maskedToken: plainToken ? maskSecret(plainToken) : '',
    hasToken: Boolean(plainToken),
    scopeSummary: record.scopeSummary,
    isDefault: record.isDefault,
    lastVerifiedAt: record.lastVerifiedAt,
    linkedRepositories,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function listUserGitCredentials(
  userId: string,
  provider?: GitCredentialProvider
): GitCredentialPublicDto[] {
  const db = getDb();
  const rows = provider
    ? (db
        .prepare(
          `SELECT * FROM user_git_credentials
           WHERE user_id = ? AND provider = ?
           ORDER BY is_default DESC, updated_at DESC`
        )
        .all(userId, provider) as Array<Record<string, unknown>>)
    : (db
        .prepare(
          `SELECT * FROM user_git_credentials
           WHERE user_id = ?
           ORDER BY is_default DESC, updated_at DESC`
        )
        .all(userId) as Array<Record<string, unknown>>);

  return rows.map((row) => toPublicGitCredentialDto(mapGitCredentialRow(row)));
}

export function getUserGitCredentialById(id: string): GitCredentialRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM user_git_credentials WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapGitCredentialRow(row) : null;
}

export function getDecryptedUserGitCredentialToken(
  id: string,
  userId: string
): { token: string; credential: GitCredentialRecord } | null {
  const record = getUserGitCredentialById(id);
  if (!record || record.userId !== userId) return null;
  return {
    token: decryptSecret(record.encryptedToken),
    credential: record,
  };
}

function clearDefaultForProvider(
  userId: string,
  provider: GitCredentialProvider,
  exceptId?: string
): void {
  const db = getDb();
  if (exceptId) {
    db.prepare(
      'UPDATE user_git_credentials SET is_default = 0 WHERE user_id = ? AND provider = ? AND id != ?'
    ).run(userId, provider, exceptId);
  } else {
    db.prepare(
      'UPDATE user_git_credentials SET is_default = 0 WHERE user_id = ? AND provider = ?'
    ).run(userId, provider);
  }
}

export function createUserGitCredential(input: {
  userId: string;
  provider: GitCredentialProvider;
  label?: string;
  gitUsername?: string;
  hostUrl?: string;
  authType?: 'pat' | 'oauth';
  plainToken?: string | null;
  scopeSummary?: string;
  isDefault?: boolean;
  lastVerifiedAt?: string | null;
}): GitCredentialPublicDto {
  const db = getDb();
  const now = new Date().toISOString();
  const plainToken = (input.plainToken || '').trim();
  const gitUsername = (input.gitUsername || '').trim().replace(/^@+/, '');
  if (!plainToken && !gitUsername) {
    throw new Error('Provide at least a GitHub/GitLab username or an access token/key.');
  }

  const hostUrl = normalizeGitHostUrl(input.provider, input.hostUrl);
  const authType = input.authType === 'oauth' ? 'oauth' : 'pat';
  const defaultLabel =
    (input.label || '').trim() ||
    (gitUsername
      ? `${input.provider === 'github' ? 'GitHub' : 'GitLab'} (@${gitUsername})`
      : `${input.provider === 'github' ? 'GitHub' : 'GitLab'} Key`);

  const hasExistingForProvider = Boolean(
    db
      .prepare('SELECT 1 AS has_one FROM user_git_credentials WHERE user_id = ? AND provider = ? LIMIT 1')
      .get(input.userId, input.provider)
  );
  const shouldBeDefault = input.isDefault !== undefined ? input.isDefault : !hasExistingForProvider;

  const id = crypto.randomUUID();
  if (shouldBeDefault) {
    clearDefaultForProvider(input.userId, input.provider);
  }

  db.prepare(
    `INSERT INTO user_git_credentials (
      id, user_id, provider, label, git_username, host_url, auth_type,
      encrypted_token, token_fingerprint, scope_summary, is_default, last_verified_at,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.userId,
    input.provider,
    defaultLabel,
    gitUsername,
    hostUrl,
    authType,
    plainToken ? encryptSecret(plainToken) : '',
    plainToken ? computeTokenFingerprint(plainToken) : '',
    (input.scopeSummary || '').trim() || (plainToken ? 'Saved Token' : 'Username Only (No Key)'),
    shouldBeDefault ? 1 : 0,
    input.lastVerifiedAt ?? null,
    now,
    now
  );

  return toPublicGitCredentialDto(getUserGitCredentialById(id)!);
}

export function updateUserGitCredential(
  id: string,
  userId: string,
  updates: Partial<{
    label: string;
    gitUsername: string;
    hostUrl: string;
    authType: 'pat' | 'oauth';
    plainToken: string;
    scopeSummary: string;
    isDefault: boolean;
    lastVerifiedAt: string | null;
  }>
): GitCredentialPublicDto | null {
  const existing = getUserGitCredentialById(id);
  if (!existing || existing.userId !== userId) return null;

  const db = getDb();
  const now = new Date().toISOString();
  const nextPlain =
    updates.plainToken !== undefined ? updates.plainToken.trim() : undefined;
  const nextEncrypted =
    nextPlain !== undefined
      ? nextPlain
        ? encryptSecret(nextPlain)
        : ''
      : existing.encryptedToken;
  const nextFingerprint =
    nextPlain !== undefined
      ? nextPlain
        ? computeTokenFingerprint(nextPlain)
        : ''
      : existing.tokenFingerprint;
  const nextUsername =
    updates.gitUsername !== undefined
      ? updates.gitUsername.trim().replace(/^@+/, '')
      : existing.gitUsername;
  const nextHost =
    updates.hostUrl !== undefined
      ? normalizeGitHostUrl(existing.provider, updates.hostUrl)
      : existing.hostUrl;
  const nextLabel =
    updates.label !== undefined ? updates.label.trim() || existing.label : existing.label;

  if (updates.isDefault) {
    clearDefaultForProvider(userId, existing.provider, id);
  }

  db.prepare(
    `UPDATE user_git_credentials SET
      label = ?,
      git_username = ?,
      host_url = ?,
      auth_type = ?,
      encrypted_token = ?,
      token_fingerprint = ?,
      scope_summary = ?,
      is_default = ?,
      last_verified_at = ?,
      updated_at = ?
     WHERE id = ? AND user_id = ?`
  ).run(
    nextLabel,
    nextUsername,
    nextHost,
    updates.authType ?? existing.authType,
    nextEncrypted,
    nextFingerprint,
    updates.scopeSummary !== undefined ? updates.scopeSummary : existing.scopeSummary,
    updates.isDefault !== undefined ? (updates.isDefault ? 1 : 0) : existing.isDefault ? 1 : 0,
    updates.lastVerifiedAt !== undefined ? updates.lastVerifiedAt : existing.lastVerifiedAt,
    now,
    id,
    userId
  );

  return toPublicGitCredentialDto(getUserGitCredentialById(id)!);
}

export function setDefaultUserGitCredential(
  userId: string,
  id: string
): GitCredentialPublicDto | null {
  return updateUserGitCredential(id, userId, { isDefault: true });
}

export function deleteUserGitCredential(userId: string, id: string): boolean {
  const existing = getUserGitCredentialById(id);
  if (!existing || existing.userId !== userId) return false;
  const db = getDb();
  db.prepare('UPDATE repositories SET git_credential_id = NULL WHERE git_credential_id = ?').run(id);
  const res = db
    .prepare('DELETE FROM user_git_credentials WHERE id = ? AND user_id = ?')
    .run(id, userId);

  if (existing.isDefault) {
    const nextRow = db
      .prepare(
        `SELECT id FROM user_git_credentials
         WHERE user_id = ? AND provider = ?
         ORDER BY updated_at DESC LIMIT 1`
      )
      .get(userId, existing.provider) as { id?: string } | undefined;
    if (nextRow?.id) {
      db.prepare('UPDATE user_git_credentials SET is_default = 1 WHERE id = ?').run(nextRow.id);
    }
  }

  return Number(res.changes || 0) > 0;
}

export function upsertAutoSavedGitCredential(input: {
  userId: string;
  provider: GitCredentialProvider;
  label?: string;
  gitUsername?: string | null;
  hostUrl?: string;
  authType?: 'pat' | 'oauth';
  plainToken?: string | null;
  scopeSummary?: string | null;
  lastVerifiedAt?: string | null;
}): GitCredentialPublicDto | null {
  const plainToken = (input.plainToken || '').trim();
  const gitUsername = (input.gitUsername || '').trim().replace(/^@+/, '');
  if (!plainToken && !gitUsername) return null;

  const db = getDb();
  const hostUrl = normalizeGitHostUrl(input.provider, input.hostUrl);
  const fingerprint = plainToken ? computeTokenFingerprint(plainToken) : '';

  let existingRow: Record<string, unknown> | undefined;
  if (fingerprint) {
    existingRow = db
      .prepare(
        `SELECT * FROM user_git_credentials
         WHERE user_id = ? AND provider = ? AND token_fingerprint = ?
         LIMIT 1`
      )
      .get(input.userId, input.provider, fingerprint) as Record<string, unknown> | undefined;
  }
  if (!existingRow && gitUsername) {
    existingRow = db
      .prepare(
        `SELECT * FROM user_git_credentials
         WHERE user_id = ? AND provider = ? AND host_url = ? AND LOWER(git_username) = LOWER(?)
         LIMIT 1`
      )
      .get(input.userId, input.provider, hostUrl, gitUsername) as
      | Record<string, unknown>
      | undefined;
  }

  if (existingRow) {
    const existing = mapGitCredentialRow(existingRow);
    return updateUserGitCredential(existing.id, input.userId, {
      label: input.label?.trim() || existing.label,
      gitUsername: gitUsername || existing.gitUsername,
      hostUrl,
      authType: input.authType ?? existing.authType,
      ...(plainToken ? { plainToken } : {}),
      scopeSummary: input.scopeSummary?.trim() || existing.scopeSummary,
      lastVerifiedAt: input.lastVerifiedAt ?? existing.lastVerifiedAt,
    });
  }

  return createUserGitCredential({
    userId: input.userId,
    provider: input.provider,
    label: input.label,
    gitUsername,
    hostUrl,
    authType: input.authType,
    plainToken: plainToken || null,
    scopeSummary: input.scopeSummary || undefined,
    lastVerifiedAt: input.lastVerifiedAt ?? null,
  });
}
