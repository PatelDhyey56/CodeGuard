import {
  createCodingStandard,
  getUserById,
  getUserReviewMemoryStandard,
  updateCodingStandard,
} from '../db/database.js';
import {
  CodingStandardRecord,
  RepoIssueTopicRecord,
} from '../types/index.js';
import { extractMarkdownRules } from './markdownStandardParser.js';

export const USER_REVIEW_MEMORY_FILE_NAME = 'review-activity-memory.md';

const BLOCK_REVIEW_WORKFLOW_RULE =
  '- Inspect both targeted single-line issues and full multi-line code blocks; whenever a real production fix requires changing a complete code block (such as try/catch error handling, catch(unknown) narrowing, async/await conversions, validation/early-return guards, or resource cleanup), provide the complete original codeSnippet block and full production-ready suggestedCode replacement block.';

const REVIEW_WORKFLOW_INSTRUCTIONS = [
  '## Review Workflow and Local Checkers',
  '- After pulling or loading a repository, identify its dominant languages, framework, existing coding patterns, project structure, and language-specific linter configuration.',
  '- Run available repository-local checkers against changed source files before the AI review. Treat missing checkers as skipped, never as a clean result.',
  '- Then review the code with the user-selected Markdown standards and this personal memory; the AI should verify local checker findings and identify additional contextual issues.',
  "- Record explicit user approvals and rejections in this Markdown memory so future reviews can learn the user's accepted and rejected patterns.",
  BLOCK_REVIEW_WORKFLOW_RULE,
  '- Complete the review only after both local checks and the AI standards-based review have run.',
].join('\n');

interface MemoryEntry {
  status: 'OPEN' | 'APPROVED' | 'REJECTED' | 'FIXED';
  repositoryName: string;
  branch: string;
  ruleId: string;
  title: string;
  severity: string;
  filePath: string;
  lineNumber: number | null;
  recommendation: string;
  firstCommitSha: string;
  fixedCommitSha?: string | null;
  updatedAt: string;
}

interface ApprovalPreference {
  decision: 'approved' | 'rejected';
  ruleId: string;
  title: string;
  filePath: string;
  language?: string;
  note: string;
  originalCode?: string;
  suggestedCode?: string;
  updatedAt: string;
}

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  c: 'C',
  cc: 'C++',
  cpp: 'C++',
  cs: 'C#',
  css: 'CSS',
  go: 'Go',
  h: 'C/C++',
  hpp: 'C++',
  html: 'HTML',
  java: 'Java',
  js: 'JavaScript',
  jsx: 'JavaScript',
  json: 'JSON',
  kt: 'Kotlin',
  md: 'Markdown',
  mjs: 'JavaScript',
  mts: 'TypeScript',
  php: 'PHP',
  py: 'Python',
  rb: 'Ruby',
  rs: 'Rust',
  scss: 'CSS',
  sh: 'Shell',
  sql: 'SQL',
  swift: 'Swift',
  ts: 'TypeScript',
  tsx: 'TypeScript',
  vue: 'Vue',
  xml: 'XML',
  yaml: 'YAML',
  yml: 'YAML',
};

function languageForFilePath(filePath: string): string | null {
  const fileName = filePath.split(/[\\/]/).pop()?.toLowerCase() || '';
  if (fileName === 'dockerfile' || fileName.startsWith('dockerfile.')) {
    return 'Docker';
  }
  const extension = fileName.includes('.') ? fileName.split('.').pop() || '' : '';
  return LANGUAGE_BY_EXTENSION[extension] || null;
}

