export type GitProvider = 'github' | 'gitlab' | 'local';
export type GitCredentialProvider = 'github' | 'gitlab';
export type RepoVisibility = 'public' | 'private';
export type AuthMethod = 'none' | 'pat' | 'oauth';
export type ReviewStatus = 'queued' | 'running' | 'completed' | 'failed';
export type ReviewType = 'commit' | 'branch_diff';
export type TriggerType = 'manual' | 'auto_poll' | 'webhook';
export type SeverityLevel = 'critical' | 'high' | 'medium' | 'low';
export type ProductionVerdict = 'SAFE_TO_DEPLOY' | 'NEEDS_REVIEW' | 'BLOCK_PRODUCTION';
export type AiProviderType = 'builtin' | 'openai' | 'gemini' | 'anthropic' | 'custom';
export type SlackDeliveryStatus = 'delivered' | 'failed' | 'pending' | 'skipped';
export type DateRangePreset = 'today' | '7d' | '30d' | '90d' | 'custom';
export type StandardSelectionMode = 'default' | 'selected' | 'auto' | 'folder' | 'none';

export interface CodingStandardShare {
  id: string;
  standardId: string;
  sharedWithUserId: string;
  sharedWithUserCode: string;
  sharedWithUsername: string;
  sharedWithDisplayName: string;
  sharedByUserId: string;
  createdAt: string;
}

export type StandardKind = 'manual' | 'review_memory';

export type SuggestionStatus = 'pending' | 'approved' | 'rejected' | 'committed';

export interface CodingStandard {
  id: string;
  title: string;
  fileName: string;
  language: string;
  description: string;
  content: string;
  isDefault: boolean;
  standardKind?: StandardKind;
  extractedRulesCount: number;
  ownerUserId?: string | null;
  isOwner?: boolean;
  ownerUserCode?: string | null;
  ownerDisplayName?: string | null;
  canShare?: boolean;
  sharedWith?: CodingStandardShare[];
  createdAt: string;
  updatedAt: string;
}

export interface AppliedCodingStandard {
  id: string;
  title: string;
  fileName: string;
  language: string;
  mode: StandardSelectionMode;
}

export type MajorChangeArea =
  | 'database'
  | 'dependencies'
  | 'infrastructure'
  | 'security_auth'
  | 'configuration'
  | 'api_contracts'
  | 'core_architecture';

export interface MajorProductionChange {
  id: string;
  area: MajorChangeArea;
  impactLevel: 'critical' | 'high' | 'medium';
  title: string;
  summary: string;
  productionImpact: string;
  rolloutChecklist: string[];
  affectedFiles: string[];
  metrics?: string;
}

export interface BranchCommitSummary {
  sha: string;
  message: string;
  author: string;
  committedAt: string;
}

export interface RiskScoringPolicy {
  blockCriticalCount?: number;
  blockHighCount?: number;
  blockMediumCount?: number;
  blockLowCount?: number;
  reviewCriticalCount?: number;
  reviewHighCount?: number;
  reviewMediumCount?: number;
  reviewLowCount?: number;
  blockOnCriticalAreaChanges?: boolean;
  reviewOnMajorChanges?: boolean;
  maxDeletedFilesBeforeBlock?: number;
  criticalWeight: number;
  highWeight: number;
  mediumWeight: number;
  lowWeight: number;
  blockThreshold: number;
  reviewThreshold: number;
}

export interface RiskScoreFactor {
  label: string;
  points: number;
  detail: string;
}

export interface RiskScoreBreakdown {
  findingsScore: number;
  majorChangesScore: number;
  blastRadiusScore: number;
  aiAdjustmentScore: number;
  floorApplied: boolean;
  rawTotal: number;
  finalScore: number;
  blockThreshold: number;
  reviewThreshold: number;
  factors: RiskScoreFactor[];
}

export interface DiffLine {
  type: 'add' | 'del' | 'context';
  oldLineNumber: number | null;
  newLineNumber: number | null;
  content: string;
}

export interface DiffHunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface DiffFile {
  filename: string;
  previousFilename?: string;
  status: 'added' | 'modified' | 'removed' | 'renamed';
  additions: number;
  deletions: number;
  patch: string;
  hunks: DiffHunk[];
}

