import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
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

const allowedOrigins = new Set([
  envConfig.appBaseUrl,
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

function isLocalNetworkOrigin(origin: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?$/i.test(
    origin
  );
}

function getLocalNetworkUrls(port: number): string[] {
  const interfaces = os.networkInterfaces();
  const urls: string[] = [];
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        urls.push(`http://${entry.address}:${port}`);
      }
    }
  }
  return urls;
}

app.use(
  helmet({
    contentSecurityPolicy: false,
  })
);
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.has(origin) || isLocalNetworkOrigin(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin ${origin} not allowed by CORS`));
    },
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

const server = app.listen(envConfig.port, '0.0.0.0', () => {
  const lanUrls = getLocalNetworkUrls(envConfig.port);
  logger.info(
    `CodeGuard AI API listening on http://localhost:${envConfig.port}${lanUrls.length > 0 ? ` (LAN: ${lanUrls.join(', ')})` : ''}`
  );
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
