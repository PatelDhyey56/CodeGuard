import dotenv from 'dotenv';
import path from 'node:path';
import fs from 'node:fs';

const rootEnvPath = path.resolve(process.cwd(), '../.env');
const localEnvPath = path.resolve(process.cwd(), '.env');

if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
} else if (fs.existsSync(localEnvPath)) {
  dotenv.config({ path: localEnvPath });
}

export interface EnvConfig {
  port: number;
  nodeEnv: string;
  appBaseUrl: string;
  apiBaseUrl: string;
  encryptionKey: string;
  dbPath: string;
  aiProvider: 'builtin' | 'openai' | 'gemini' | 'anthropic' | 'custom';
  aiApiKey: string;
  aiModel: string;
  aiBaseUrl: string;
  githubClientId: string;
  githubClientSecret: string;
  gitlabClientId: string;
  gitlabClientSecret: string;
  gitlabBaseUrl: string;
  slackWebhookUrl: string;
  slackBotToken: string;
  slackChannelName: string;
  pollIntervalSeconds: number;
}

const dataDir = path.resolve(process.cwd(), '../data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const envConfig: EnvConfig = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  appBaseUrl: process.env.APP_BASE_URL || 'http://localhost:5173',
  apiBaseUrl: process.env.API_BASE_URL || 'http://localhost:4000',
  encryptionKey: process.env.ENCRYPTION_KEY || 'codeguard-dev-default-32byte-key!',
  dbPath: process.env.DB_PATH || path.join(dataDir, 'code-checker.db'),
  aiProvider: (process.env.AI_PROVIDER as EnvConfig['aiProvider']) || 'builtin',
  aiApiKey: process.env.AI_API_KEY || '',
  aiModel: process.env.AI_MODEL || 'gpt-4o-mini',
  aiBaseUrl: process.env.AI_BASE_URL || '',
  githubClientId: process.env.GITHUB_CLIENT_ID || '',
  githubClientSecret: process.env.GITHUB_CLIENT_SECRET || '',
  gitlabClientId: process.env.GITLAB_CLIENT_ID || '',
  gitlabClientSecret: process.env.GITLAB_CLIENT_SECRET || '',
  gitlabBaseUrl: (process.env.GITLAB_BASE_URL || 'https://gitlab.com').replace(/\/+$/, ''),
  slackWebhookUrl: process.env.SLACK_WEBHOOK_URL || '',
  slackBotToken: process.env.SLACK_BOT_TOKEN || '',
  slackChannelName: process.env.SLACK_CHANNEL_NAME || '#prod-code-alerts',
  pollIntervalSeconds: Number(process.env.POLL_INTERVAL_SECONDS || 120),
};

export default envConfig;
