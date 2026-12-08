import { Router, Request, Response } from 'express';
import {
  createCodingStandard,
  deleteCodingStandard,
  getCodingStandardById,
  listCodingStandards,
  updateCodingStandard,
} from '../db/database.js';
import {
  extractMarkdownRules,
  SUPPORTED_LANGUAGES,
} from '../services/markdownStandardParser.js';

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
