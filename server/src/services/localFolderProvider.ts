import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import envConfig from '../config/env.js';
import {
  BranchCommitSummary,
  CommitComparisonData,
  DiffFile,
  DiffHunk,
  DiffLine,
  RepositoryRecord,
} from '../types/index.js';
import { parseUnifiedPatch } from './gitProvider.js';
import { createGitignoreMatcher } from './gitignoreHelper.js';

const execFileAsync = promisify(execFile);

const ALWAYS_IGNORED_GIT_DIR = '.git';

function shouldSkipDefaultDir(
  dirName: string,
  hasGitignore: boolean
): boolean {
  const lower = dirName.toLowerCase();
  if (lower === ALWAYS_IGNORED_GIT_DIR) return true;
  if (!hasGitignore && lower === 'node_modules') return true;
  return false;
}

const BINARY_EXT_PATTERN =
  /\.(png|jpe?g|gif|webp|bmp|ico|svgz|pdf|zip|tar|gz|bz2|7z|rar|woff2?|ttf|eot|otf|mp3|mp4|wav|avi|mov|exe|dll|so|dylib|bin|db|db-shm|db-wal|sqlite|pyc|class|jar)$/i;

const MAX_SCAN_FILES = 1500;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_SNAPSHOT_TOTAL_BYTES = 10 * 1024 * 1024;

export interface LocalFolderInspection {
  ok: boolean;
  resolvedPath: string;
  folderName: string;
  hasGit: boolean;
  defaultBranch: string;
  branches: string[];
  fileCount: number;
  scopeSummary: string;
}

async function runGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    maxBuffer: 15 * 1024 * 1024,
  });
  return stdout;
}

export async function assertLocalDirectory(rawPath: string): Promise<string> {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error('Local folder path is required.');
  }
  const resolved = path.resolve(trimmed);
  let stat;
  try {
    stat = await fs.stat(resolved);
  } catch {
    throw new Error(`Local folder does not exist: "${resolved}"`);
  }
  if (!stat.isDirectory()) {
    throw new Error(`Path is not a directory: "${resolved}"`);
  }
  return resolved;
}

export async function detectGitInFolder(folderPath: string): Promise<boolean> {
  try {
    // Require a direct .git entry in folderPath so uploaded/non-git folders do not inherit an ancestor repo
    await fs.access(path.join(folderPath, '.git'));
    const out = await runGit(folderPath, ['rev-parse', '--is-inside-work-tree']);
    return out.trim() === 'true';
  } catch {
    return false;
  }
}

export interface LocalFolderScanResult {
  folderLabel: string;
  resolvedPath: string;
  files: Array<{ fileName: string; relativePath: string; content: string }>;
  skippedCount: number;
  gitignoreSkippedCount: number;
  ignoredDirsSkippedCount: number;
  binarySkippedCount: number;
  totalBytes: number;
}

export interface LocalBrowseResult {
  currentPath: string;
  parentPath: string | null;
  homePath: string;
  hasGitignore: boolean;
  hasGit: boolean;
  directories: Array<{ name: string; path: string }>;
}

