export interface UploadedMdPayload {
  fileName: string;
  relativePath: string;
  content: string;
}

export interface CollectedMdBatch {
  files: UploadedMdPayload[];
  skippedCount: number;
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

async function collectBatchFromFiles(
  candidates: File[],
  mode: 'markdown' | 'project'
): Promise<CollectedMdBatch> {
  const files: UploadedMdPayload[] = [];
  let skippedCount = 0;
  let folderLabel: string | undefined;
  const maxFiles = mode === 'markdown' ? 100 : 300;
  const maxFileBytes = mode === 'markdown' ? 200 * 1024 : 120 * 1024;
  let totalBytes = 0;
  const maxTotalBytes = 4 * 1024 * 1024;

  for (const file of candidates) {
    if (files.length >= maxFiles) {
      skippedCount += 1;
      continue;
    }

    const rel =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;

    if (!folderLabel && rel.includes('/')) {
      folderLabel = rel.split('/')[0];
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

  return { files, skippedCount, folderLabel };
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
