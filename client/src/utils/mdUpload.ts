import { createGitignoreMatcher } from './gitignore';

export interface UploadedMdPayload {
  fileName: string;
  relativePath: string;
  content: string;
}

export interface CollectedMdBatch {
  files: UploadedMdPayload[];
  skippedCount: number;
  gitignoreSkippedCount?: number;
  ignoredDirsSkippedCount?: number;
  binarySkippedCount?: number;
  totalBytes?: number;
  folderLabel?: string;
}

interface GitignoreSource {
  baseDir: string;
  content: string;
}

const MARKDOWN_IGNORED_SEGMENTS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.nuxt',
  'coverage',
  '.cache',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  'vendor',
  '.turbo',
  '.svelte-kit',
]);

// Only .git metadata (plus node_modules fallback only when no .gitignore exists) is skipped by default;
// when .gitignore is present, every other directory/file follows .gitignore strictly like Git/GitHub.
const ALWAYS_IGNORED_GIT_DIR = '.git';

const BINARY_EXT_PATTERN =
  /\.(png|jpe?g|gif|webp|bmp|ico|svgz|pdf|zip|tar|gz|bz2|7z|rar|woff2?|ttf|eot|otf|mp3|mp4|wav|avi|mov|exe|dll|so|dylib|bin|db|db-shm|db-wal|sqlite|pyc|class|jar)$/i;

function hasPathSegment(nameOrPath: string, segmentLower: string): boolean {
  return nameOrPath
    .split(/[\\/]+/)
    .some((part) => part.toLowerCase() === segmentLower);
}

function isIgnoredMarkdownPath(nameOrPath: string): boolean {
  const parts = nameOrPath.split(/[\\/]+/).map((s) => s.toLowerCase());
  return parts.some((p) => MARKDOWN_IGNORED_SEGMENTS.has(p));
}

function isValidMarkdownName(nameOrPath: string): boolean {
  if (!/\.(md|markdown|txt)$/i.test(nameOrPath)) return false;
  return !isIgnoredMarkdownPath(nameOrPath);
}

function isValidProjectCodeFile(
  nameOrPath: string,
  hasGitignore: boolean
): boolean {
  if (BINARY_EXT_PATTERN.test(nameOrPath)) return false;
  if (hasPathSegment(nameOrPath, ALWAYS_IGNORED_GIT_DIR)) return false;
  if (!hasGitignore && hasPathSegment(nameOrPath, 'node_modules')) return false;
  return true;
}

function normalizeRelPath(file: File): string {
  return (
    (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
  )
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
}

async function buildGitignoreForCandidates(
  candidates: File[],
  mode: 'markdown' | 'project'
): Promise<{
  stripRoot: boolean;
  hasGitignore: boolean;
  isIgnored: (relPath: string) => boolean;
}> {
  if (mode !== 'project' || candidates.length === 0) {
    return { stripRoot: false, hasGitignore: false, isIgnored: () => false };
  }

  const relPaths = candidates.map(normalizeRelPath);
  const firstSegs = new Set(
    relPaths.filter((p) => p.includes('/')).map((p) => p.split('/')[0])
  );
  const stripRoot =
    firstSegs.size === 1 && relPaths.every((p) => p.includes('/'));

  const toRepoRel = (p: string) =>
    stripRoot && p.includes('/') ? p.slice(p.indexOf('/') + 1) : p;

  const sources: Array<{ baseDir: string; content: string }> = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const file = candidates[i];
    const rel = relPaths[i];
    if (hasPathSegment(rel, ALWAYS_IGNORED_GIT_DIR)) continue;
    if (file.name !== '.gitignore' && !rel.endsWith('/.gitignore')) continue;
    const repoRel = toRepoRel(rel);
    const slashIdx = repoRel.lastIndexOf('/');
    const baseDir = slashIdx > 0 ? repoRel.slice(0, slashIdx) : '';
    try {
      const content = await file.text();
      sources.push({ baseDir, content });
    } catch {
      // Ignore unreadable .gitignore
    }
  }

  if (sources.length === 0) {
    return { stripRoot, hasGitignore: false, isIgnored: () => false };
  }

  const matcher = createGitignoreMatcher(sources);
  return {
    stripRoot,
    hasGitignore: true,
    isIgnored: (relPath: string) => matcher.isIgnored(toRepoRel(relPath), false),
  };
}

interface DropScanStats {
  gitignoreSkippedCount: number;
  ignoredDirsSkippedCount: number;
  binarySkippedCount: number;
  hasGitignore: boolean;
}

