import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  Bell,
  Calendar,
  CheckCircle2,
  Database,
  ExternalLink,
  FolderGit2,
  GitCommitHorizontal,
  Info,
  Plus,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTheme } from '../context/ThemeContext';
import { DashboardAnalytics, DateRangePreset } from '../types';
import {
  ProviderBadge,
  SeverityBadge,
  SlackStatusBadge,
  VerdictBadge,
  formatCategoryLabel,
  formatRelativeTime,
} from './Badges';

interface DashboardViewProps {
  analytics: DashboardAnalytics | null;
  loading: boolean;
  dateRange: DateRangePreset;
  customFrom: string;
  customTo: string;
  onDateRangeChange: (preset: DateRangePreset) => void;
  onCustomDateChange: (from: string, to: string) => void;
  onOpenOnboarding: () => void;
  onInspectReview: (reviewId: string) => void;
  onOpenRepoIssues?: (repositoryId: string) => void;
  onNavigateRepositories: () => void;
  onSeedSampleData: () => void;
  seeding: boolean;
}

const SEVERITY_COLORS = ['#f43f5e', '#f97316', '#f59e0b', '#38bdf8'];
const CATEGORY_COLORS = [
  '#818cf8',
  '#f43f5e',
  '#f97316',
  '#10b981',
  '#06b6d4',
  '#eab308',
  '#ec4899',
  '#64748b',
];