const RULE_TOKEN_HINT: Record<string, { directive: 'Never use' | 'Avoid'; token: string }> = {
  'SEC-RCE-EVAL': { directive: 'Never use', token: 'eval(' },
  'SEC-TLS-DISABLED': { directive: 'Never use', token: 'rejectUnauthorized: false' },
  'SEC-XSS-HTML': { directive: 'Never use', token: 'dangerouslySetInnerHTML' },
  'SEC-CORS-WILDCARD': { directive: 'Avoid', token: 'ignoreExpiration: true' },
  'PROD-PROCESS-EXIT': { directive: 'Avoid', token: 'process.exit(' },
  'PERF-SYNC-IO': { directive: 'Avoid', token: 'readFileSync(' },
  'QUAL-DEBUG-LEFTOVER': { directive: 'Avoid', token: 'console.log(' },
  'QUAL-TS-ANY-BYPASS': { directive: 'Avoid', token: ': any' },
  'DB-UNBOUNDED-QUERY': { directive: 'Avoid', token: 'SELECT * FROM' },
  'BUG-UNSAFE-JSON-PARSE': { directive: 'Avoid', token: 'JSON.parse(' },
};

function buildInitialMemoryMarkdown(displayName: string): string {
  return [
    `# Personal Code Review & Fix Learnings (${displayName})`,
    ``,
    `> Personal review context, updated after every completed review and explicit suggestion decision. Used to guide future AI reviews.`,
    ``,
    REVIEW_WORKFLOW_INSTRUCTIONS,
    ``,
    `## Compact Context for AI`,
    `- Reviewed languages: _No completed reviews recorded yet._`,
    `- Approved change patterns: _No approvals recorded yet._`,
    `- Rejected change patterns: _No rejections recorded yet._`,
    ``,
    `## Learned Guardrails from Past Reviews`,
    `_Rules will appear here automatically as your code reviews raise and resolve issues._`,
    ``,
    `## Branch Code Review & Fix Activity`,
    `_No branch review activity recorded yet._`,
    ``,
  ].join('\n');
}

function parseEntriesFromMarkdown(content: string): {
  entries: MemoryEntry[];
  guardrailLines: string[];
  preferences: ApprovalPreference[];
  manualNotes: string[];
  reviewedLanguages: Record<string, number>;
} {
  const entries: MemoryEntry[] = [];
  const guardrailLines: string[] = [];
  const preferences: ApprovalPreference[] = [];
  const manualNotes: string[] = [];
  const reviewedLanguages: Record<string, number> = {};

  const metaMatch = content.match(/<!--\s*@review-memory-json:([\s\S]*?)-->/);
  if (metaMatch?.[1]) {
    try {
      const parsed = JSON.parse(metaMatch[1].trim()) as {
        entries?: MemoryEntry[];
        guardrails?: string[];
        preferences?: ApprovalPreference[];
        reviewedLanguages?: Record<string, number>;
      };
      if (Array.isArray(parsed.entries)) {
        entries.push(...parsed.entries);
      }
      if (Array.isArray(parsed.guardrails)) {
        guardrailLines.push(...parsed.guardrails);
      }
      if (Array.isArray(parsed.preferences)) {
        preferences.push(...parsed.preferences);
      }
      if (parsed.reviewedLanguages && typeof parsed.reviewedLanguages === 'object') {
        for (const [language, count] of Object.entries(parsed.reviewedLanguages)) {
          if (typeof count === 'number' && Number.isFinite(count) && count > 0) {
            reviewedLanguages[language] = count;
          }
        }
      }
    } catch {
      // Ignore malformed metadata and regenerate cleanly
    }
  }

  return { entries, guardrailLines, preferences, manualNotes, reviewedLanguages };
}

function buildEntryKey(repoName: string, branch: string, ruleId: string, filePath: string, title: string): string {
  return `${repoName.toLowerCase()}::${branch.toLowerCase()}::${ruleId.toLowerCase()}::${filePath.toLowerCase()}::${title.toLowerCase()}`;
}