async function scanFolderWithGitignoreStats(
  rootDir: string
): Promise<{
  files: Record<string, string>;
  skippedCount: number;
  gitignoreSkippedCount: number;
  ignoredDirsSkippedCount: number;
  binarySkippedCount: number;
  totalBytes: number;
}> {
  const files: Record<string, string> = {};
  let skippedCount = 0;
  let gitignoreSkippedCount = 0;
  let ignoredDirsSkippedCount = 0;
  let binarySkippedCount = 0;
  let totalBytes = 0;

  async function walk(
    currentDir: string,
    gitignoreSources: Array<{ baseDir: string; content: string }>
  ): Promise<void> {
    if (Object.keys(files).length >= MAX_SCAN_FILES) return;
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    let activeSources = gitignoreSources;
    const gitignoreEntry = entries.find((e) => e.isFile() && e.name === '.gitignore');
    if (gitignoreEntry) {
      try {
        const giContent = await fs.readFile(path.join(currentDir, '.gitignore'), 'utf8');
        const relDir = path
          .relative(rootDir, currentDir)
          .split(path.sep)
          .join('/');
        activeSources = [
          ...gitignoreSources,
          { baseDir: relDir === '.' ? '' : relDir, content: giContent },
        ];
      } catch {
        // Ignore unreadable .gitignore
      }
    }

    const matcher = createGitignoreMatcher(activeSources);
    const hasGitignore = activeSources.length > 0;

    for (const entry of entries) {
      if (Object.keys(files).length >= MAX_SCAN_FILES) break;
      if (entry.isSymbolicLink()) continue;

      const fullPath = path.join(currentDir, entry.name);
      const rel = path.relative(rootDir, fullPath).split(path.sep).join('/');

      if (entry.isDirectory()) {
        if (shouldSkipDefaultDir(entry.name, hasGitignore)) {
          skippedCount += 1;
          ignoredDirsSkippedCount += 1;
          continue;
        }
        if (!matcher.hasNegations && matcher.isIgnored(rel, true)) {
          skippedCount += 1;
          gitignoreSkippedCount += 1;
          ignoredDirsSkippedCount += 1;
          continue;
        }
        await walk(fullPath, activeSources);
      } else if (entry.isFile()) {
        if (matcher.isIgnored(rel, false)) {
          skippedCount += 1;
          gitignoreSkippedCount += 1;
          continue;
        }
        if (BINARY_EXT_PATTERN.test(entry.name)) {
          skippedCount += 1;
          binarySkippedCount += 1;
          continue;
        }
        try {
          const st = await fs.stat(fullPath);
          if (st.size > MAX_FILE_BYTES || totalBytes + st.size > MAX_SNAPSHOT_TOTAL_BYTES) {
            skippedCount += 1;
            continue;
          }

          const buf = await fs.readFile(fullPath);
          if (buf.includes(0)) {
            skippedCount += 1;
            binarySkippedCount += 1;
            continue;
          }

          files[rel] = buf.toString('utf8');
          totalBytes += buf.length;
        } catch {
          skippedCount += 1;
        }
      }
    }
  }

  await walk(rootDir, []);
  return {
    files,
    skippedCount,
    gitignoreSkippedCount,
    ignoredDirsSkippedCount,
    binarySkippedCount,
    totalBytes,
  };
}

export async function collectFolderTextFiles(
  rootDir: string
): Promise<Record<string, string>> {
  const result = await scanFolderWithGitignoreStats(rootDir);
  return result.files;
}

export async function browseLocalDirectory(
  rawPath?: string
): Promise<LocalBrowseResult> {
  const homePath = os.homedir();
  const resolved = await assertLocalDirectory(
    rawPath && rawPath.trim() ? rawPath : homePath
  );
  const entries = await fs.readdir(resolved, { withFileTypes: true });
  let hasGitignore = false;
  let hasGit = false;
  const directories: Array<{ name: string; path: string }> = [];

  for (const entry of entries) {
    if (entry.isFile() && entry.name === '.gitignore') {
      hasGitignore = true;
    } else if (entry.name === '.git') {
      hasGit = true;
    } else if (entry.isDirectory() && entry.name !== '.git') {
      directories.push({
        name: entry.name,
        path: path.join(resolved, entry.name),
      });
    }
  }

  directories.sort((a, b) => {
    const aDot = a.name.startsWith('.') ? 1 : 0;
    const bDot = b.name.startsWith('.') ? 1 : 0;
    if (aDot !== bDot) return aDot - bDot;
    return a.name.localeCompare(b.name);
  });

  const parent = path.dirname(resolved);
  return {
    currentPath: resolved,
    parentPath: parent !== resolved ? parent : null,
    homePath,
    hasGitignore,
    hasGit,
    directories,
  };
}

export async function scanLocalFolderForUpload(
  rawPath: string
): Promise<LocalFolderScanResult> {
  const resolvedPath = await assertLocalDirectory(rawPath);
  const folderLabel = path.basename(resolvedPath) || 'local-project';
  const scanned = await scanFolderWithGitignoreStats(resolvedPath);
  const files = Object.entries(scanned.files).map(([rel, content]) => ({
    fileName: path.posix.basename(rel),
    relativePath: `${folderLabel}/${rel}`,
    content,
  }));

  return {
    folderLabel,
    resolvedPath,
    files,
    skippedCount: scanned.skippedCount,
    gitignoreSkippedCount: scanned.gitignoreSkippedCount,
    ignoredDirsSkippedCount: scanned.ignoredDirsSkippedCount,
    binarySkippedCount: scanned.binarySkippedCount,
    totalBytes: scanned.totalBytes,
  };
}