export function DashboardView({
  analytics,
  loading,
  dateRange,
  customFrom,
  customTo,
  onDateRangeChange,
  onCustomDateChange,
  onOpenOnboarding,
  onInspectReview,
  onOpenRepoIssues,
  onNavigateRepositories,
  onSeedSampleData,
  seeding,
}: DashboardViewProps) {
  const { theme } = useTheme();
  const chartTheme = theme.charts;
  const tooltipStyle = {
    backgroundColor: chartTheme.tooltipBg,
    border: `1px solid ${chartTheme.tooltipBorder}`,
    borderRadius: '10px',
    color: chartTheme.tooltipText,
    fontSize: '12px',
    boxShadow: '0 8px 24px -8px rgba(0,0,0,0.28)',
  };

  const presets: Array<{ id: DateRangePreset; label: string }> = [
    { id: 'today', label: 'Today' },
    { id: '7d', label: '7 Days' },
    { id: '30d', label: '30 Days' },
    { id: '90d', label: '90 Days' },
    { id: 'custom', label: 'Custom Range' },
  ];

  const kpis = analytics?.kpis;

  return (
    <div className="space-y-6">
      {/* Header & Date Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 bg-slate-900/75 border border-slate-800 rounded-2xl p-4 cg-card">
        <div>
          <h1 className="text-xl font-bold text-slate-100 tracking-tight">Overview</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            See what CodeGuard has checked, what needs attention, and where to go next.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Filter dashboard by date"
            className="inline-flex flex-wrap items-center bg-slate-950 border border-slate-800 rounded-lg p-1"
          >
            {presets.map((p) => (
              <button
                key={p.id}
                onClick={() => onDateRangeChange(p.id)}
                aria-pressed={dateRange === p.id}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                  dateRange === p.id
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {dateRange === 'custom' && (
            <div className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <input
                type="date"
                value={customFrom}
                onChange={(e) => onCustomDateChange(e.target.value, customTo)}
                className="bg-transparent text-xs text-slate-200 focus:outline-none"
              />
              <span className="text-slate-500 text-xs">to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => onCustomDateChange(customFrom, e.target.value)}
                className="bg-transparent text-xs text-slate-200 focus:outline-none"
              />
            </div>
          )}
        </div>
      </div>

      {/* Empty State Onboarding Banner */}
      {!loading && kpis && kpis.totalRepositories === 0 && (
        <div className="bg-gradient-to-br from-indigo-950/60 via-slate-900 to-slate-900 border border-indigo-500/30 rounded-2xl p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-xs font-medium">
              <Sparkles className="w-3.5 h-3.5" />
              Ready for Production Code Guardrails
            </div>
            <h2 className="text-lg font-semibold text-slate-100">
              Connect a GitHub or GitLab repository to start analyzing commits
            </h2>
            <p className="text-sm text-slate-300">
              Add any public or private repository using read-only OAuth or a Personal Access Token. CodeGuard AI fetches the latest commit, diffs it against its parent commit, flags production-breaking risks, and delivers reports straight to Slack.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              onClick={onOpenOnboarding}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors"
            >
              <Plus className="w-4 h-4" />
              Connect Repository
            </button>
            <button
              onClick={onSeedSampleData}
              disabled={seeding}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-sm font-medium transition-colors disabled:opacity-50"
            >
              <Database className="w-4 h-4" />
              {seeding ? 'Loading Sample...' : 'Load Sample Reviews'}
            </button>
          </div>
        </div>
      )}

      {/* KPI Grid (Primary Metrics) */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-4 gap-3">
        <KpiCard
          label="Connected Repos"
          value={kpis?.totalRepositories ?? 0}
          icon={<FolderGit2 className="w-4 h-4 text-indigo-400" />}
          accent="border-slate-800"
          onClick={onNavigateRepositories}
        />
        <KpiCard
          label="Code Reviews"
          value={kpis?.totalReviews ?? 0}
          icon={<Activity className="w-4 h-4 text-cyan-400" />}
          accent="border-slate-800"
        />
        <KpiCard
          label="Critical Issues"
          value={kpis?.criticalIssues ?? 0}
          icon={<AlertOctagon className="w-4 h-4 text-rose-400" />}
          accent="border-rose-500/30 bg-rose-950/15"
          valueClass="text-rose-400"
        />
        <KpiCard
          label="High Severity"
          value={kpis?.highIssues ?? 0}
          icon={<AlertTriangle className="w-4 h-4 text-orange-400" />}
          accent="border-orange-500/30 bg-orange-950/15"
          valueClass="text-orange-400"
        />
        <KpiCard
          label="Medium Severity"
          value={kpis?.mediumIssues ?? 0}
          icon={<ShieldAlert className="w-4 h-4 text-amber-400" />}
          accent="border-amber-500/30 bg-amber-950/10"
          valueClass="text-amber-300"
        />
        <KpiCard
          label="Low Severity"
          value={kpis?.lowIssues ?? 0}
          icon={<Info className="w-4 h-4 text-sky-400" />}
          accent="border-sky-500/30 bg-sky-950/10"
          valueClass="text-sky-300"
        />
        <KpiCard
          label="Repos Need Attention"
          value={kpis?.repositoriesRequiringAttention ?? 0}
          icon={<AlertTriangle className="w-4 h-4 text-rose-300" />}
          accent="border-rose-500/20"
          valueClass={
            (kpis?.repositoriesRequiringAttention ?? 0) > 0 ? 'text-rose-300' : 'text-emerald-400'
          }
        />
      </div>

      {/* Operational Status Row: Jobs, Slack Status, Attention Repos, Latest Commit Analysis */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Latest Commit Analysis Spotlight */}
        <div className="lg:col-span-2 bg-slate-900/75 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between cg-card">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <GitCommitHorizontal className="w-4 h-4 text-indigo-400" />
              <h3 className="text-sm font-semibold text-slate-100">Latest Commit Analysis</h3>
            </div>
            {analytics?.latestCommitAnalysis && (
              <VerdictBadge verdict={analytics.latestCommitAnalysis.productionVerdict} />
            )}
          </div>

          {analytics?.latestCommitAnalysis ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <span className="font-semibold text-slate-200">
                  {analytics.latestCommitAnalysis.repositoryName}
                </span>
                <ProviderBadge provider={analytics.latestCommitAnalysis.provider} />
                <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">
                  {analytics.latestCommitAnalysis.branch}
                </span>
                <span className="font-mono text-indigo-300">
                  {analytics.latestCommitAnalysis.commitSha.slice(0, 7)}
                </span>
                <span>vs parent</span>
                <span className="font-mono text-slate-400">
                  {analytics.latestCommitAnalysis.parentCommitSha
                    ? analytics.latestCommitAnalysis.parentCommitSha.slice(0, 7)
                    : 'root'}
                </span>
                <span>• by {analytics.latestCommitAnalysis.commitAuthor}</span>
                <span>• {formatRelativeTime(analytics.latestCommitAnalysis.createdAt)}</span>
              </div>

              <p className="text-sm font-medium text-slate-100">
                {analytics.latestCommitAnalysis.commitMessage.split('\n')[0]}
              </p>

              <p className="text-xs text-slate-300 leading-relaxed bg-slate-950/60 border border-slate-800/80 rounded-lg p-3">
                {analytics.latestCommitAnalysis.summary}
              </p>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="text-slate-400">
                    Risk Score:{' '}
                    <strong className="text-slate-100">
                      {analytics.latestCommitAnalysis.riskScore}/100
                    </strong>
                  </span>
                  <span className="text-emerald-400">
                    +{analytics.latestCommitAnalysis.additions}
                  </span>
                  <span className="text-rose-400">
                    -{analytics.latestCommitAnalysis.deletions}
                  </span>
                  <SlackStatusBadge status={analytics.latestCommitAnalysis.slackStatus} />
                </div>

                <button
                  onClick={() => onInspectReview(analytics.latestCommitAnalysis!.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition-colors"
                >
                  Inspect Full Report & Diff
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <div className="py-8 text-center text-sm text-slate-500">
              No commit analysis performed in this time range yet.
            </div>
          )}
        </div>

        {/* Job Health & Slack Notification Delivery Status */}
        <div className="space-y-4">
          <div className="bg-slate-900/75 border border-slate-800 rounded-2xl p-4 cg-card">
            <h3 className="text-sm font-semibold text-slate-100 mb-3 flex items-center gap-2">
              <Activity className="w-4 h-4 text-cyan-400" />
              Analysis Job Execution
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-emerald-950/20 border border-emerald-500/25 rounded-lg p-3">
                <div className="flex items-center gap-1.5 text-xs text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Successful Jobs
                </div>
                <div className="text-2xl font-bold text-slate-100 mt-1">
                  {kpis?.successfulJobs ?? 0}
                </div>
              </div>
              <div className="bg-rose-950/20 border border-rose-500/25 rounded-lg p-3">
                <div className="flex items-center gap-1.5 text-xs text-rose-300">
                  <XCircle className="w-3.5 h-3.5" />
                  Failed Jobs
                </div>
                <div className="text-2xl font-bold text-slate-100 mt-1">
                  {kpis?.failedJobs ?? 0}
                </div>
              </div>
            </div>
          </div>

          <div className="bg-slate-900/75 border border-slate-800 rounded-2xl p-4 cg-card">
            <h3 className="text-sm font-semibold text-slate-100 mb-3 flex items-center gap-2">
              <Bell className="w-4 h-4 text-indigo-400" />
              Slack Notification Delivery Status
            </h3>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-2.5">
                <div className="text-[11px] text-emerald-400 font-medium">Delivered</div>
                <div className="text-lg font-bold text-slate-100 mt-0.5">
                  {kpis?.slackDelivered ?? 0}
                </div>
              </div>
              <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-2.5">
                <div className="text-[11px] text-rose-400 font-medium">Failed</div>
                <div className="text-lg font-bold text-slate-100 mt-0.5">
                  {kpis?.slackFailed ?? 0}
                </div>
              </div>
              <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-2.5">
                <div className="text-[11px] text-slate-400 font-medium">Skipped</div>
                <div className="text-lg font-bold text-slate-100 mt-0.5">
                  {kpis?.slackSkipped ?? 0}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Analytics Charts Grid (All 6 Requested Visualizations) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Chart 1: Issues Detected Over Time */}
        <ChartCard
          title="Issues Detected Over Time"
          subtitle="Daily critical, high, medium, and low risk findings"
          empty={!analytics?.charts.issuesOverTime?.length}
        >
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={analytics?.charts.issuesOverTime || []}>
              <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.grid} />
              <XAxis dataKey="date" stroke={chartTheme.axis} fontSize={11} minTickGap={20} />
              <YAxis stroke={chartTheme.axis} fontSize={11} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Area
                type="monotone"
                dataKey="critical"
                stackId="1"
                stroke="#f43f5e"
                fill="#f43f5e"
                fillOpacity={0.45}
                name="Critical"
              />
              <Area
                type="monotone"
                dataKey="high"
                stackId="1"
                stroke="#f97316"
                fill="#f97316"
                fillOpacity={0.35}
                name="High"
              />
              <Area
                type="monotone"
                dataKey="medium"
                stackId="1"
                stroke="#f59e0b"
                fill="#f59e0b"
                fillOpacity={0.25}
                name="Medium"
              />
              <Area
                type="monotone"
                dataKey="low"
                stackId="1"
                stroke="#38bdf8"
                fill="#38bdf8"
                fillOpacity={0.2}
                name="Low"
              />
            </AreaChart>
          </ResponsiveContainer>
        </ChartCard>

        {/* Chart 2: Repository-wise Issue Distribution */}
        <ChartCard
          title="Repository-wise Issue Distribution"
          subtitle="Severity breakdown per connected repository"
          empty={!analytics?.charts.repositoryIssueDistribution?.length}
        >
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={analytics?.charts.repositoryIssueDistribution || []}>
              <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.grid} />
              <XAxis
                dataKey="repository"
                stroke={chartTheme.axis}
                fontSize={11}
                interval={0}
                tickFormatter={(v: string) =>
                  v.length > 14 ? `${v.slice(0, 12)}..` : v
                }
              />
              <YAxis stroke={chartTheme.axis} fontSize={11} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Bar dataKey="critical" stackId="a" fill="#f43f5e" name="Critical" />
              <Bar dataKey="high" stackId="a" fill="#f97316" name="High" />
              <Bar dataKey="medium" stackId="a" fill="#f59e0b" name="Medium" />
              <Bar dataKey="low" stackId="a" fill="#38bdf8" name="Low" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        {/* Chart 3: Critical, High, Medium, Low Distribution */}
        <ChartCard
          title="Severity Distribution"
          subtitle="Proportion of detected findings by risk level"
          empty={!analytics?.charts.severityDistribution?.length}
        >
          <ResponsiveContainer width="100%" height={260}>
            <PieChart>
              <Pie
                data={analytics?.charts.severityDistribution || []}
                dataKey="count"
                nameKey="severity"
                cx="50%"
                cy="50%"
                innerRadius={58}
                outerRadius={92}
                paddingAngle={3}
              >
                {(analytics?.charts.severityDistribution || []).map((_, idx) => (
                  <Cell
                    key={idx}
                    fill={SEVERITY_COLORS[idx % SEVERITY_COLORS.length]}
                  />
                ))}
              </Pie>
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
            </PieChart>
          </ResponsiveContainer>
        </ChartCard>

        {/* Chart 4: Code Review Activity Over Time */}
        <ChartCard
          title="Code Review Activity Over Time"
          subtitle="Completed vs failed commit analysis jobs"
          empty={!analytics?.charts.reviewActivityOverTime?.length}
        >
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={analytics?.charts.reviewActivityOverTime || []}>
              <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.grid} />
              <XAxis dataKey="date" stroke={chartTheme.axis} fontSize={11} minTickGap={20} />
              <YAxis stroke={chartTheme.axis} fontSize={11} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Bar
                dataKey="completed"
                fill="#10b981"
                name="Completed"
                radius={[4, 4, 0, 0]}
              />
              <Bar
                dataKey="failed"
                fill="#f43f5e"
                name="Failed"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        {/* Chart 5: Most Frequently Affected Repositories */}
        <ChartCard
          title="Most Frequently Affected Repositories"
          subtitle="Ranked by total production risk findings"
          empty={!analytics?.charts.mostAffectedRepositories?.length}
        >
          <ResponsiveContainer width="100%" height={260}>
            <BarChart
              layout="vertical"
              data={analytics?.charts.mostAffectedRepositories || []}
              margin={{ left: 20 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.grid} />
              <XAxis type="number" stroke={chartTheme.axis} fontSize={11} allowDecimals={false} />
              <YAxis
                type="category"
                dataKey="repository"
                stroke={chartTheme.axis}
                fontSize={11}
                width={130}
                tickFormatter={(v: string) =>
                  v.length > 18 ? `${v.slice(0, 16)}..` : v
                }
              />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar dataKey="issues" fill={theme.accent.primary} name="Total Issues" radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        {/* Chart 6: Common Categories of Detected Problems */}
        <ChartCard
          title="Common Problem Categories"
          subtitle="Security, production-breaking, database, performance, and quality issues"
          empty={!analytics?.charts.commonProblemCategories?.length}
        >
          <ResponsiveContainer width="100%" height={260}>
            <BarChart
              data={(analytics?.charts.commonProblemCategories || []).map((c) => ({
                ...c,
                label: formatCategoryLabel(c.category),
              }))}
            >
              <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.grid} />
              <XAxis
                dataKey="label"
                stroke={chartTheme.axis}
                fontSize={10}
                interval={0}
                angle={-18}
                textAnchor="end"
                height={52}
              />
              <YAxis stroke={chartTheme.axis} fontSize={11} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar dataKey="count" name="Findings" radius={[4, 4, 0, 0]}>
                {(analytics?.charts.commonProblemCategories || []).map((_, idx) => (
                  <Cell
                    key={idx}
                    fill={CATEGORY_COLORS[idx % CATEGORY_COLORS.length]}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      {/* Bottom Operational Tables: Recent Production Risk Findings & Repositories Requiring Attention */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 bg-slate-900/75 border border-slate-800 rounded-2xl p-5 cg-card">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-100">
              Recent Production Risk Findings
            </h3>
            <span className="text-xs text-slate-400">
              Click any finding to inspect commit diff
            </span>
          </div>

          {analytics?.recentFindings && analytics.recentFindings.length > 0 ? (
            <div className="divide-y divide-slate-800/80">
              {analytics.recentFindings.map((finding) => (
                <div
                  key={finding.id}
                  onClick={() => onInspectReview(finding.reviewId)}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-800/40 px-2 rounded-lg cursor-pointer transition-colors"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <SeverityBadge severity={finding.severity} />
                      <span className="text-xs font-medium text-slate-100">
                        {finding.title}
                      </span>
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                        {formatCategoryLabel(finding.category)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-200 flex flex-wrap items-center gap-2">
                      <span className="text-indigo-300 font-semibold">
                        {finding.repositoryName}
                      </span>
                      <span>•</span>
                      <span className="font-mono text-sky-300 break-all">
                        {finding.filePath}
                        {finding.lineNumber ? `:${finding.lineNumber}` : ''}
                      </span>
                      <span>•</span>
                      <span className="font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-100">
                        {finding.commitSha.slice(0, 7)}
                      </span>
                    </div>
                  </div>
                  <span className="text-xs text-slate-300 shrink-0">
                    {formatRelativeTime(finding.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-8 text-center text-sm text-slate-500">
              No findings recorded in this date window.
            </div>
          )}
        </div>

        <div className="bg-slate-900/75 border border-slate-800 rounded-2xl p-5 cg-card">
          <h3 className="text-sm font-semibold text-slate-100 mb-4">
            Repositories Requiring Attention
          </h3>
          {analytics?.attentionRepositories &&
          analytics.attentionRepositories.length > 0 ? (
            <div className="space-y-3">
              {analytics.attentionRepositories.map((repo) => (
                <div
                  key={repo.id}
                  onClick={() => onOpenRepoIssues?.(repo.id)}
                  className={`p-3 rounded-lg bg-slate-950/70 border border-slate-800 space-y-2 ${
                    onOpenRepoIssues
                      ? 'cursor-pointer hover:border-indigo-500/50 hover:bg-slate-900/70 transition-colors'
                      : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-100 truncate">
                      {repo.name}
                    </span>
                    <ProviderBadge provider={repo.provider} />
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <span className="text-rose-400 font-semibold">
                        {repo.criticalCount} Critical
                      </span>
                      <span className="text-orange-400 font-semibold">
                        {repo.highCount} High
                      </span>
                    </div>
                    <span className="text-slate-500">
                      {formatRelativeTime(repo.lastReviewAt)}
                    </span>
                  </div>
                  {repo.lastVerdict && <VerdictBadge verdict={repo.lastVerdict} />}
                </div>
              ))}
            </div>
          ) : (
            <div className="py-8 text-center text-sm text-emerald-400/80">
              All monitored repositories look healthy in this window.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function KpiCard({
  label,
  value,
  icon,
  accent,
  valueClass = 'text-slate-100',
  onClick,
}: {
  label: string;
  value: number;
  icon: React.ReactNode;
  accent: string;
  valueClass?: string;
  onClick?: () => void;
}) {
  const className = `bg-slate-900/75 border rounded-2xl p-4 cg-card ${accent} ${
    onClick ? 'text-left hover:border-indigo-500/50 hover:bg-slate-900 transition-colors' : ''
  }`;
  const content = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-400">{label}</span>
        {icon}
      </div>
      <div className={`text-2xl font-bold mt-2 ${valueClass}`}>{value}</div>
      {onClick && (
        <span className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-indigo-300">
          View repositories
          <ExternalLink className="w-3 h-3" />
        </span>
      )}
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} className={className}>
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
}

function ChartCard({
  title,
  subtitle,
  empty = false,
  children,
}: {
  title: string;
  subtitle: string;
  empty?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-slate-900/75 border border-slate-800 rounded-2xl p-5 cg-card">
      <div className="mb-4">
        <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
        <p className="text-xs text-slate-400">{subtitle}</p>
      </div>
      {empty ? (
        <div className="h-[260px] flex items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-950/40 text-xs text-slate-500">
          No analytics data available for this date range yet.
        </div>
      ) : (
        children
      )}
    </div>
  );
}