export interface AuthUser {
  id: string;
  userCode: string;
  username: string;
  displayName: string;
  createdAt: string;
}

export type ShareAccessStatus = 'active' | 'pending_verification';
export type SharePermissionMethod =
  | 'public'
  | 'recipient_key_verified'
  | 'owner_granted'
  | 'pending';

export interface RepositoryShare {
  id: string;
  repositoryId: string;
  sharedWithUserId: string;
  sharedWithUserCode: string;
  sharedWithUsername: string;
  sharedWithDisplayName: string;
  sharedByUserId: string;
  accessStatus: ShareAccessStatus;
  permissionMethod: SharePermissionMethod;
  verifiedAt: string | null;
  createdAt: string;
}

export interface PendingPrivateRepoInvite {
  shareId: string;
  repositoryId: string;
  repositoryName: string;
  provider: GitProvider;
  url: string;
  ownerDisplayName: string;
  ownerUserCode: string;
  createdAt: string;
}

export interface Repository {
  id: string;
  name: string;
  provider: GitProvider;
  url: string;
  owner: string;
  repoName: string;
  visibility: RepoVisibility;
  defaultBranch: string;
  selectedBranch: string | null;
  activeBranch: string;
  authMethod: AuthMethod;
  hasToken: boolean;
  tokenScopeSummary: string | null;
  autoReviewEnabled: boolean;
  slackEnabled: boolean;
  slackChannelOverride: string | null;
  webhookUrl: string;
  lastCheckedCommitSha: string | null;
  lastReviewStatus: 'never' | 'completed' | 'failed' | 'running';
  lastReviewAt: string | null;
  localHasGit: boolean;
  repositoryContextMarkdown: string;
  repositoryContextUpdatedAt: string | null;
  repositoryContextSourceSha: string | null;
  totalReviews: number;
  openCriticalCount: number;
  openHighCount: number;
  activeOpenIssuesCount?: number;
  ownerUserId?: string | null;
  isOwner?: boolean;
  ownerUserCode?: string | null;
  ownerDisplayName?: string | null;
  canShare?: boolean;
  shareAccessStatus?: ShareAccessStatus | null;
  sharePermissionMethod?: SharePermissionMethod | null;
  sharedWith?: RepositoryShare[];
  gitCredentialId?: string | null;
  gitUsername?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GitCredentialLinkedRepo {
  id: string;
  name: string;
  url: string;
  visibility: RepoVisibility;
}

export interface GitCredential {
  id: string;
  userId: string;
  provider: GitCredentialProvider;
  label: string;
  gitUsername: string;
  hostUrl: string;
  authType: 'pat' | 'oauth';
  maskedToken: string;
  hasToken: boolean;
  scopeSummary: string;
  isDefault: boolean;
  lastVerifiedAt: string | null;
  linkedRepositories: GitCredentialLinkedRepo[];
  createdAt: string;
  updatedAt: string;
}

export interface RepoIssueTopic {
  id: string;
  repositoryId: string;
  scopeKey: string;
  topicKey: string;
  ruleId: string;
  title: string;
  severity: SeverityLevel;
  category: string;
  filePath: string;
  lineNumber: number | null;
  recommendation: string;
  firstCommitSha: string;
  lastCommitSha: string;
  resolvedCommitSha: string | null;
  status: 'open' | 'resolved';
  occurrencesCount: number;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

export interface IssueLifecycleSummary {
  status: 'new_issues' | 'already_raised' | 'resolved' | 'clean';
  deduplicated: boolean;
  scopeKey: string;
  message: string;
  newTopics: RepoIssueTopic[];
  alreadyRaisedTopics: RepoIssueTopic[];
  resolvedTopics: RepoIssueTopic[];
  activeOpenCount: number;
}

export interface RepoFindingHistoryItem extends Finding {
  commitSha: string;
  branch: string;
  reviewType: ReviewType;
  reviewCreatedAt: string;
}

export interface RepositoryIssuesOverview {
  repository: Repository;
  topics: RepoIssueTopic[];
  findings: RepoFindingHistoryItem[];
  reviews: CodeReviewListItem[];
  summary: {
    openTopics: number;
    resolvedTopics: number;
    criticalOpen: number;
    highOpen: number;
    mediumOpen: number;
    lowOpen: number;
    totalFindings: number;
    totalReviews: number;
  };
}

export interface Finding {
  id: string;
  reviewId: string;
  repositoryId: string;
  severity: SeverityLevel;
  category: string;
  title: string;
  description: string;
  productionImpact: string;
  recommendation: string;
  filePath: string;
  lineNumber: number | null;
  codeSnippet: string | null;
  ruleId: string;
  source: 'static_engine' | 'ai_llm';
  createdAt: string;
}

export interface CodeReviewListItem {
  id: string;
  repositoryId: string;
  repositoryName: string;
  provider: GitProvider;
  reviewType: ReviewType;
  branch: string;
  baseBranch: string | null;
  targetBranch: string | null;
  commitsCount: number;
  majorChangesCount: number;
  appliedStandardsCount: number;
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
  errorMessage: string | null;
  durationMs: number | null;
  slackStatus: SlackDeliveryStatus | null;
  issueLifecycle?: IssueLifecycleSummary | null;
  createdAt: string;
  completedAt: string | null;
}

export interface SlackLog {
  id: string;
  reviewId: string | null;
  repositoryId: string | null;
  repositoryName?: string | null;
  commitSha?: string | null;
  channel: string;
  deliveryMethod: 'webhook' | 'bot_api';
  status: SlackDeliveryStatus;
  httpStatus: number | null;
  responseBody: string | null;
  payloadJson: string;
  errorMessage: string | null;
  sentAt: string;
}

export interface CodeSuggestion {
  id: string;
  reviewId: string;
  repositoryId: string;
  findingId: string | null;
  ruleId: string;
  severity: SeverityLevel;
  title: string;
  filePath: string;
  lineNumber: number | null;
  originalCode: string;
  suggestedCode: string;
  explanation: string;
  status: SuggestionStatus;
  reviewedByUserId: string | null;
  committedSha: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CodeReviewDetail extends CodeReviewListItem {
  diffFiles: DiffFile[];
  commits: BranchCommitSummary[];
  majorChanges: MajorProductionChange[];
  riskBreakdown: RiskScoreBreakdown | null;
  appliedStandards: AppliedCodingStandard[];
  findings: Finding[];
  suggestions?: CodeSuggestion[];
  slackLogs: SlackLog[];
}

export interface DashboardAnalytics {
  range: string;
  from: string;
  to: string;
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
  latestCommitAnalysis: CodeReviewListItem | null;
  recentFindings: Array<Finding & { repositoryName: string; commitSha: string }>;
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

export interface MdRecommendationItem {
  id: string;
  title: string;
  language: string;
  severity: SeverityLevel;
  forbiddenPattern: string;
  recommendation: string;
  createdAt: string;
}

export interface AiModelOption {
  id: string;
  label: string;
  isDefault?: boolean;
}

export interface PublicSettings {
  aiProvider: AiProviderType;
  aiModel: string;
  aiBaseUrl: string;
  hasAiApiKey: boolean;
  aiCredentials: Array<{ provider: AiProviderType; maskedKey: string }>;
  modelCatalog?: Record<AiProviderType, AiModelOption[]>;
  slackChannelName: string;
  slackMinSeverity: SeverityLevel;
  slackEnabledGlobal: boolean;
  hasSlackWebhook: boolean;
  slackWebhookMasked: string;
  hasSlackBotToken: boolean;
  githubClientId: string;
  githubOAuthConfigured: boolean;
  gitlabClientId: string;
  gitlabOAuthConfigured: boolean;
  gitlabBaseUrl: string;
  pollIntervalSeconds: number;
  riskScoringPolicy: RiskScoringPolicy;
  customRecommendations: MdRecommendationItem[];
  defaultMdFolderPath: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  message?: string;
  error?: string;
  visibility?: RepoVisibility;
  defaultBranch?: string;
  branches?: string[];
  scopeSummary?: string;
  hasExcessiveWriteScopes?: boolean;
  hasGit?: boolean;
  gitUsername?: string | null;
  hostUrl?: string;
  warnings?: string[];
}