function renderMemoryMarkdown(params: {
  displayName: string;
  entries: MemoryEntry[];
  guardrails: string[];
  preferences?: ApprovalPreference[];
  reviewedLanguages?: Record<string, number>;
  lastUpdatedNote?: string;
}): string {
  const openEntries = params.entries.filter((e) => e.status === 'OPEN');
  const approvedEntries = params.entries.filter((e) => e.status === 'APPROVED');
  const rejectedEntries = params.entries.filter((e) => e.status === 'REJECTED');
  const fixedEntries = params.entries.filter((e) => e.status === 'FIXED');
  const preferences = params.preferences || [];

  const guardrailBlock =
    params.guardrails.length > 0
      ? params.guardrails.map((line) => (line.startsWith('- ') ? line : `- ${line}`))
      : ['_No learned rules recorded yet — run a repository or branch review to start tracking._'];

  const preferenceBlock =
    preferences.length > 0
      ? preferences.slice(0, 60).map((p) => {
          const badge = p.decision === 'approved' ? '**[APPROVED]**' : '**[REJECTED]**';
          const language = p.language || languageForFilePath(p.filePath);
          const languageLabel = language ? ` [${language}]` : '';
          const detail =
            p.decision === 'approved'
              ? `approved pattern: _${p.note.slice(0, 100)}_`
              : `rejected pattern: _${p.note.slice(0, 100)}_`;
          const rejectedCode = p.decision === 'rejected' && p.suggestedCode
            ? `\n  Do not repeat this rejected replacement without materially changing the approach:\n  \`\`\`\n${p.suggestedCode.slice(0, 500)}\n  \`\`\``
            : '';
          return `- ${badge} **${p.title}** (\`${p.ruleId}\`)${languageLabel} — ${detail}${rejectedCode}`;
        })
      : ['_No code suggestion approvals or rejections recorded yet._'];

  const languageContext = Object.entries(params.reviewedLanguages || {})
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([language, count]) => `${language} (${count} ${count === 1 ? 'review' : 'reviews'})`);
  const approvalContext = summarizePreferences(preferences, 'approved');
  const rejectionContext = summarizePreferences(preferences, 'rejected');
  const compactContext = [
    `- Reviewed languages: ${languageContext.length ? languageContext.join(', ') : '_No completed reviews recorded yet._'}`,
    `- Approved change patterns: ${approvalContext.length ? approvalContext.join('; ') : '_No approvals recorded yet._'}`,
    `- Rejected change patterns: ${rejectionContext.length ? rejectionContext.join('; ') : '_No rejections recorded yet._'}`,
  ];

  const formatEntryLine = (e: MemoryEntry): string => {
    const loc = `${e.filePath}${e.lineNumber ? `:${e.lineNumber}` : ''}`;
    const shaInfo =
      e.status === 'FIXED' && e.fixedCommitSha
        ? `raised \`${e.firstCommitSha.slice(0, 7)}\` → fixed \`${e.fixedCommitSha.slice(0, 7)}\``
        : `raised \`${e.firstCommitSha.slice(0, 7)}\``;
    const badge =
      e.status === 'FIXED'
        ? '**[FIXED]**'
        : e.status === 'APPROVED'
          ? '**[APPROVED]**'
          : e.status === 'REJECTED'
            ? '**[REJECTED]**'
            : '**[OPEN]**';
    const titleFmt = e.status === 'FIXED' ? `~~${e.title}~~` : `**${e.title}**`;
    const rec = e.recommendation ? ` — _${e.recommendation.slice(0, 140)}_` : '';
    return `- ${badge} \`${e.repositoryName} (${e.branch})\` • ${titleFmt} in \`${loc}\` (\`${e.ruleId}\`, ${e.severity.toUpperCase()}, ${shaInfo})${rec}`;
  };

  // Group timeline by repository & branch for clear readability
  const byRepoBranch = new Map<string, MemoryEntry[]>();
  for (const e of params.entries.slice(0, 80)) {
    const key = `${e.repositoryName} — Branch: ${e.branch}`;
    const group = byRepoBranch.get(key) || [];
    group.push(e);
    byRepoBranch.set(key, group);
  }

  const timelineLines: string[] = [];
  if (byRepoBranch.size === 0) {
    timelineLines.push('_No branch review activity recorded yet._');
  } else {
    for (const [groupLabel, groupEntries] of byRepoBranch.entries()) {
      timelineLines.push(`### ${groupLabel}`);
      for (const entry of groupEntries) {
        timelineLines.push(formatEntryLine(entry));
      }
      timelineLines.push('');
    }
  }

  const metaJson = JSON.stringify({
    entries: params.entries.slice(0, 100),
    guardrails: params.guardrails.slice(0, 40),
    preferences: preferences.slice(0, 80),
    reviewedLanguages: params.reviewedLanguages || {},
  });

  return [
    `# Personal Code Review & Fix Learnings (${params.displayName})`,
    ``,
    `> Personal review context, updated after every completed review and explicit suggestion decision. Use these preferences to guide future AI reviews.`,
    `> Active Open: **${openEntries.length}** | Approved Fixes: **${approvedEntries.length}** | Rejected: **${rejectedEntries.length}** | Verified Fixed: **${fixedEntries.length}**${params.lastUpdatedNote ? ` | Last Activity: ${params.lastUpdatedNote}` : ''}`,
    ``,
    REVIEW_WORKFLOW_INSTRUCTIONS,
    ``,
    `## Compact Context for AI`,
    ...compactContext,
    ``,
    `## Learned Guardrails from Past Reviews`,
    ...guardrailBlock,
    ``,
    `## User Approval & Rejection Decisions`,
    ...preferenceBlock,
    ``,
    `## Branch Code Review & Fix Activity`,
    ...timelineLines,
    `<!-- @review-memory-json:${metaJson} -->`,
    ``,
  ].join('\n');
}