export function parseGitRawDiffToFiles(rawDiff: string): DiffFile[] {
  if (!rawDiff.trim()) return [];
  const fileSections = rawDiff.split(/^diff --git /m).filter((s) => s.trim().length > 0);
  const diffFiles: DiffFile[] = [];

  for (const section of fileSections) {
    const lines = section.split('\n');
    const headerLine = lines[0] || '';
    const headerMatch = headerLine.match(/^a\/(.+?)\s+b\/(.+)$/);

    let oldPath = headerMatch ? headerMatch[1] : '';
    let newPath = headerMatch ? headerMatch[2] : '';

    let status: DiffFile['status'] = 'modified';
    let hunkStartIndex = -1;

    for (let i = 1; i < lines.length; i += 1) {
      const l = lines[i];
      if (l.startsWith('new file mode')) status = 'added';
      else if (l.startsWith('deleted file mode')) status = 'removed';
      else if (l.startsWith('rename from ')) {
        status = 'renamed';
        oldPath = l.slice('rename from '.length).trim();
      } else if (l.startsWith('rename to ')) {
        newPath = l.slice('rename to '.length).trim();
      } else if (l.startsWith('--- ')) {
        const p = l.slice(4).trim();
        if (p !== '/dev/null' && p.startsWith('a/')) oldPath = p.slice(2);
      } else if (l.startsWith('+++ ')) {
        const p = l.slice(4).trim();
        if (p !== '/dev/null' && p.startsWith('b/')) newPath = p.slice(2);
      } else if (l.startsWith('@@ ')) {
        hunkStartIndex = i;
        break;
      }
    }

    const patch = hunkStartIndex >= 0 ? lines.slice(hunkStartIndex).join('\n') : '';
    const parsedPatch = parseUnifiedPatch(patch);
    const filename = newPath || oldPath || 'unknown';

    diffFiles.push({
      filename,
      previousFilename: status === 'renamed' && oldPath ? oldPath : undefined,
      status,
      additions: parsedPatch.additions,
      deletions: parsedPatch.deletions,
      patch,
      hunks: parsedPatch.hunks,
    });
  }

  return diffFiles;
}

interface LineDiffOp {
  type: 'equal' | 'add' | 'del';
  oldLineNumber: number | null;
  newLineNumber: number | null;
  content: string;
}

function computeMiddleOpsLcs(
  oldLines: string[],
  newLines: string[],
  oldOffset: number,
  newOffset: number,
  m: number,
  n: number
): LineDiffOp[] {
  const cols = n + 1;
  const dp = new Int32Array((m + 1) * cols);

  for (let i = m - 1; i >= 0; i -= 1) {
    const row = i * cols;
    const nextRow = (i + 1) * cols;
    const oldLine = oldLines[oldOffset + i];
    for (let j = n - 1; j >= 0; j -= 1) {
      if (oldLine === newLines[newOffset + j]) {
        dp[row + j] = dp[nextRow + j + 1] + 1;
      } else {
        const down = dp[nextRow + j];
        const right = dp[row + j + 1];
        dp[row + j] = down >= right ? down : right;
      }
    }
  }

  const ops: LineDiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldLines[oldOffset + i] === newLines[newOffset + j]) {
      ops.push({
        type: 'equal',
        oldLineNumber: oldOffset + i + 1,
        newLineNumber: newOffset + j + 1,
        content: newLines[newOffset + j],
      });
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
      ops.push({
        type: 'del',
        oldLineNumber: oldOffset + i + 1,
        newLineNumber: null,
        content: oldLines[oldOffset + i],
      });
      i += 1;
    } else {
      ops.push({
        type: 'add',
        oldLineNumber: null,
        newLineNumber: newOffset + j + 1,
        content: newLines[newOffset + j],
      });
      j += 1;
    }
  }
  while (i < m) {
    ops.push({
      type: 'del',
      oldLineNumber: oldOffset + i + 1,
      newLineNumber: null,
      content: oldLines[oldOffset + i],
    });
    i += 1;
  }
  while (j < n) {
    ops.push({
      type: 'add',
      oldLineNumber: null,
      newLineNumber: newOffset + j + 1,
      content: newLines[newOffset + j],
    });
    j += 1;
  }
  return ops;
}

