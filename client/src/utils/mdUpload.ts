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
  folderLabel?: string;
}

const IGNORED_SEGMENTS = new Set([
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

const BINARY_EXT_PATTERN =
  /\.(png|jpe?g|gif|webp|bmp|ico|svgz|pdf|zip|tar|gz|bz2|7z|rar|woff2?|ttf|eot|otf|mp3|mp4|wav|avi|mov|exe|dll|so|dylib|bin|db|db-shm|db-wal|sqlite|pyc|class|jar)$/i;

function isIgnoredPath(nameOrPath: string): boolean {
  const parts = nameOrPath.split(/[\\/]+/).map((s) => s.toLowerCase());
  return parts.some((p) => IGNORED_SEGMENTS.has(p));
}

function isValidMarkdownName(nameOrPath: string): boolean {
  if (!/\.(md|markdown|txt)$/i.test(nameOrPath)) return false;
  return !isIgnoredPath(nameOrPath);
}

function isValidProjectCodeFile(nameOrPath: string): boolean {
  if (BINARY_EXT_PATTERN.test(nameOrPath)) return false;
  return !isIgnoredPath(nameOrPath);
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
  isIgnored: (relPath: string) => boolean;
}> {
  if (mode !== 'project' || candidates.length === 0) {
    return { stripRoot: false, isIgnored: () => false };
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
    if (isIgnoredPath(rel)) continue;
    if (file.name !== '.gitignore' && !rel.endsWith('/.gitignore')) continue;
    const repoRel = toRepoRel(rel);
    const slashIdx = repoRel.lastIndexOf('/');
    const baseDir = slashIdx > 0 ? repoRel.slice(0, slashIdx) : '';
    try {
      const content = await file.text();
      if (content.trim()) {
        sources.push({ baseDir, content });
      }
    } catch {
      // Ignore unreadable .gitignore
    }
  }

  if (sources.length === 0) {
    return { stripRoot, isIgnored: () => false };
  }

  const matcher = createGitignoreMatcher(sources);
  return {
    stripRoot,
    isIgnored: (relPath: string) => matcher.isIgnored(toRepoRel(relPath), false),
  };
}

async function collectBatchFromFiles(
  candidates: File[],
  mode: 'markdown' | 'project'
): Promise<CollectedMdBatch> {
  const files: UploadedMdPayload[] = [];
  let skippedCount = 0;
  let gitignoreSkippedCount = 0;
  let folderLabel: string | undefined;
  const maxFiles = mode === 'markdown' ? 100 : 300;
  const maxFileBytes = mode === 'markdown' ? 200 * 1024 : 120 * 1024;
  let totalBytes = 0;
  const maxTotalBytes = 4 * 1024 * 1024;

  const gitignore = await buildGitignoreForCandidates(candidates, mode);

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
      mode === 'markdown' ? isValidMarkdownName(rel) : isValidProjectCodeFile(rel);

    if (!matchesFilter || file.size === 0 || file.size > maxFileBytes) {
      skippedCount += 1;
      continue;
    }

    if (totalBytes + file.size > maxTotalBytes) {
      skippedCount += 1;
      continue;
    }

    const content = await file.text();
    if (!content.trim() || content.includes('\u0000')) {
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

  return { files, skippedCount, gitignoreSkippedCount, folderLabel };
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
  prefix = ''
): Promise<File[]> {
  if (entry.isFile && entry.file) {
    const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
    const allowed =
      mode === 'markdown' ? isValidMarkdownName(relPath) : isValidProjectCodeFile(relPath);
    if (!allowed) return [];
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
    if (IGNORED_SEGMENTS.has(entry.name.toLowerCase())) return [];
    const reader = entry.createReader();
    const collected: File[] = [];
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;

    while (true) {
      const batch = await new Promise<DropEntry[]>((resolve, reject) => {
        reader.readEntries(resolve, reject);
      });
      if (!batch.length) break;
      for (const child of batch) {
        const childFiles = await readEntryFiles(child, mode, nextPrefix);
        collected.push(...childFiles);
      }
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

  for (const item of items) {
    const entryFn = (item as DataTransferItem & { webkitGetAsEntry?: () => DropEntry | null })
      .webkitGetAsEntry;
    const entry = entryFn ? entryFn.call(item) : null;
    if (entry) {
      const entryFiles = await readEntryFiles(entry, mode);
      collected.push(...entryFiles);
    } else if (item.kind === 'file') {
      const f = item.getAsFile();
      if (f) collected.push(f);
    }
  }

  if (collected.length === 0 && dataTransfer.files.length > 0) {
    return collectBatchFromFiles(Array.from(dataTransfer.files), mode);
  }

  return collectBatchFromFiles(collected, mode);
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