function summarizePreferences(
  preferences: ApprovalPreference[],
  decision: ApprovalPreference['decision']
): string[] {
  const seen = new Set<string>();
  const summaries: string[] = [];
  for (const preference of preferences) {
    if (preference.decision !== decision) continue;
    const key = `${preference.ruleId.toLowerCase()}::${preference.title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    summaries.push(
      `${preference.ruleId}: ${preference.title} — ${preference.note.slice(0, 90)}`
    );
    if (summaries.length === 8) break;
  }
  return summaries;
}

export function ensureUserReviewMemoryStandard(userId: string): CodingStandardRecord {
  const existing = getUserReviewMemoryStandard(userId);
  if (existing) {
    const hasWorkflowHeader = existing.content.includes('## Review Workflow and Local Checkers');
    const hasBlockRule = existing.content.includes('full multi-line code blocks');
    if (hasWorkflowHeader && hasBlockRule) return existing;

    const workflowSectionRegex = /## Review Workflow and Local Checkers[\s\S]*?(?=\n## |\n<!--|$)/;
    const content = hasWorkflowHeader
      ? existing.content.replace(workflowSectionRegex, REVIEW_WORKFLOW_INSTRUCTIONS)
      : `${existing.content.trim()}\n\n${REVIEW_WORKFLOW_INSTRUCTIONS}\n`;
    const extracted = extractMarkdownRules(content, 'general', existing.title);
    return updateCodingStandard(existing.id, {
      content,
      extractedRulesCount: extracted.length,
    }) || existing;
  }

  const user = getUserById(userId);
  const displayName = user?.displayName || 'Developer';
  const content = buildInitialMemoryMarkdown(displayName);

  return createCodingStandard({
    title: 'Personal Code Review & Fix Learnings',
    fileName: USER_REVIEW_MEMORY_FILE_NAME,
    language: 'general',
    description:
      'Auto-updated .md guideline tracking your past code review issues, branch activity, and verified code fixes.',
    content,
    isDefault: true,
    extractedRulesCount: 0,
    standardKind: 'review_memory',
    ownerUserId: userId,
  });
}

export function updateUserReviewMemoryOnReview(params: {
  userId: string | null | undefined;
  repositoryName: string;
  branch: string;
  commitSha: string;
  newTopics: RepoIssueTopicRecord[];
  resolvedTopics: RepoIssueTopicRecord[];
  alreadyRaisedTopics?: RepoIssueTopicRecord[];
  reviewedFiles?: string[];
}): CodingStandardRecord | null {
  if (!params.userId) return null;

  const std = ensureUserReviewMemoryStandard(params.userId);
  const user = getUserById(params.userId);
  const displayName = user?.displayName || 'Developer';
  const parsed = parseEntriesFromMarkdown(std.content);

  const entryMap = new Map<string, MemoryEntry>();
  for (const e of parsed.entries) {
    entryMap.set(
      buildEntryKey(e.repositoryName, e.branch, e.ruleId, e.filePath, e.title),
      e
    );
  }

  const guardrailsSet = new Set<string>(parsed.guardrailLines);
  const reviewedLanguages = { ...parsed.reviewedLanguages };
  const languagesInReview = new Set(
    (params.reviewedFiles || [])
      .map(languageForFilePath)
      .filter((language): language is string => Boolean(language))
  );
  for (const language of languagesInReview) {
    reviewedLanguages[language] = (reviewedLanguages[language] || 0) + 1;
  }
  const now = new Date().toISOString();

  const registerGuardrailForRule = (ruleId: string, title: string, recommendation: string) => {
    const hint = RULE_TOKEN_HINT[ruleId];
    if (hint) {
      guardrailsSet.add(
        `${hint.directive} \`${hint.token}\` — **${title}**: ${recommendation.slice(0, 140)}`
      );
    }
  };

  for (const topic of params.newTopics) {
    const key = buildEntryKey(
      params.repositoryName,
      params.branch,
      topic.ruleId,
      topic.filePath,
      topic.title
    );
    entryMap.set(key, {
      status: 'OPEN',
      repositoryName: params.repositoryName,
      branch: params.branch,
      ruleId: topic.ruleId,
      title: topic.title,
      severity: topic.severity,
      filePath: topic.filePath,
      lineNumber: topic.lineNumber,
      recommendation: topic.recommendation,
      firstCommitSha: topic.firstCommitSha || params.commitSha,
      fixedCommitSha: null,
      updatedAt: now,
    });
    registerGuardrailForRule(topic.ruleId, topic.title, topic.recommendation);
  }

  for (const topic of params.alreadyRaisedTopics || []) {
    const key = buildEntryKey(
      params.repositoryName,
      params.branch,
      topic.ruleId,
      topic.filePath,
      topic.title
    );
    if (!entryMap.has(key)) {
      entryMap.set(key, {
        status: 'OPEN',
        repositoryName: params.repositoryName,
        branch: params.branch,
        ruleId: topic.ruleId,
        title: topic.title,
        severity: topic.severity,
        filePath: topic.filePath,
        lineNumber: topic.lineNumber,
        recommendation: topic.recommendation,
        firstCommitSha: topic.firstCommitSha || params.commitSha,
        fixedCommitSha: null,
        updatedAt: now,
      });
    }
    registerGuardrailForRule(topic.ruleId, topic.title, topic.recommendation);
  }

  for (const topic of params.resolvedTopics) {
    const key = buildEntryKey(
      params.repositoryName,
      params.branch,
      topic.ruleId,
      topic.filePath,
      topic.title
    );
    const existing = entryMap.get(key);
    entryMap.set(key, {
      status: 'FIXED',
      repositoryName: params.repositoryName,
      branch: params.branch,
      ruleId: topic.ruleId,
      title: topic.title,
      severity: topic.severity,
      filePath: topic.filePath,
      lineNumber: topic.lineNumber,
      recommendation: topic.recommendation,
      firstCommitSha: existing?.firstCommitSha || topic.firstCommitSha || params.commitSha,
      fixedCommitSha: topic.resolvedCommitSha || params.commitSha,
      updatedAt: now,
    });
    registerGuardrailForRule(topic.ruleId, topic.title, topic.recommendation);
  }

  const nextEntries = Array.from(entryMap.values()).sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt)
  );
  const nextGuardrails = Array.from(guardrailsSet);
  const noteParts: string[] = [];
  if (params.newTopics.length > 0) noteParts.push(`+${params.newTopics.length} raised`);
  if (params.resolvedTopics.length > 0) noteParts.push(`${params.resolvedTopics.length} fixed`);
  const lastUpdatedNote =
    noteParts.length > 0
      ? `${params.repositoryName} (${params.branch} @ ${params.commitSha.slice(0, 7)}: ${noteParts.join(', ')})`
      : `${params.repositoryName} (${params.branch} @ ${params.commitSha.slice(0, 7)})`;

  const nextContent = renderMemoryMarkdown({
    displayName,
    entries: nextEntries,
    guardrails: nextGuardrails,
    preferences: parsed.preferences,
    reviewedLanguages,
    lastUpdatedNote: languagesInReview.size
      ? `${lastUpdatedNote}; reviewed ${Array.from(languagesInReview).join(', ')}`
      : lastUpdatedNote,
  });

  const extracted = extractMarkdownRules(nextContent, 'general', std.title);
  return updateCodingStandard(std.id, {
    content: nextContent,
    extractedRulesCount: extracted.length,
  });
}

