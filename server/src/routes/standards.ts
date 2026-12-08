import { Router, Request, Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth.js';
import {
  createCodingStandard,
  deleteCodingStandard,
  getCodingStandardById,
  listCodingStandards,
  updateCodingStandard,
} from '../db/database.js';
import {
  bundleMarkdownFolderStandard,
  extractMarkdownRules,
  guessLanguageFromMarkdown,
  isIgnoredMarkdownRelativePath,
  scanMarkdownFolder,
  SUPPORTED_LANGUAGES,
} from '../services/markdownStandardParser.js';
import { reviewAllRepositoriesWithStandards } from '../services/reviewOrchestrator.js';
import { generateAiCodingStandard, SUGGESTED_LANGUAGE_PROFILES } from '../services/mdGenerator.js';
import { AiProviderType, StandardSelectionMode } from '../types/index.js';

const router = Router();

router.get('/', (req: Request, res: Response) => {
  try {
    const language = req.query.language ? String(req.query.language) : undefined;
    const standards = listCodingStandards(language);
    res.json({
      standards,
      languages: SUPPORTED_LANGUAGES,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to list coding standards.',
    });
  }
});

router.get('/suggested-profiles', (_req: Request, res: Response) => {
  res.json({ profiles: SUGGESTED_LANGUAGE_PROFILES });
});

router.post('/generate-ai', async (req: Request, res: Response) => {
  try {
    const language = req.body?.language ? String(req.body.language).trim() : '';
    if (!language) {
      res.status(400).json({ error: 'language is required to generate an AI coding standard.' });
      return;
    }

    const result = await generateAiCodingStandard({
      language,
      title: req.body?.title ? String(req.body.title) : undefined,
      fileName: req.body?.fileName ? String(req.body.fileName) : undefined,
      focus: req.body?.focus ? String(req.body.focus) : undefined,
      saveImmediately:
        req.body?.saveImmediately !== undefined ? Boolean(req.body.saveImmediately) : true,
      targetStandardId: req.body?.targetStandardId ? String(req.body.targetStandardId) : undefined,
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to generate AI coding standard.',
    });
  }
});

router.post('/upload-files', (req: Request, res: Response) => {
  try {
    const rawFiles = Array.isArray(req.body?.files)
      ? (req.body.files as Array<{
          fileName?: string;
          relativePath?: string;
          content?: string;
        }>)
      : [];

    if (rawFiles.length === 0) {
      res.status(400).json({ error: 'At least one .md file must be provided for upload.' });
      return;
    }

    const isDefault = req.body?.isDefault !== undefined ? Boolean(req.body.isDefault) : true;
    const folderLabel = req.body?.folderLabel ? String(req.body.folderLabel).trim() : '';
    const bundleAsFolder =
      req.body?.bundleAsFolder !== undefined
        ? Boolean(req.body.bundleAsFolder)
        : Boolean(folderLabel);

    const existing = listCodingStandards();
    const validItems: Array<{
      normalizedPath: string;
      baseName: string;
      content: string;
    }> = [];
    let skippedCount = 0;

    for (const item of rawFiles.slice(0, 100)) {
      const normalizedPath = (item.relativePath || item.fileName || '')
        .replace(/\\/g, '/')
        .replace(/^\/+/, '')
        .trim();
      const content = typeof item.content === 'string' ? item.content : '';

      if (
        !normalizedPath ||
        !/\.(md|markdown|txt)$/i.test(normalizedPath) ||
        isIgnoredMarkdownRelativePath(normalizedPath) ||
        !content.trim() ||
        content.length > 200 * 1024
      ) {
        skippedCount += 1;
        continue;
      }

      const baseName = normalizedPath.split('/').pop() || normalizedPath;
      validItems.push({ normalizedPath, baseName, content });
    }

    if (validItems.length === 0) {
      res.status(400).json({
        error:
          'No valid non-empty .md/.markdown/.txt files were found (ignored node_modules/.git/dist/build or empty files).',
      });
      return;
    }

    const saved: ReturnType<typeof createCodingStandard>[] = [];
    let createdCount = 0;
    let updatedCount = 0;

    if (bundleAsFolder) {
      const resolvedFolderName =
        folderLabel ||
        (validItems[0].normalizedPath.includes('/')
          ? validItems[0].normalizedPath.split('/')[0]
          : 'uploaded-md-folder');

      const bundle = bundleMarkdownFolderStandard({
        folderName: resolvedFolderName,
        files: validItems.map((v) => ({
          relativePath: v.normalizedPath,
          content: v.content,
        })),
      });

      // Remove any older split individual records previously uploaded from this same folder name
      for (const prev of existing) {
        if (
          prev.fileName.toLowerCase().startsWith(`${resolvedFolderName.toLowerCase()}/`) &&
          prev.fileName.toLowerCase() !== bundle.fileName.toLowerCase()
        ) {
          deleteCodingStandard(prev.id);
        }
      }

      const match = existing.find(
        (e) => e.fileName.toLowerCase() === bundle.fileName.toLowerCase()
      );
      if (match) {
        const updated = updateCodingStandard(match.id, {
          title: bundle.title,
          fileName: bundle.fileName,
          language: bundle.language,
          description: bundle.description,
          content: bundle.content,
          isDefault,
          extractedRulesCount: bundle.extractedRulesCount,
        });
        if (updated) {
          saved.push(updated);
          updatedCount = 1;
        }
      } else {
        const created = createCodingStandard({
          title: bundle.title,
          fileName: bundle.fileName,
          language: bundle.language,
          description: bundle.description,
          content: bundle.content,
          isDefault,
          extractedRulesCount: bundle.extractedRulesCount,
        });
        saved.push(created);
        createdCount = 1;
      }
    } else {
      for (const item of validItems) {
        const headingMatch = item.content.match(/^#\s+(.+)$/m);
        const cleanTitle = (
          headingMatch?.[1]?.trim() ||
          item.baseName.replace(/\.(md|markdown|txt)$/i, '')
        ).slice(0, 140);
        const language = guessLanguageFromMarkdown(item.normalizedPath, item.content);
        const rules = extractMarkdownRules(item.content, language, cleanTitle);
        const description = `Uploaded from ${item.normalizedPath}`;

        const match = existing.find(
          (e) =>
            e.fileName.toLowerCase() === item.normalizedPath.toLowerCase() ||
            e.fileName.toLowerCase() === item.baseName.toLowerCase()
        );

        if (match) {
          const updated = updateCodingStandard(match.id, {
            title: cleanTitle,
            fileName: item.normalizedPath,
            language,
            description,
            content: item.content,
            isDefault,
            extractedRulesCount: rules.length,
          });
          if (updated) {
            saved.push(updated);
            updatedCount += 1;
          }
        } else {
          const created = createCodingStandard({
            title: cleanTitle,
            fileName: item.normalizedPath,
            language,
            description,
            content: item.content,
            isDefault,
            extractedRulesCount: rules.length,
          });
          existing.push(created);
          saved.push(created);
          createdCount += 1;
        }
      }
    }

    res.json({
      uploadedCount: saved.length,
      createdCount,
      updatedCount,
      skippedCount,
      bundledFolder: bundleAsFolder,
      fileCountInFolder: bundleAsFolder ? validItems.length : undefined,
      standards: saved,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to upload .md files.',
    });
  }
});

router.post('/scan-folder', async (req: Request, res: Response) => {
  try {
    const folderPath = req.body?.folderPath ? String(req.body.folderPath) : '';
    const scanned = await scanMarkdownFolder(folderPath);
    const folderName = scanned.resolvedPath.split(/[\\/]/).filter(Boolean).pop() || 'md-folder';
    const bundle = bundleMarkdownFolderStandard({
      folderName,
      files: scanned.standards.map((s) => ({
        relativePath: s.fileName,
        content: s.content,
      })),
    });
    const ts = new Date().toISOString();
    res.json({
      resolvedPath: scanned.resolvedPath,
      standards: scanned.standards,
      bundledFolderStandard: {
        id: `folder-bundle:${scanned.resolvedPath}`,
        title: bundle.title,
        fileName: bundle.fileName,
        language: bundle.language,
        description: bundle.description,
        content: bundle.content,
        isDefault: false,
        extractedRulesCount: bundle.extractedRulesCount,
        createdAt: ts,
        updatedAt: ts,
      },
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to scan .md folder.',
    });
  }
});

router.post('/import-folder', async (req: Request, res: Response) => {
  try {
    const folderPath = req.body?.folderPath ? String(req.body.folderPath) : '';
    const isDefault = req.body?.isDefault !== undefined ? Boolean(req.body.isDefault) : true;
    const scanned = await scanMarkdownFolder(folderPath);
    const folderName = scanned.resolvedPath.split(/[\\/]/).filter(Boolean).pop() || 'md-folder';
    const bundle = bundleMarkdownFolderStandard({
      folderName,
      files: scanned.standards.map((s) => ({
        relativePath: s.fileName,
        content: s.content,
      })),
    });

    const existing = listCodingStandards();
    const match = existing.find(
      (e) => e.fileName.toLowerCase() === bundle.fileName.toLowerCase()
    );
    const saved = match
      ? updateCodingStandard(match.id, {
          title: bundle.title,
          fileName: bundle.fileName,
          language: bundle.language,
          content: bundle.content,
          description: bundle.description,
          isDefault,
          extractedRulesCount: bundle.extractedRulesCount,
        })
      : createCodingStandard({
          title: bundle.title,
          fileName: bundle.fileName,
          language: bundle.language,
          description: bundle.description,
          content: bundle.content,
          isDefault,
          extractedRulesCount: bundle.extractedRulesCount,
        });

    res.json({
      resolvedPath: scanned.resolvedPath,
      importedCount: saved ? 1 : 0,
      fileCountInFolder: bundle.fileCount,
      standards: saved ? [saved] : [],
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to import .md folder.',
    });
  }
});

router.post('/review-all-repos', async (req: Request, res: Response) => {
  try {
    const {
      standardMode,
      standardId,
      standardIds,
      mdFolderPath,
      aiProvider,
      aiModel,
    } = req.body as {
      standardMode?: StandardSelectionMode;
      standardId?: string;
      standardIds?: string[];
      mdFolderPath?: string;
      aiProvider?: AiProviderType;
      aiModel?: string;
    };

    const resolvedIds = Array.isArray(standardIds)
      ? standardIds
      : standardId
      ? [standardId]
      : undefined;

    const result = await reviewAllRepositoriesWithStandards({
      standardMode: standardMode || 'default',
      standardIds: resolvedIds,
      mdFolderPath,
      aiProvider,
      aiModel,
      viewerUserId: (req as AuthenticatedRequest).authUser?.id,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : 'Failed to review repositories with .md standards.',
    });
  }
});

router.get('/:id', (req: Request, res: Response) => {
  try {
    const standard = getCodingStandardById(String(req.params.id));
    if (!standard) {
      res.status(404).json({ error: 'Coding standard not found.' });
      return;
    }
    const rules = extractMarkdownRules(
      standard.content,
      standard.language,
      standard.title
    ).map((r) => ({
      id: r.id,
      title: r.title,
      description: r.description,
      severity: r.severity,
      category: r.category,
      token: r.token,
    }));
    res.json({ standard, extractedRules: rules });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load coding standard.',
    });
  }
});

