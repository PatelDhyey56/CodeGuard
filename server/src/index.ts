import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'node:path';
import fs from 'node:fs';
import envConfig from './config/env.js';
import { closeDb, getDb } from './db/database.js';
import dashboardRoutes from './routes/dashboard.js';
import repositoriesRoutes from './routes/repositories.js';
import reviewsRoutes from './routes/reviews.js';
import slackRoutes from './routes/slack.js';
import oauthRoutes from './routes/oauth.js';
import webhooksRoutes from './routes/webhooks.js';
import settingsRoutes from './routes/settings.js';
import standardsRoutes from './routes/standards.js';
import authRoutes from './routes/auth.js';
import gitCredentialsRoutes from './routes/gitCredentials.js';
import { requireAuth } from './middleware/auth.js';
import { startAutoReviewScheduler, stopAutoReviewScheduler } from './services/scheduler.js';
import logger from './utils/logger.js';

const app = express();

app.use(
  helmet({
    contentSecurityPolicy: false,
  })
);
app.use(
  cors({
    origin: [envConfig.appBaseUrl, 'http://localhost:5173', 'http://127.0.0.1:5173'],
    credentials: true,
  })
);
app.use(express.json({ limit: '15mb' }));

// Ensure SQLite initialized
getDb();

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'CodeGuard AI Backend',
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/dashboard', requireAuth, dashboardRoutes);
app.use('/api/repositories', requireAuth, repositoriesRoutes);
app.use('/api/reviews', requireAuth, reviewsRoutes);
app.use('/api/slack', requireAuth, slackRoutes);
app.use('/api/oauth', oauthRoutes);
app.use('/api/webhooks', webhooksRoutes);
app.use('/api/settings', requireAuth, settingsRoutes);
app.use('/api/standards', requireAuth, standardsRoutes);
app.use('/api/git-credentials', requireAuth, gitCredentialsRoutes);

// Serve built client in production if present
const clientDist = path.resolve(process.cwd(), '../client/dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

const server = app.listen(envConfig.port, () => {
  logger.info(`CodeGuard AI API listening on http://localhost:${envConfig.port}`);
  startAutoReviewScheduler();
});

function shutdown(): void {
  logger.info('Shutting down gracefully...');
  stopAutoReviewScheduler();
  closeDb();
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