export function updateUserReviewMemoryOnApprovedFix(params: {
  userId: string | null | undefined;
  repositoryName: string;
  branch: string;
  commitSha: string;
  fixedItems: Array<{
    ruleId: string;
    title: string;
    severity: string;
    filePath: string;
    lineNumber: number | null;
    explanation: string;
  }>;
}): CodingStandardRecord | null {
  if (!params.userId || params.fixedItems.length === 0) return null;

  const std = ensureUserReviewMemoryStandard(params.userId);
  const user = getUserById(params.userId);
  const displayName = user?.displayName || 'Developer';
  const parsed = parseEntriesFromMarkdown(std.content);

  const entryMap = new Map<string, MemoryEntry>();
  for (const e of parsed.entries) {
    entryMap.set(
      buildEntryKey(e.repositoryName, e.branch, e.ruleId, e.filePath, e.title),
      e
    );
  }

  const guardrailsSet = new Set<string>(parsed.guardrailLines);
  const now = new Date().toISOString();

  for (const item of params.fixedItems) {
    const key = buildEntryKey(
      params.repositoryName,
      params.branch,
      item.ruleId,
      item.filePath,
      item.title
    );
    const existing = entryMap.get(key);
    entryMap.set(key, {
      status: 'FIXED',
      repositoryName: params.repositoryName,
      branch: params.branch,
      ruleId: item.ruleId,
      title: item.title,
      severity: item.severity,
      filePath: item.filePath,
      lineNumber: item.lineNumber,
      recommendation: item.explanation,
      firstCommitSha: existing?.firstCommitSha || params.commitSha,
      fixedCommitSha: params.commitSha,
      updatedAt: now,
    });

    const hint = RULE_TOKEN_HINT[item.ruleId];
    if (hint) {
      guardrailsSet.add(
        `${hint.directive} \`${hint.token}\` — **${item.title}**: ${item.explanation.slice(0, 140)}`
      );
    }
  }

  const nextEntries = Array.from(entryMap.values()).sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt)
  );
  const nextContent = renderMemoryMarkdown({
    displayName,
    entries: nextEntries,
    guardrails: Array.from(guardrailsSet),
    preferences: parsed.preferences,
    reviewedLanguages: parsed.reviewedLanguages,
    lastUpdatedNote: `${params.repositoryName} (${params.branch} @ ${params.commitSha.slice(0, 7)}: ${params.fixedItems.length} approved fix applied)`,
  });

  const extracted = extractMarkdownRules(nextContent, 'general', std.title);
  return updateCodingStandard(std.id, {
    content: nextContent,
    extractedRulesCount: extracted.length,
  });
}

