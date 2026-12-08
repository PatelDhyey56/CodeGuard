import { useCallback, useEffect, useState } from 'react';
import {
  FolderGit2,
  GitPullRequest,
  LayoutDashboard,
  Plus,
  RefreshCw,
  Settings,
  Shield,
} from 'lucide-react';
import { api } from './api/client';
import { DashboardView } from './components/DashboardView';
import { RepoOnboardingModal } from './components/RepoOnboardingModal';
import { RepositoriesView } from './components/RepositoriesView';
import { ReviewDetailModal } from './components/ReviewDetailModal';
import { ReviewsAndSlackView } from './components/ReviewsAndSlackView';
import { SettingsView } from './components/SettingsView';
import {
  CodeReviewListItem,
  CodingStandard,
  DashboardAnalytics,
  DateRangePreset,
  GitProvider,
  PublicSettings,
  Repository,
  SlackLog,
} from './types';

type ActiveTab = 'dashboard' | 'repositories' | 'reviews' | 'settings';

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [settingsSubTab, setSettingsSubTab] = useState<'general' | 'standards'>('general');
  const [dateRange, setDateRange] = useState<DateRangePreset>('30d');
  const [customFrom, setCustomFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 14);
    return d.toISOString().slice(0, 10);
  });
  const [customTo, setCustomTo] = useState(() => new Date().toISOString().slice(0, 10));

  const [analytics, setAnalytics] = useState<DashboardAnalytics | null>(null);
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [reviews, setReviews] = useState<CodeReviewListItem[]>([]);
  const [slackLogs, setSlackLogs] = useState<SlackLog[]>([]);
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [standards, setStandards] = useState<CodingStandard[]>([]);
  const [standardLanguages, setStandardLanguages] = useState<
    Array<{ value: string; label: string }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);

  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null);
  const [oauthPrefill, setOauthPrefill] = useState<{
    provider: GitProvider;
    token: string;
    scopeSummary: string;
  } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [
        analyticsData,
        reposData,
        reviewsData,
        slackData,
        settingsData,
        standardsData,
      ] = await Promise.all([
        api.getAnalytics(
          dateRange,
          dateRange === 'custom' ? customFrom : undefined,
          dateRange === 'custom' ? customTo : undefined
        ),
        api.listRepositories(),
        api.listReviews(),
        api.listSlackLogs(),
        api.getSettings(),
        api.listStandards(),
      ]);

      setAnalytics(analyticsData);
      setRepositories(reposData.repositories);
      setReviews(reviewsData.reviews);
      setSlackLogs(slackData.logs);
      setSettings(settingsData.settings);
      setStandards(standardsData.standards);
      setStandardLanguages(standardsData.languages);
    } finally {
      setLoading(false);
    }
  }, [dateRange, customFrom, customTo]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Handle OAuth callback redirect or deep-link ?review=...
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reviewParam = params.get('review');
    const oauthSession = params.get('oauthSession');

    if (reviewParam) {
      setSelectedReviewId(reviewParam);
    }
    if (oauthSession) {
      api
        .consumeOAuthSession(oauthSession)
        .then((res) => {
          setOauthPrefill(res);
          setOnboardingOpen(true);
          window.history.replaceState({}, '', '/');
        })
        .catch(() => {
          window.history.replaceState({}, '', '/');
        });
    }
  }, []);

  async function handleSeedSample() {
    setSeeding(true);
    try {
      await api.seedSampleData();
      await loadAll();
    } finally {
      setSeeding(false);
    }
  }

  const failedSlackCount = slackLogs.filter((l) => l.status === 'failed').length;

  const primaryNavItems: Array<{
    id: ActiveTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    {
      id: 'dashboard',
      label: 'Dashboard Overview',
      icon: <LayoutDashboard className="w-4 h-4" />,
    },
    {
      id: 'repositories',
      label: 'Git Repositories',
      icon: <FolderGit2 className="w-4 h-4" />,
      badge: repositories.length,
    },
    {
      id: 'reviews',
      label: 'Reviews & Slack Alerts',
      icon: <GitPullRequest className="w-4 h-4" />,
      badge: failedSlackCount || reviews.length || undefined,
    },
  ];

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden bg-slate-950 text-slate-100 flex flex-col lg:flex-row">
      {/* Static Sidebar (unaffected by page height or page data) */}
      <aside className="w-full lg:w-64 lg:h-screen lg:sticky lg:top-0 bg-slate-900/95 border-b lg:border-b-0 lg:border-r border-slate-800 flex flex-col shrink-0 z-40">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center gap-3 shrink-0">
          <div className="w-9 h-9 rounded-xl bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center shrink-0">
            <Shield className="w-5 h-5 text-indigo-400" />
          </div>
          <div className="min-w-0">
            <div className="font-bold text-sm text-white tracking-tight truncate">CodeGuard AI</div>
            <div className="text-[11px] text-slate-400 truncate">Production Risk Guard</div>
          </div>
        </div>

        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-y-auto lg:flex-1">
          {primaryNavItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === item.id
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <span className="shrink-0">{item.icon}</span>
                <span className="truncate">{item.label}</span>
              </span>
              {item.badge !== undefined && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                    activeTab === item.id
                      ? 'bg-indigo-500 text-white'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          ))}
          <button
            onClick={() => setActiveTab('settings')}
            className={`lg:hidden flex items-center gap-2 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'settings'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
            }`}
          >
            <Settings className="w-4 h-4" />
            Settings & AI
          </button>
        </nav>

        {/* Bottom Sidebar Section statically pinned to viewport bottom */}
        <div className="mt-auto p-3 border-t border-slate-800 hidden lg:flex flex-col gap-3 shrink-0 bg-slate-900/95">
          <button
            onClick={() => setActiveTab('settings')}
            className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors ${
              activeTab === 'settings'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Settings className="w-4 h-4 shrink-0" />
              <span className="truncate">Settings & .md Standards</span>
            </span>
            {standards.length > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                  activeTab === 'settings'
                    ? 'bg-indigo-500 text-white'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                {standards.length} .md
              </span>
            )}
          </button>

          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1 text-xs">
            <div className="text-slate-400">Active Analyzer</div>
            <div className="font-semibold text-indigo-300 uppercase truncate">
              {settings?.aiProvider === 'builtin'
                ? 'Built-In Risk Engine'
                : `${settings?.aiProvider || 'builtin'} (${settings?.aiModel || ''})`}
            </div>
          </div>

          <button
            onClick={() => setOnboardingOpen(true)}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors"
          >
            <Plus className="w-4 h-4" />
            Connect Repository
          </button>
        </div>
      </aside>

      {/* Scrollable Main Content */}
      <div className="flex-1 flex flex-col min-w-0 lg:h-screen lg:overflow-y-auto">
        <header className="h-14 border-b border-slate-800 px-6 flex items-center justify-between bg-slate-950/80 backdrop-blur sticky top-0 z-30">
          <div className="text-xs text-slate-400 flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            <span>Read-Only Git Guardrails Active</span>
            <span className="hidden sm:inline text-slate-600">•</span>
            <span className="hidden sm:inline">
              Slack Target:{' '}
              <strong className="text-slate-200">
                {settings?.slackChannelName || '#prod-code-alerts'}
              </strong>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={loadAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              onClick={() => setOnboardingOpen(true)}
              className="lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-xs font-semibold text-white"
            >
              <Plus className="w-3.5 h-3.5" /> Add Repo
            </button>
          </div>
        </header>

        <main className="p-4 sm:p-6 max-w-[1600px] w-full mx-auto flex-1">
          {activeTab === 'dashboard' && (
            <DashboardView
              analytics={analytics}
              loading={loading}
              dateRange={dateRange}
              customFrom={customFrom}
              customTo={customTo}
              onDateRangeChange={setDateRange}
              onCustomDateChange={(f, t) => {
                setCustomFrom(f);
                setCustomTo(t);
              }}
              onOpenOnboarding={() => setOnboardingOpen(true)}
              onInspectReview={(id) => setSelectedReviewId(id)}
              onNavigateRepositories={() => setActiveTab('repositories')}
              onSeedSampleData={handleSeedSample}
              seeding={seeding}
            />
          )}

          {activeTab === 'repositories' && (
            <RepositoriesView
              repositories={repositories}
              reviews={reviews}
              standards={standards}
              settings={settings}
              onOpenOnboarding={() => setOnboardingOpen(true)}
              onNavigateStandards={() => {
                setSettingsSubTab('standards');
                setActiveTab('settings');
              }}
              onRefresh={loadAll}
              onInspectReview={(id) => setSelectedReviewId(id)}
            />
          )}

          {activeTab === 'reviews' && (
            <ReviewsAndSlackView
              reviews={reviews}
              repositories={repositories}
              logs={slackLogs}
              settings={settings}
              onInspectReview={(id) => setSelectedReviewId(id)}
              onRefresh={loadAll}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              settings={settings}
              standards={standards}
              languages={standardLanguages}
              initialSubTab={settingsSubTab}
              onRefresh={loadAll}
            />
          )}
        </main>
      </div>

      {/* Modals */}
      <RepoOnboardingModal
        open={onboardingOpen}
        settings={settings}
        oauthPrefill={oauthPrefill}
        onClose={() => {
          setOnboardingOpen(false);
          setOauthPrefill(null);
        }}
        onCreated={(reviewId) => {
          loadAll();
          if (reviewId) setSelectedReviewId(reviewId);
        }}
      />

      <ReviewDetailModal
        reviewId={selectedReviewId}
        settings={settings}
        standards={standards}
        onClose={() => setSelectedReviewId(null)}
        onUpdated={loadAll}
      />
    </div>
  );
}

export default App;