function computeMiddleOpsMyers(
  oldLines: string[],
  newLines: string[],
  oldOffset: number,
  newOffset: number,
  n: number,
  m: number
): LineDiffOp[] | null {
  const maxD = Math.min(n + m, 1000);
  const offset = maxD;
  const v = new Int32Array(2 * maxD + 1);
  const trace: Int32Array[] = [];

  for (let d = 0; d <= maxD; d += 1) {
    trace.push(v.slice(offset - d, offset + d + 1));
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1];
      } else {
        x = v[offset + k - 1] + 1;
      }
      let y = x - k;
      while (x < n && y < m && oldLines[oldOffset + x] === newLines[newOffset + y]) {
        x += 1;
        y += 1;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        const revOps: LineDiffOp[] = [];
        let curX = n;
        let curY = m;
        for (let step = d; step > 0; step -= 1) {
          const prevV = trace[step];
          const stepK = curX - curY;
          let prevK: number;
          if (
            stepK === -step ||
            (stepK !== step && prevV[step + stepK - 1] < prevV[step + stepK + 1])
          ) {
            prevK = stepK + 1;
          } else {
            prevK = stepK - 1;
          }
          const prevX = prevV[step + prevK];
          const prevY = prevX - prevK;
          while (curX > prevX && curY > prevY) {
            curX -= 1;
            curY -= 1;
            revOps.push({
              type: 'equal',
              oldLineNumber: oldOffset + curX + 1,
              newLineNumber: newOffset + curY + 1,
              content: newLines[newOffset + curY],
            });
          }
          if (curX > prevX) {
            curX -= 1;
            revOps.push({
              type: 'del',
              oldLineNumber: oldOffset + curX + 1,
              newLineNumber: null,
              content: oldLines[oldOffset + curX],
            });
          } else if (curY > prevY) {
            curY -= 1;
            revOps.push({
              type: 'add',
              oldLineNumber: null,
              newLineNumber: newOffset + curY + 1,
              content: newLines[newOffset + curY],
            });
          }
        }
        while (curX > 0 && curY > 0) {
          curX -= 1;
          curY -= 1;
          revOps.push({
            type: 'equal',
            oldLineNumber: oldOffset + curX + 1,
            newLineNumber: newOffset + curY + 1,
            content: newLines[newOffset + curY],
          });
        }
        revOps.reverse();
        return revOps;
      }
    }
  }
  return null;
}