export function updateUserReviewMemoryOnDecisions(params: {
  userId: string | null | undefined;
  repositoryName: string;
  branch: string;
  commitSha: string;
  items: Array<{
    decision: 'approved' | 'rejected' | 'pending';
    ruleId: string;
    title: string;
    severity: string;
    filePath: string;
    lineNumber: number | null;
    explanation: string;
    originalCode?: string;
    suggestedCode?: string;
  }>;
}): CodingStandardRecord | null {
  if (!params.userId || params.items.length === 0) return null;

  const std = ensureUserReviewMemoryStandard(params.userId);
  const user = getUserById(params.userId);
  const displayName = user?.displayName || 'Developer';
  const parsed = parseEntriesFromMarkdown(std.content);

  const entryMap = new Map<string, MemoryEntry>();
  for (const e of parsed.entries) {
    entryMap.set(
      buildEntryKey(e.repositoryName, e.branch, e.ruleId, e.filePath, e.title),
      e
    );
  }

  const prefMap = new Map<string, ApprovalPreference>();
  for (const p of parsed.preferences) {
    prefMap.set(`${p.ruleId.toLowerCase()}::${p.filePath.toLowerCase()}::${p.title.toLowerCase()}`, p);
  }

  const guardrailsSet = new Set<string>(parsed.guardrailLines);
  const now = new Date().toISOString();
  let approvedCount = 0;
  let rejectedCount = 0;

  for (const item of params.items) {
    const key = buildEntryKey(
      params.repositoryName,
      params.branch,
      item.ruleId,
      item.filePath,
      item.title
    );
    const existing = entryMap.get(key);
    const nextStatus: MemoryEntry['status'] =
      item.decision === 'approved'
        ? 'APPROVED'
        : item.decision === 'rejected'
          ? 'REJECTED'
          : 'OPEN';

    entryMap.set(key, {
      status: nextStatus,
      repositoryName: params.repositoryName,
      branch: params.branch,
      ruleId: item.ruleId,
      title: item.title,
      severity: item.severity,
      filePath: item.filePath,
      lineNumber: item.lineNumber,
      recommendation: item.explanation,
      firstCommitSha: existing?.firstCommitSha || params.commitSha,
      fixedCommitSha: null,
      updatedAt: now,
    });

    const prefKey = `${item.ruleId.toLowerCase()}::${item.filePath.toLowerCase()}::${item.title.toLowerCase()}`;
    const hint = RULE_TOKEN_HINT[item.ruleId];
    const hintLine = hint
      ? `${hint.directive} \`${hint.token}\` — **${item.title}**: ${item.explanation.slice(0, 140)}`
      : '';

    if (item.decision === 'approved') {
      approvedCount += 1;
      prefMap.set(prefKey, {
        decision: 'approved',
        ruleId: item.ruleId,
        title: item.title,
        filePath: item.filePath,
        language: languageForFilePath(item.filePath) || undefined,
        note: item.explanation,
        originalCode: item.originalCode?.slice(0, 500),
        suggestedCode: item.suggestedCode?.slice(0, 500),
        updatedAt: now,
      });
      if (hintLine) guardrailsSet.add(hintLine);
    } else if (item.decision === 'rejected') {
      rejectedCount += 1;
      prefMap.set(prefKey, {
        decision: 'rejected',
        ruleId: item.ruleId,
        title: item.title,
        filePath: item.filePath,
        language: languageForFilePath(item.filePath) || undefined,
        note: item.explanation,
        originalCode: item.originalCode?.slice(0, 500),
        suggestedCode: item.suggestedCode?.slice(0, 500),
        updatedAt: now,
      });
      if (hintLine) guardrailsSet.delete(hintLine);
    } else {
      prefMap.delete(prefKey);
    }
  }

  const nextEntries = Array.from(entryMap.values()).sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt)
  );
  const nextPrefs = Array.from(prefMap.values()).sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt)
  );
  const activitySummary = [
    approvedCount > 0 ? `${approvedCount} approved` : '',
    rejectedCount > 0 ? `${rejectedCount} rejected` : '',
    approvedCount === 0 && rejectedCount === 0 ? 'decision reset' : '',
  ]
    .filter(Boolean)
    .join(', ');

  const nextContent = renderMemoryMarkdown({
    displayName,
    entries: nextEntries,
    guardrails: Array.from(guardrailsSet),
    preferences: nextPrefs,
    reviewedLanguages: parsed.reviewedLanguages,
    lastUpdatedNote: `${params.repositoryName} (${params.branch} @ ${params.commitSha.slice(0, 7)}: ${activitySummary})`,
  });

  const extracted = extractMarkdownRules(nextContent, 'general', std.title);
  return updateCodingStandard(std.id, {
    content: nextContent,
    extractedRulesCount: extracted.length,
  });
}