async function collectBatchFromFiles(
  candidates: File[],
  mode: 'markdown' | 'project',
  dropStats?: DropScanStats,
  overrideFolderLabel?: string
): Promise<CollectedMdBatch> {
  const files: UploadedMdPayload[] = [];
  let skippedCount =
    (dropStats?.gitignoreSkippedCount || 0) + (dropStats?.binarySkippedCount || 0);
  let gitignoreSkippedCount = dropStats?.gitignoreSkippedCount || 0;
  let binarySkippedCount = dropStats?.binarySkippedCount || 0;
  let folderLabel = overrideFolderLabel;
  const maxFiles = mode === 'markdown' ? 100 : 1500;
  const maxFileBytes = mode === 'markdown' ? 200 * 1024 : 1024 * 1024;
  let totalBytes = 0;
  const maxTotalBytes = 10 * 1024 * 1024;

  const gitignore = await buildGitignoreForCandidates(candidates, mode);
  const hasGitignore = Boolean(dropStats?.hasGitignore || gitignore.hasGitignore);

  for (const file of candidates) {
    const rel = normalizeRelPath(file);
    if (!folderLabel && rel.includes('/')) {
      folderLabel = rel.split('/')[0];
    }

    if (mode === 'project' && gitignore.isIgnored(rel)) {
      skippedCount += 1;
      gitignoreSkippedCount += 1;
      continue;
    }

    if (files.length >= maxFiles) {
      skippedCount += 1;
      continue;
    }

    const matchesFilter =
      mode === 'markdown'
        ? isValidMarkdownName(rel)
        : isValidProjectCodeFile(rel, hasGitignore);

    if (!matchesFilter) {
      if (mode === 'project' && BINARY_EXT_PATTERN.test(rel)) {
        binarySkippedCount += 1;
      }
      skippedCount += 1;
      continue;
    }

    if (mode === 'markdown' && file.size === 0) {
      skippedCount += 1;
      continue;
    }

    if (file.size > maxFileBytes || totalBytes + file.size > maxTotalBytes) {
      skippedCount += 1;
      continue;
    }

    const content = await file.text();
    if ((mode === 'markdown' && !content.trim()) || content.includes('\u0000')) {
      if (mode === 'project' && content.includes('\u0000')) {
        binarySkippedCount += 1;
      }
      skippedCount += 1;
      continue;
    }

    totalBytes += file.size;
    files.push({
      fileName: file.name,
      relativePath: rel,
      content,
    });
  }

  return {
    files,
    skippedCount,
    gitignoreSkippedCount,
    ignoredDirsSkippedCount: dropStats?.ignoredDirsSkippedCount || 0,
    binarySkippedCount,
    totalBytes,
    folderLabel,
  };
}

export async function readSelectedMarkdownFiles(
  fileList: FileList
): Promise<CollectedMdBatch> {
  return collectBatchFromFiles(Array.from(fileList), 'markdown');
}

export async function readSelectedProjectFiles(
  fileList: FileList
): Promise<CollectedMdBatch> {
  return collectBatchFromFiles(Array.from(fileList), 'project');
}