function buildTextFileDiff(
  filename: string,
  oldText: string | undefined,
  newText: string | undefined
): DiffFile | null {
  if (oldText === newText) return null;

  if (oldText === undefined && newText !== undefined) {
    const newLines = newText.split(/\r?\n/);
    const diffLines: DiffLine[] = newLines.map((content, idx) => ({
      type: 'add',
      oldLineNumber: null,
      newLineNumber: idx + 1,
      content,
    }));
    const header = `@@ -0,0 +1,${newLines.length} @@`;
    const patch = [header, ...newLines.map((l) => `+${l}`)].join('\n');
    return {
      filename,
      status: 'added',
      additions: newLines.length,
      deletions: 0,
      patch,
      hunks: [
        {
          header,
          oldStart: 0,
          oldLines: 0,
          newStart: 1,
          newLines: newLines.length,
          lines: diffLines,
        },
      ],
    };
  }

  if (oldText !== undefined && newText === undefined) {
    const oldLines = oldText.split(/\r?\n/);
    const diffLines: DiffLine[] = oldLines.map((content, idx) => ({
      type: 'del',
      oldLineNumber: idx + 1,
      newLineNumber: null,
      content,
    }));
    const header = `@@ -1,${oldLines.length} +0,0 @@`;
    const patch = [header, ...oldLines.map((l) => `-${l}`)].join('\n');
    return {
      filename,
      status: 'removed',
      additions: 0,
      deletions: oldLines.length,
      patch,
      hunks: [
        {
          header,
          oldStart: 1,
          oldLines: oldLines.length,
          newStart: 0,
          newLines: 0,
          lines: diffLines,
        },
      ],
    };
  }

  // Modified file: compute minimal line-level diff hunks (never mark unchanged middle lines as changed)
  const oldLines = (oldText || '').split(/\r?\n/);
  const newLines = (newText || '').split(/\r?\n/);
  let start = 0;
  while (
    start < oldLines.length &&
    start < newLines.length &&
    oldLines[start] === newLines[start]
  ) {
    start += 1;
  }

  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (oldEnd >= start && newEnd >= start && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  if (start > oldEnd && start > newEnd) {
    return null;
  }

  const allOps: LineDiffOp[] = [];
  for (let i = 0; i < start; i += 1) {
    allOps.push({
      type: 'equal',
      oldLineNumber: i + 1,
      newLineNumber: i + 1,
      content: newLines[i],
    });
  }

  const midOldLen = oldEnd - start + 1;
  const midNewLen = newEnd - start + 1;
  let middleOps: LineDiffOp[] | null = null;
  if (midOldLen * midNewLen <= 500_000) {
    middleOps = computeMiddleOpsLcs(oldLines, newLines, start, start, midOldLen, midNewLen);
  } else {
    middleOps = computeMiddleOpsMyers(oldLines, newLines, start, start, midOldLen, midNewLen);
  }

  if (middleOps) {
    allOps.push(...middleOps);
  } else {
    for (let i = start; i <= oldEnd; i += 1) {
      allOps.push({
        type: 'del',
        oldLineNumber: i + 1,
        newLineNumber: null,
        content: oldLines[i],
      });
    }
    for (let j = start; j <= newEnd; j += 1) {
      allOps.push({
        type: 'add',
        oldLineNumber: null,
        newLineNumber: j + 1,
        content: newLines[j],
      });
    }
  }

  for (let i = oldEnd + 1, j = newEnd + 1; i < oldLines.length && j < newLines.length; i += 1, j += 1) {
    allOps.push({
      type: 'equal',
      oldLineNumber: i + 1,
      newLineNumber: j + 1,
      content: newLines[j],
    });
  }

  const changeIndices: number[] = [];
  for (let idx = 0; idx < allOps.length; idx += 1) {
    if (allOps[idx].type !== 'equal') {
      changeIndices.push(idx);
    }
  }
  if (changeIndices.length === 0) return null;

  const CONTEXT_LINES = 3;
  const hunkGroups: Array<{ startIdx: number; endIdx: number }> = [];
  let groupStart = changeIndices[0];
  let groupEnd = changeIndices[0];

  for (let idx = 1; idx < changeIndices.length; idx += 1) {
    const nextChange = changeIndices[idx];
    if (nextChange - groupEnd <= CONTEXT_LINES * 2 + 1) {
      groupEnd = nextChange;
    } else {
      hunkGroups.push({ startIdx: groupStart, endIdx: groupEnd });
      groupStart = nextChange;
      groupEnd = nextChange;
    }
  }
  hunkGroups.push({ startIdx: groupStart, endIdx: groupEnd });

  const hunks: DiffHunk[] = [];
  const patchChunks: string[] = [];
  let additions = 0;
  let deletions = 0;

  for (const group of hunkGroups) {
    const sliceStart = Math.max(0, group.startIdx - CONTEXT_LINES);
    const sliceEnd = Math.min(allOps.length - 1, group.endIdx + CONTEXT_LINES);
    const hunkLines: DiffLine[] = [];
    const patchLines: string[] = [];
    let oldCount = 0;
    let newCount = 0;
    let firstOldLine: number | null = null;
    let firstNewLine: number | null = null;

    for (let idx = sliceStart; idx <= sliceEnd; idx += 1) {
      const op = allOps[idx];
      if (op.type === 'equal') {
        if (firstOldLine === null) firstOldLine = op.oldLineNumber;
        if (firstNewLine === null) firstNewLine = op.newLineNumber;
        oldCount += 1;
        newCount += 1;
        hunkLines.push({
          type: 'context',
          oldLineNumber: op.oldLineNumber,
          newLineNumber: op.newLineNumber,
          content: op.content,
        });
        patchLines.push(` ${op.content}`);
      } else if (op.type === 'del') {
        if (firstOldLine === null) firstOldLine = op.oldLineNumber;
        oldCount += 1;
        deletions += 1;
        hunkLines.push({
          type: 'del',
          oldLineNumber: op.oldLineNumber,
          newLineNumber: null,
          content: op.content,
        });
        patchLines.push(`-${op.content}`);
      } else {
        if (firstNewLine === null) firstNewLine = op.newLineNumber;
        newCount += 1;
        additions += 1;
        hunkLines.push({
          type: 'add',
          oldLineNumber: null,
          newLineNumber: op.newLineNumber,
          content: op.content,
        });
        patchLines.push(`+${op.content}`);
      }
    }

    const oldStart = firstOldLine ?? 0;
    const newStart = firstNewLine ?? 0;
    const header = `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`;
    patchChunks.push([header, ...patchLines].join('\n'));
    hunks.push({
      header,
      oldStart,
      oldLines: oldCount,
      newStart,
      newLines: newCount,
      lines: hunkLines,
    });
  }

  return {
    filename,
    status: 'modified',
    additions,
    deletions,
    patch: patchChunks.join('\n'),
    hunks,
  };
}

export function buildFilesystemSnapshotComparison(
  previousFiles: Record<string, string> | null,
  currentFiles: Record<string, string>,
  label = 'filesystem',
  messageOverride?: string
): CommitComparisonData {
  const allPaths = Array.from(
    new Set([...Object.keys(previousFiles || {}), ...Object.keys(currentFiles)])
  ).sort();

  const diffFiles: DiffFile[] = [];
  for (const filePath of allPaths) {
    const oldContent = previousFiles ? previousFiles[filePath] : undefined;
    const newContent = currentFiles[filePath];
    const diff = buildTextFileDiff(filePath, oldContent, newContent);
    if (diff) diffFiles.push(diff);
  }

  const totalAdditions = diffFiles.reduce((s, f) => s + f.additions, 0);
  const totalDeletions = diffFiles.reduce((s, f) => s + f.deletions, 0);

  const hash = crypto
    .createHash('sha1')
    .update(
      JSON.stringify(
        Object.keys(currentFiles)
          .sort()
          .map((k) => [k, currentFiles[k]])
      )
    )
    .digest('hex');

  return {
    comparisonType: previousFiles ? 'branch_diff' : 'commit',
    branch: label,
    baseBranch: previousFiles ? 'previous-snapshot' : null,
    targetBranch: previousFiles ? 'current-folder' : null,
    commitsCount: 1,
    commitSha: hash,
    parentCommitSha: previousFiles ? 'snapshot' : null,
    commitMessage:
      messageOverride ||
      (previousFiles
        ? `Local folder snapshot diff (${diffFiles.length} file(s) changed)`
        : `Initial local folder scan (${Object.keys(currentFiles).length} file(s))`),
    commitAuthor: 'Local Filesystem',
    commitAuthorEmail: null,
    committedAt: new Date().toISOString(),
    compareUrl: null,
    files: diffFiles,
    totalAdditions,
    totalDeletions,
  };
}

export async function testLocalFolderConnection(
  folderPath: string
): Promise<LocalFolderInspection> {
  const resolvedPath = await assertLocalDirectory(folderPath);
  const folderName = path.basename(resolvedPath) || 'local-folder';
  const hasGit = await detectGitInFolder(resolvedPath);

  if (hasGit) {
    let defaultBranch = 'main';
    try {
      const head = (await runGit(resolvedPath, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
      if (head && head !== 'HEAD') defaultBranch = head;
    } catch {
      // ignore empty git repo
    }

    let branches: string[] = [];
    try {
      const out = await runGit(resolvedPath, [
        'for-each-ref',
        '--format=%(refname:short)',
        'refs/heads/',
      ]);
      branches = out
        .split(/\r?\n/)
        .map((b) => b.trim())
        .filter(Boolean);
    } catch {
      branches = [];
    }
    if (branches.length === 0 && defaultBranch) {
      branches = [defaultBranch];
    }

    return {
      ok: true,
      resolvedPath,
      folderName,
      hasGit: true,
      defaultBranch,
      branches,
      fileCount: 0,
      scopeSummary: `Local Git Folder (${branches.length} branch${branches.length === 1 ? '' : 'es'})`,
    };
  }

  const files = await collectFolderTextFiles(resolvedPath);
  const fileCount = Object.keys(files).length;

  return {
    ok: true,
    resolvedPath,
    folderName,
    hasGit: false,
    defaultBranch: 'filesystem',
    branches: ['filesystem'],
    fileCount,
    scopeSummary: `Local Non-Git Folder (${fileCount} scannable file${fileCount === 1 ? '' : 's'})`,
  };
}

export async function fetchLocalBranches(repo: RepositoryRecord): Promise<string[]> {
  const info = await testLocalFolderConnection(repo.url);
  return info.branches;
}

export async function fetchLocalLatestComparison(
  repo: RepositoryRecord,
  branchOverride?: string
): Promise<{
  comparison: CommitComparisonData;
  nextSnapshotJson?: string;
  detectedHasGit: boolean;
}> {
  const folderPath = await assertLocalDirectory(repo.url);
  const hasGit = await detectGitInFolder(folderPath);

  if (hasGit) {
    const branch = branchOverride || repo.selectedBranch || repo.defaultBranch || 'HEAD';
    let logOut = '';
    try {
      logOut = await runGit(folderPath, [
        'log',
        '-n',
        '1',
        '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%s',
        branch,
      ]);
    } catch {
      // Git repo might have 0 commits yet — fallback to filesystem scan
      const currentFiles = await collectFolderTextFiles(folderPath);
      const prev = parseSnapshot(repo.localSnapshotJson);
      return {
        comparison: buildFilesystemSnapshotComparison(prev, currentFiles, branch),
        nextSnapshotJson: JSON.stringify(currentFiles),
        detectedHasGit: true,
      };
    }

    const parts = logOut.trim().split('\x1f');
    const commitSha = parts[0] || '';
    if (!commitSha) {
      const currentFiles = await collectFolderTextFiles(folderPath);
      const prev = parseSnapshot(repo.localSnapshotJson);
      return {
        comparison: buildFilesystemSnapshotComparison(prev, currentFiles, branch),
        nextSnapshotJson: JSON.stringify(currentFiles),
        detectedHasGit: true,
      };
    }

    const parentCommitSha = (parts[1] || '').split(/\s+/).filter(Boolean)[0] || null;
    const commitAuthor = parts[2] || 'Local Author';
    const commitAuthorEmail = parts[3] || null;
    const committedAt = parts[4] || new Date().toISOString();
    const commitMessage = parts[5] || `Local commit ${commitSha.slice(0, 7)}`;

    const rawDiff = parentCommitSha
      ? await runGit(folderPath, ['diff', '--unified=3', parentCommitSha, commitSha])
      : await runGit(folderPath, ['show', '--format=', '--unified=3', commitSha]);

    const files = parseGitRawDiffToFiles(rawDiff);
    const totalAdditions = files.reduce((s, f) => s + f.additions, 0);
    const totalDeletions = files.reduce((s, f) => s + f.deletions, 0);

    return {
      detectedHasGit: true,
      comparison: {
        comparisonType: 'commit',
        branch,
        commitSha,
        parentCommitSha,
        commitMessage,
        commitAuthor,
        commitAuthorEmail,
        committedAt,
        compareUrl: null,
        files,
        totalAdditions,
        totalDeletions,
      },
    };
  }

  // Non-Git local folder snapshot scan
  const currentFiles = await collectFolderTextFiles(folderPath);
  const prevSnapshot = parseSnapshot(repo.localSnapshotJson);
  const comparison = buildFilesystemSnapshotComparison(
    prevSnapshot,
    currentFiles,
    'filesystem'
  );

  return {
    detectedHasGit: false,
    comparison,
    nextSnapshotJson: JSON.stringify(currentFiles),
  };
}

export async function fetchLocalBranchComparison(
  repo: RepositoryRecord,
  baseBranch: string,
  targetBranch: string
): Promise<CommitComparisonData> {
  const folderPath = await assertLocalDirectory(repo.url);
  const base = baseBranch.trim();
  const target = targetBranch.trim();

  if (!base || !target) {
    throw new Error('Both base and compare targets are required.');
  }
  if (base === target) {
    throw new Error('Base branch/folder and compare branch/folder must be different.');
  }

  const hasGit = await detectGitInFolder(folderPath);

  if (hasGit) {
    const logOut = await runGit(folderPath, [
      'log',
      '--format=%H%x1f%an%x1f%aI%x1f%s',
      `${base}..${target}`,
    ]);
    const commits: BranchCommitSummary[] = logOut
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .map((line) => {
        const [sha, author, committedAt, message] = line.split('\x1f');
        return {
          sha: sha || '',
          author: author || 'Unknown',
          committedAt: committedAt || new Date().toISOString(),
          message: message || '',
        };
      });

    let rawDiff = '';
    try {
      rawDiff = await runGit(folderPath, ['diff', '--unified=3', `${base}...${target}`]);
    } catch {
      rawDiff = await runGit(folderPath, ['diff', '--unified=3', `${base}..${target}`]);
    }

    const files = parseGitRawDiffToFiles(rawDiff);
    const totalAdditions = files.reduce((s, f) => s + f.additions, 0);
    const totalDeletions = files.reduce((s, f) => s + f.deletions, 0);
    const headCommit = commits[0];

    return {
      comparisonType: 'branch_diff',
      branch: `${base} → ${target}`,
      baseBranch: base,
      targetBranch: target,
      commitsCount: commits.length,
      commits,
      diffStatus: commits.length === 0 && files.length === 0 ? 'identical' : 'ahead',
      aheadBy: commits.length,
      commitSha: headCommit?.sha || target,
      parentCommitSha: base,
      commitMessage:
        commits.length > 0
          ? `Local branch diff ${base} → ${target} (${commits.length} commit${
              commits.length === 1 ? '' : 's'
            })`
          : `Local branch diff ${base} → ${target} (no new commits ahead)`,
      commitAuthor: headCommit?.author || 'Local Git',
      commitAuthorEmail: null,
      committedAt: headCommit?.committedAt || new Date().toISOString(),
      compareUrl: null,
      files,
      totalAdditions,
      totalDeletions,
    };
  }

  // Non-Git folder comparison: compare current folder against either a second local folder path OR previous snapshot
  const currentFiles = await collectFolderTextFiles(folderPath);
  let baseFiles: Record<string, string> | null = null;
  let compareFiles: Record<string, string> = currentFiles;
  let msg = '';

  if (target !== 'filesystem' && target !== 'current-folder') {
    // Allow comparing current folder (base) against another folder path (target)
    const secondDir = await assertLocalDirectory(target);
    baseFiles = currentFiles;
    compareFiles = await collectFolderTextFiles(secondDir);
    msg = `Local folder diff ${path.basename(folderPath)} → ${path.basename(secondDir)}`;
  } else {
    const prevSnapshot = parseSnapshot(repo.localSnapshotJson);
    baseFiles = prevSnapshot || {};
    msg = prevSnapshot
      ? `Local folder snapshot diff (previous → current)`
      : `Initial local folder scan (${Object.keys(currentFiles).length} file(s))`;
  }

  const comparison = buildFilesystemSnapshotComparison(
    baseFiles,
    compareFiles,
    `${base} → ${target}`,
    msg
  );
  return {
    ...comparison,
    comparisonType: 'branch_diff',
    baseBranch: base,
    targetBranch: target,
  };
}

function parseSnapshot(raw: string): Record<string, string> | null {
  if (!raw || raw === 'null') return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveUploadedLocalWorkspace(
  workspaceKey: string,
  incomingFiles: Array<{ relativePath: string; content: string }>
): Promise<{ workspaceDir: string; writtenCount: number }> {
  const safeId =
    workspaceKey.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') ||
    crypto.randomUUID();
  const baseRoot = path.resolve(path.dirname(envConfig.dbPath), 'uploaded-repos');
  const workspaceDir = path.resolve(baseRoot, safeId);

  if (!workspaceDir.startsWith(baseRoot + path.sep)) {
    throw new Error('Invalid uploaded workspace identifier.');
  }

  // Strip shared leading folder prefix (e.g. "my-app/src/index.ts" -> "src/index.ts")
  const normalizedInputs = incomingFiles
    .map((f) => ({
      relativePath: String(f.relativePath || '')
        .replace(/\\/g, '/')
        .replace(/^\/+/, '')
        .trim(),
      content: typeof f.content === 'string' ? f.content : '',
    }))
    .filter((f) => Boolean(f.relativePath));

  const firstSegments = new Set(
    normalizedInputs
      .filter((f) => f.relativePath.includes('/'))
      .map((f) => f.relativePath.split('/')[0])
  );
  const stripRoot =
    firstSegments.size === 1 &&
    normalizedInputs.every((f) => f.relativePath.includes('/'));

  // Build normalized candidate list and extract any .gitignore files first
  const candidates: Array<{ rel: string; content: string }> = [];
  const gitignoreSources: Array<{ baseDir: string; content: string }> = [];

  for (const item of normalizedInputs) {
    if (item.relativePath.split('/').includes('..')) continue;
    let rel = stripRoot
      ? item.relativePath.slice(item.relativePath.indexOf('/') + 1)
      : item.relativePath;
    rel = path.posix.normalize(rel);
    if (!rel || rel === '.' || rel.startsWith('..')) continue;
    const segments = rel.split('/');
    if (segments.some((s) => s.toLowerCase() === ALWAYS_IGNORED_GIT_DIR)) continue;
    if (BINARY_EXT_PATTERN.test(rel)) continue;

    if (rel === '.gitignore' || rel.endsWith('/.gitignore')) {
      const slashIdx = rel.lastIndexOf('/');
      const baseDir = slashIdx > 0 ? rel.slice(0, slashIdx) : '';
      gitignoreSources.push({ baseDir, content: item.content });
    }
    candidates.push({ rel, content: item.content });
  }

  const hasGitignore = gitignoreSources.length > 0;
  const gitignoreMatcher = createGitignoreMatcher(gitignoreSources);

  await fs.rm(workspaceDir, { recursive: true, force: true });
  await fs.mkdir(workspaceDir, { recursive: true });

  let writtenCount = 0;
  let totalBytes = 0;

  for (const item of candidates) {
    if (writtenCount >= MAX_SCAN_FILES) break;
    const segments = item.rel.split('/');
    if (segments.some((s) => shouldSkipDefaultDir(s, hasGitignore))) continue;
    if (gitignoreMatcher.isIgnored(item.rel, false)) continue;

    const byteLen = Buffer.byteLength(item.content, 'utf8');
    if (byteLen > MAX_FILE_BYTES) continue;
    if (totalBytes + byteLen > MAX_SNAPSHOT_TOTAL_BYTES) break;

    const targetPath = path.resolve(workspaceDir, ...segments);
    if (!targetPath.startsWith(workspaceDir + path.sep)) continue;

    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, item.content, 'utf8');
    totalBytes += byteLen;
    writtenCount += 1;
  }

  if (writtenCount === 0) {
    throw new Error('No valid readable text/code files found in uploaded folder.');
  }

  return { workspaceDir, writtenCount };
}
