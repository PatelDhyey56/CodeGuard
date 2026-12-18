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
export type StandardSelectionMode = 'default' | 'selected' | 'auto' | 'folder' | 'none';
export type StandardKind = 'manual' | 'review_memory';
export type SuggestionStatus = 'pending' | 'approved' | 'rejected' | 'committed';

export interface CodingStandardShareDto {
  id: string;
  standardId: string;
  sharedWithUserId: string;
  sharedWithUserCode: string;
  sharedWithUsername: string;
  sharedWithDisplayName: string;
  sharedByUserId: string;
  createdAt: string;
}

export interface CodingStandardRecord {
  id: string;
  title: string;
  fileName: string;
  language: string;
  description: string;
  content: string;
  isDefault: boolean;
  extractedRulesCount: number;
  standardKind?: StandardKind;
  ownerUserId: string | null;
  isOwner?: boolean;
  ownerUserCode?: string | null;
  ownerDisplayName?: string | null;
  canShare?: boolean;
  sharedWith?: CodingStandardShareDto[];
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

export type FindingCategory =
  | 'production_breaking'
  | 'security'
  | 'performance'
  | 'bug_logic'
  | 'database'
  | 'reliability'
  | 'config_secrets'
  | 'code_quality';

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

export interface UserRecord {
  id: string;
  userCode: string;
  username: string;
  displayName: string;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
}

export interface PublicUserDto {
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

export interface RepositoryShareDto {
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

export interface PendingPrivateRepoInviteDto {
  shareId: string;
  repositoryId: string;
  repositoryName: string;
  provider: GitProvider;
  url: string;
  ownerDisplayName: string;
  ownerUserCode: string;
  createdAt: string;
}

export interface RepositoryRecord {
  id: string;
  name: string;
  provider: GitProvider;
  url: string;
  owner: string;
  repoName: string;
  visibility: RepoVisibility;
  defaultBranch: string;
  selectedBranch: string | null;
  authMethod: AuthMethod;
  encryptedToken: string | null;
  tokenScopeSummary: string | null;
  autoReviewEnabled: boolean;
  slackEnabled: boolean;
  slackChannelOverride: string | null;
  webhookSecret: string;
  lastCheckedCommitSha: string | null;
  lastReviewStatus: 'never' | 'completed' | 'failed' | 'running';
  lastReviewAt: string | null;
  localHasGit: boolean;
  localSnapshotJson: string;
  repositoryContextMarkdown: string;
  repositoryContextUpdatedAt: string | null;
  repositoryContextSourceSha: string | null;
  ownerUserId: string | null;
  gitCredentialId?: string | null;
  gitUsername?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GitCredentialRecord {
  id: string;
  userId: string;
  provider: GitCredentialProvider;
  label: string;
  gitUsername: string;
  hostUrl: string;
  authType: 'pat' | 'oauth';
  encryptedToken: string;
  tokenFingerprint: string;
  scopeSummary: string;
  isDefault: boolean;
  lastVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GitCredentialLinkedRepoDto {
  id: string;
  name: string;
  url: string;
  visibility: RepoVisibility;
}

export interface GitCredentialPublicDto {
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
  linkedRepositories: GitCredentialLinkedRepoDto[];
  createdAt: string;
  updatedAt: string;
}

export interface RepositoryPublicDto
  extends Omit<
    RepositoryRecord,
    'encryptedToken' | 'webhookSecret' | 'localSnapshotJson'
  > {
  hasToken: boolean;
  activeBranch: string;
  webhookUrl: string;
  totalReviews: number;
  openCriticalCount: number;
  openHighCount: number;
  activeOpenIssuesCount?: number;
  isOwner?: boolean;
  ownerUserCode?: string | null;
  ownerDisplayName?: string | null;
  canShare?: boolean;
  shareAccessStatus?: ShareAccessStatus | null;
  sharePermissionMethod?: SharePermissionMethod | null;
  sharedWith?: RepositoryShareDto[];
}

export type IssueTopicStatus = 'open' | 'resolved';

export interface RepoIssueTopicRecord {
  id: string;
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
  firstCommitSha: string;
  lastCommitSha: string;
  resolvedCommitSha: string | null;
  status: IssueTopicStatus;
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
  newTopics: RepoIssueTopicRecord[];
  alreadyRaisedTopics: RepoIssueTopicRecord[];
  resolvedTopics: RepoIssueTopicRecord[];
  activeOpenCount: number;
}

export interface RepoFindingHistoryItem extends FindingRecord {
  commitSha: string;
  branch: string;
  reviewType: ReviewType;
  reviewCreatedAt: string;
}

export interface RepositoryIssuesOverviewDto {
  repository: RepositoryPublicDto;
  topics: RepoIssueTopicRecord[];
  findings: RepoFindingHistoryItem[];
  reviews: CodeReviewListDto[];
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

export interface FindingRecord {
  id: string;
  reviewId: string;
  repositoryId: string;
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
  createdAt: string;
}

export type AnalyzedFindingInput = Omit<
  FindingRecord,
  'id' | 'reviewId' | 'repositoryId' | 'createdAt'
>;

export interface CodeReviewRecord {
  id: string;
  repositoryId: string;
  reviewType: ReviewType;
  branch: string;
  baseBranch: string | null;
  targetBranch: string | null;
  commitsCount: number;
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
  diffFilesJson: string;
  commitsJson: string;
  majorChangesJson: string;
  riskBreakdownJson: string;
  appliedStandardsJson: string;
  issueLifecycleJson: string;
  errorMessage: string | null;
  durationMs: number | null;
  createdAt: string;
  completedAt: string | null;
}

export interface CodeReviewListDto
  extends Omit<
    CodeReviewRecord,
    | 'diffFilesJson'
    | 'commitsJson'
    | 'majorChangesJson'
    | 'riskBreakdownJson'
    | 'appliedStandardsJson'
    | 'issueLifecycleJson'
  > {
  repositoryName: string;
  provider: GitProvider;
  slackStatus: SlackDeliveryStatus | null;
  majorChangesCount: number;
  appliedStandardsCount: number;
  issueLifecycle?: IssueLifecycleSummary | null;
}

export interface CodeSuggestionRecord {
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

export interface CodeReviewDetailDto extends CodeReviewListDto {
  diffFiles: DiffFile[];
  commits: BranchCommitSummary[];
  majorChanges: MajorProductionChange[];
  riskBreakdown: RiskScoreBreakdown | null;
  appliedStandards: AppliedCodingStandard[];
  issueLifecycle?: IssueLifecycleSummary | null;
  findings: FindingRecord[];
  suggestions?: CodeSuggestionRecord[];
  slackLogs: SlackNotificationLogRecord[];
}

export interface SlackNotificationLogRecord {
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

export interface CommitComparisonData {
  comparisonType?: ReviewType;
  branch: string;
  baseBranch?: string | null;
  targetBranch?: string | null;
  commitsCount?: number;
  commits?: BranchCommitSummary[];
  diffStatus?: 'ahead' | 'behind' | 'diverged' | 'identical';
  aheadBy?: number;
  behindBy?: number;
  commitSha: string;
  parentCommitSha: string | null;
  commitMessage: string;
  commitAuthor: string;
  commitAuthorEmail: string | null;
  committedAt: string;
  compareUrl: string | null;
  files: DiffFile[];
  totalAdditions: number;
  totalDeletions: number;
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

export interface RuntimeSettings {
  aiProvider: AiProviderType;
  aiApiKeyEncrypted: string;
  aiCredentialsEncryptedJson: string;
  aiModel: string;
  aiBaseUrl: string;
  slackWebhookUrlEncrypted: string;
  slackBotTokenEncrypted: string;
  slackChannelName: string;
  slackMinSeverity: SeverityLevel;
  slackEnabledGlobal: boolean;
  githubClientId: string;
  githubClientSecretEncrypted: string;
  gitlabClientId: string;
  gitlabClientSecretEncrypted: string;
  gitlabBaseUrl: string;
  pollIntervalSeconds: number;
  riskScoringPolicy: RiskScoringPolicy;
  customRecommendations: MdRecommendationItem[];
  defaultMdFolderPath: string;
}

export interface PublicSettingsDto {
  aiProvider: AiProviderType;
  aiModel: string;
  aiBaseUrl: string;
  hasAiApiKey: boolean;
  aiCredentials: Array<{ provider: AiProviderType; maskedKey: string }>;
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