interface DropEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (cb: (f: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => {
    readEntries: (cb: (entries: DropEntry[]) => void, err?: (e: unknown) => void) => void;
  };
}

async function readEntryFiles(
  entry: DropEntry,
  mode: 'markdown' | 'project',
  dropStats: DropScanStats,
  prefix = '',
  gitignoreSources: GitignoreSource[] = [],
  stripRootPrefix = false
): Promise<File[]> {
  if (entry.isFile && entry.file) {
    const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (mode === 'markdown') {
      if (!isValidMarkdownName(relPath)) return [];
    } else {
      if (hasPathSegment(relPath, ALWAYS_IGNORED_GIT_DIR)) return [];
      if (BINARY_EXT_PATTERN.test(relPath)) {
        dropStats.binarySkippedCount += 1;
        return [];
      }
      const repoRel =
        stripRootPrefix && relPath.includes('/')
          ? relPath.slice(relPath.indexOf('/') + 1)
          : relPath;
      if (gitignoreSources.length > 0) {
        const matcher = createGitignoreMatcher(gitignoreSources);
        if (matcher.isIgnored(repoRel, false)) {
          dropStats.gitignoreSkippedCount += 1;
          return [];
        }
      } else if (hasPathSegment(relPath, 'node_modules')) {
        return [];
      }
    }
    const file = await new Promise<File>((resolve, reject) => {
      entry.file!(resolve, reject);
    });
    Object.defineProperty(file, 'webkitRelativePath', {
      value: relPath,
      configurable: true,
    });
    return [file];
  }

  if (entry.isDirectory && entry.createReader) {
    const dirLower = entry.name.toLowerCase();
    if (mode === 'markdown') {
      if (MARKDOWN_IGNORED_SEGMENTS.has(dirLower)) return [];
    } else if (dirLower === ALWAYS_IGNORED_GIT_DIR) {
      dropStats.ignoredDirsSkippedCount += 1;
      return [];
    }

    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const repoDirRel =
      stripRootPrefix && nextPrefix.includes('/')
        ? nextPrefix.slice(nextPrefix.indexOf('/') + 1)
        : stripRootPrefix && prefix === ''
          ? ''
          : nextPrefix;

    if (mode === 'project' && repoDirRel) {
      if (gitignoreSources.length > 0) {
        const parentMatcher = createGitignoreMatcher(gitignoreSources);
        if (!parentMatcher.hasNegations && parentMatcher.isIgnored(repoDirRel, true)) {
          dropStats.gitignoreSkippedCount += 1;
          dropStats.ignoredDirsSkippedCount += 1;
          return [];
        }
      } else if (dirLower === 'node_modules') {
        dropStats.ignoredDirsSkippedCount += 1;
        return [];
      }
    }

    const reader = entry.createReader();
    const children: DropEntry[] = [];
    while (true) {
      const batch = await new Promise<DropEntry[]>((resolve, reject) => {
        reader.readEntries(resolve, reject);
      });
      if (!batch.length) break;
      children.push(...batch);
    }

    let activeSources = gitignoreSources;
    if (mode === 'project') {
      const giEntry = children.find((c) => c.isFile && c.name === '.gitignore' && c.file);
      if (giEntry && giEntry.file) {
        try {
          const giFile = await new Promise<File>((resolve, reject) => {
            giEntry.file!(resolve, reject);
          });
          const giContent = await giFile.text();
          dropStats.hasGitignore = true;
          activeSources = [...gitignoreSources, { baseDir: repoDirRel, content: giContent }];
        } catch {
          // Ignore unreadable .gitignore
        }
      }
    }

    const collected: File[] = [];
    for (const child of children) {
      const childFiles = await readEntryFiles(
        child,
        mode,
        dropStats,
        nextPrefix,
        activeSources,
        stripRootPrefix
      );
      collected.push(...childFiles);
    }
    return collected;
  }

  return [];
}

async function readDroppedItemsByMode(
  dataTransfer: DataTransfer,
  mode: 'markdown' | 'project'
): Promise<CollectedMdBatch> {
  const items = Array.from(dataTransfer.items || []);
  const collected: File[] = [];
  const dropStats: DropScanStats = {
    gitignoreSkippedCount: 0,
    ignoredDirsSkippedCount: 0,
    binarySkippedCount: 0,
    hasGitignore: false,
  };

  const entries: Array<{ item: DataTransferItem; entry: DropEntry | null }> = items.map(
    (item) => {
      const entryFn = (item as DataTransferItem & { webkitGetAsEntry?: () => DropEntry | null })
        .webkitGetAsEntry;
      return { item, entry: entryFn ? entryFn.call(item) : null };
    }
  );

  const singleRootDir =
    entries.length === 1 && Boolean(entries[0].entry?.isDirectory)
      ? entries[0].entry!.name
      : undefined;

  for (const { item, entry } of entries) {
    if (entry) {
      const entryFiles = await readEntryFiles(
        entry,
        mode,
        dropStats,
        '',
        [],
        Boolean(singleRootDir)
      );
      collected.push(...entryFiles);
    } else if (item.kind === 'file') {
      const f = item.getAsFile();
      if (f) collected.push(f);
    }
  }

  if (entries.every((e) => !e.entry) && dataTransfer.files.length > 0) {
    return collectBatchFromFiles(Array.from(dataTransfer.files), mode);
  }

  return collectBatchFromFiles(collected, mode, dropStats, singleRootDir);
}

export async function readDroppedMarkdownItems(
  dataTransfer: DataTransfer
): Promise<CollectedMdBatch> {
  return readDroppedItemsByMode(dataTransfer, 'markdown');
}

export async function readDroppedProjectItems(
  dataTransfer: DataTransfer
): Promise<CollectedMdBatch> {
  return readDroppedItemsByMode(dataTransfer, 'project');
}
