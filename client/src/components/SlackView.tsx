import { useState } from 'react';
import { Bell, CheckCircle2, Eye, RefreshCw, Send, XCircle } from 'lucide-react';
import { api } from '../api/client';
import { PublicSettings, SeverityLevel, SlackLog } from '../types';
import { SlackStatusBadge, formatRelativeTime } from './Badges';

interface SlackViewProps {
  logs: SlackLog[];
  settings: PublicSettings | null;
  onRefresh: () => void;
  onInspectReview: (reviewId: string) => void;
}

export function SlackView({
  logs,
  settings,
  onRefresh,
  onInspectReview,
}: SlackViewProps) {
  const [webhookUrl, setWebhookUrl] = useState('');
  const [botToken, setBotToken] = useState('');
  const [channelName, setChannelName] = useState(
    settings?.slackChannelName || '#prod-code-alerts'
  );
  const [minSeverity, setMinSeverity] = useState<SeverityLevel>(
    settings?.slackMinSeverity || 'low'
  );
  const [enabledGlobal, setEnabledGlobal] = useState(
    settings?.slackEnabledGlobal ?? true
  );
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [previewPayload, setPreviewPayload] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function handleSaveSlack(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    try {
      await api.updateSettings({
        ...(webhookUrl.trim() ? { slackWebhookUrl: webhookUrl.trim() } : {}),
        ...(botToken.trim() ? { slackBotToken: botToken.trim() } : {}),
        slackChannelName: channelName.trim() || '#prod-code-alerts',
        slackMinSeverity: minSeverity,
        slackEnabledGlobal: enabledGlobal,
      });
      setWebhookUrl('');
      setBotToken('');
      setStatusMsg({ ok: true, text: 'Slack configuration saved securely.' });
      onRefresh();
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to save Slack settings.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleTestSlack() {
    setTesting(true);
    setStatusMsg(null);
    try {
      const { log } = await api.testSlack(channelName);
      setStatusMsg({
        ok: log.status === 'delivered',
        text:
          log.status === 'delivered'
            ? `Test message delivered to ${log.channel}!`
            : `Slack delivery failed: ${log.errorMessage || 'Unknown error'}`,
      });
      onRefresh();
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Slack test failed.',
      });
    } finally {
      setTesting(false);
    }
  }

  async function handleRetry(id: string) {
    setRetryingId(id);
    try {
      const { log } = await api.retrySlackLog(id);
      setStatusMsg({
        ok: log.status === 'delivered',
        text:
          log.status === 'delivered'
            ? `Notification retried and delivered to ${log.channel}`
            : `Retry failed: ${log.errorMessage || ''}`,
      });
      onRefresh();
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Retry failed.',
      });
    } finally {
      setRetryingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-4">
        <h1 className="text-xl font-bold text-white">Slack Integration & Delivery Logs</h1>
        <p className="text-sm text-slate-400">
          Configure automatic Slack reporting after every commit review and monitor delivery status or retry failed alerts.
        </p>
      </div>

      {statusMsg && (
        <div
          className={`p-3 rounded-xl text-xs border flex items-center gap-2 ${
            statusMsg.ok
              ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-300'
              : 'bg-rose-950/30 border-rose-500/40 text-rose-300'
          }`}
        >
          {statusMsg.ok ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <XCircle className="w-4 h-4 shrink-0" />
          )}
          {statusMsg.text}
        </div>
      )}

      {/* Slack Channel & Webhook Config */}
      <form
        onSubmit={handleSaveSlack}
        className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-white">Slack Channel Configuration</h2>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span
              className={`px-2 py-0.5 rounded border ${
                settings?.hasSlackWebhook || settings?.hasSlackBotToken
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
              }`}
            >
              {settings?.hasSlackWebhook
                ? `Webhook Configured (${settings.slackWebhookMasked})`
                : settings?.hasSlackBotToken
                ? 'Bot Token Configured'
                : 'No Webhook / Token Configured'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Slack Incoming Webhook URL
            </label>
            <input
              type="password"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder={
                settings?.hasSlackWebhook
                  ? 'Leave blank to keep existing webhook'
                  : 'https://hooks.slack.com/services/T.../B.../...'
              }
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Alternative: Slack Bot OAuth Token (xoxb-...)
            </label>
            <input
              type="password"
              value={botToken}
              onChange={(e) => setBotToken(e.target.value)}
              placeholder={
                settings?.hasSlackBotToken
                  ? 'Leave blank to keep existing bot token'
                  : 'xoxb-... (optional if webhook URL is set)'
              }
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Default Target Channel
            </label>
            <input
              type="text"
              value={channelName}
              onChange={(e) => setChannelName(e.target.value)}
              placeholder="#prod-code-alerts"
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Minimum Severity Threshold to Notify
            </label>
            <select
              value={minSeverity}
              onChange={(e) => setMinSeverity(e.target.value as SeverityLevel)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-indigo-500"
            >
              <option value="low">All Reviews (Low & Above / Clean Summaries)</option>
              <option value="medium">Medium, High & Critical</option>
              <option value="high">High & Critical Only</option>
              <option value="critical">Critical Only</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={enabledGlobal}
              onChange={(e) => setEnabledGlobal(e.target.checked)}
              className="rounded border-slate-700 bg-slate-900 text-indigo-600"
            />
            Enable automatic Slack notifications globally
          </label>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleTestSlack}
              disabled={testing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5 text-indigo-400" />
              {testing ? 'Sending Test...' : 'Send Test Message'}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Slack Config'}
            </button>
          </div>
        </div>
      </form>

      {/* Delivery Logs Table */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">
            Notification Delivery History ({logs.length})
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400 bg-slate-950/60">
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Channel</th>
                <th className="py-3 px-4">Repository / Commit</th>
                <th className="py-3 px-4">Method & HTTP</th>
                <th className="py-3 px-4">Details</th>
                <th className="py-3 px-4">Sent At</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 text-xs">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No Slack notifications sent yet.
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-800/30">
                    <td className="py-3 px-4">
                      <SlackStatusBadge status={log.status} />
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-200">{log.channel}</td>
                    <td className="py-3 px-4">
                      {log.reviewId ? (
                        <button
                          onClick={() => onInspectReview(log.reviewId!)}
                          className="text-indigo-300 hover:underline font-medium"
                        >
                          {log.repositoryName || 'Repository'}{' '}
                          {log.commitSha ? `(${log.commitSha.slice(0, 7)})` : ''}
                        </button>
                      ) : (
                        <span className="text-slate-400">Connection Test</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-300">
                      <span className="uppercase">{log.deliveryMethod}</span>
                      {log.httpStatus ? ` • HTTP ${log.httpStatus}` : ''}
                    </td>
                    <td className="py-3 px-4 max-w-xs truncate text-slate-400">
                      {log.errorMessage || log.responseBody || 'Delivered'}
                    </td>
                    <td className="py-3 px-4 text-slate-400">
                      {formatRelativeTime(log.sentAt)}
                    </td>
                    <td className="py-3 px-4 text-right space-x-2">
                      <button
                        onClick={() => setPreviewPayload(log.payloadJson)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                      >
                        <Eye className="w-3 h-3" /> Payload
                      </button>
                      {log.status === 'failed' && (
                        <button
                          onClick={() => handleRetry(log.id)}
                          disabled={retryingId === log.id}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${
                              retryingId === log.id ? 'animate-spin' : ''
                            }`}
                          />
                          Retry
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payload Preview Modal */}
      {previewPayload && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-2xl max-h-[80vh] flex flex-col">
            <div className="px-5 py-3 border-b border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Slack Block Kit Payload</h3>
              <button
                onClick={() => setPreviewPayload(null)}
                className="text-xs text-slate-400 hover:text-white"
              >
                Close
              </button>
            </div>
            <pre className="p-4 text-xs font-mono text-slate-200 overflow-auto">
              {previewPayload}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