router.post('/', (req: Request, res: Response) => {
  try {
    const body = req.body as {
      title?: string;
      fileName?: string;
      language?: string;
      description?: string;
      content?: string;
      isDefault?: boolean;
    };

    if (!body.content || !body.content.trim()) {
      res.status(400).json({ error: 'Markdown content is required.' });
      return;
    }

    const rawFileName = (body.fileName || '').trim() || 'coding-standard.md';
    const fileName = rawFileName.toLowerCase().endsWith('.md')
      ? rawFileName
      : `${rawFileName}.md`;
    const title = (body.title || '').trim() || fileName.replace(/\.md$/i, '');
    const language = (body.language || '').trim() || 'general';
    const extractedRules = extractMarkdownRules(body.content, language, title);

    const created = createCodingStandard({
      title,
      fileName,
      language,
      description: body.description || '',
      content: body.content,
      isDefault: Boolean(body.isDefault),
      extractedRulesCount: extractedRules.length,
    });

    res.status(201).json({
      standard: created,
      extractedRulesCount: extractedRules.length,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to create coding standard.',
    });
  }
});

router.patch('/:id', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const existing = getCodingStandardById(id);
    if (!existing) {
      res.status(404).json({ error: 'Coding standard not found.' });
      return;
    }

    const body = req.body as {
      title?: string;
      fileName?: string;
      language?: string;
      description?: string;
      content?: string;
      isDefault?: boolean;
    };

    const nextTitle = body.title !== undefined ? body.title.trim() : existing.title;
    const nextLang = body.language !== undefined ? body.language.trim() : existing.language;
    const nextContent = body.content !== undefined ? body.content : existing.content;
    const nextFileName =
      body.fileName !== undefined
        ? body.fileName.trim().toLowerCase().endsWith('.md')
          ? body.fileName.trim()
          : `${body.fileName.trim()}.md`
        : existing.fileName;

    const extractedRules = extractMarkdownRules(nextContent, nextLang, nextTitle);

    const updated = updateCodingStandard(id, {
      title: nextTitle,
      fileName: nextFileName,
      language: nextLang,
      description: body.description,
      content: nextContent,
      isDefault: body.isDefault,
      extractedRulesCount: extractedRules.length,
    });

    res.json({
      standard: updated,
      extractedRulesCount: extractedRules.length,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to update coding standard.',
    });
  }
});

router.delete('/:id', (req: Request, res: Response) => {
  try {
    const deleted = deleteCodingStandard(String(req.params.id));
    if (!deleted) {
      res.status(404).json({ error: 'Coding standard not found.' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to delete coding standard.',
    });
  }
});

export default router;
