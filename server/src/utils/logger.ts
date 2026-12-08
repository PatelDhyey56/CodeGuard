function formatTimestamp(): string {
  return new Date().toISOString();
}

export const logger = {
  info(message: string, meta?: Record<string, unknown>): void {
    const extra = meta ? ` ${JSON.stringify(meta)}` : '';
    process.stdout.write(`[${formatTimestamp()}] [INFO] ${message}${extra}\n`);
  },
  warn(message: string, meta?: Record<string, unknown>): void {
    const extra = meta ? ` ${JSON.stringify(meta)}` : '';
    process.stdout.write(`[${formatTimestamp()}] [WARN] ${message}${extra}\n`);
  },
  error(message: string, err?: unknown): void {
    const detail = err instanceof Error ? err.message : err ? String(err) : '';
    process.stderr.write(`[${formatTimestamp()}] [ERROR] ${message}${detail ? ` - ${detail}` : ''}\n`);
  },
};

export default logger;
