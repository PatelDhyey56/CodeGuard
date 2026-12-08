# CodeGuard AI — Project Description & Feature Specification

> [!NOTE]
> **Living Documentation Rule:** Whenever a new feature is added or existing functionality is updated in this repository, update the corresponding sections and the **Feature & Change Log** at the bottom of this file so `PROJECT_DESCRIPTION.md` always reflects the current state of the application.

---

## 1. Project Overview

**CodeGuard AI** (`code-checker-dashboard`) is a full-stack **Code Review, Two-Branch Comparison, Coding Standards Enforcement, and Production Risk Management Dashboard** built with:

- **Backend:** Node.js, TypeScript, Express, built-in `node:sqlite` (SQLite with WAL mode), AES-256-GCM secret encryption (`crypto.ts`), GitHub & GitLab REST API integrations (read-only enforced), and optional external AI LLM providers (**OpenAI**, **Google Gemini**, **Anthropic Claude**, or **Custom OpenAI-compatible**).
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide icons, and Recharts.
- **Database:** Local SQLite database stored at `data/code-checker.db` with automatic schema creation and forward-compatible column migrations (`ensureCodeReviewColumns`).

---

## 2. Folder Structure

```text
code-checker/
├── .env.example                 # Environment variable template
├── .gitignore                   # Ignores node_modules, dist, data/*.db*, .env*, logs, IDE files
├── package.json                 # Root workspace scripts (dev, build, start, test, install:all)
├── README.md                    # Quick start & overview
├── PROJECT_DESCRIPTION.md       # Complete living project description & feature tracker (this file)
├── data/                        # Runtime SQLite database directory (gitignored)
│
├── server/
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts             # Express HTTP server, Helmet/CORS, API routes, scheduler lifecycle
│       ├── config/env.ts        # Centralized environment config loader
│       ├── types/index.ts       # Shared backend TypeScript domain interfaces
│       ├── utils/
│       │   ├── crypto.ts        # AES-256-GCM encryption/decryption for tokens & webhooks
│       │   └── logger.ts        # Structured server logger
│       ├── db/
│       │   └── database.ts      # SQLite schema, migrations, analytics queries, and CRUD layer
│       ├── services/
│       │   ├── gitProvider.ts   # GitHub & GitLab connection tests, OAuth, commit & branch-diff fetching
│       │   ├── codeAnalyzer.ts  # Static diff rules, Major Production Changes, Risk Score engine, LLM runner
│       │   ├── markdownStandardParser.ts # Extracts & enforces coding rules from uploaded .md files
│       │   ├── reviewOrchestrator.ts     # Commit reviews, branch-diff reviews, score recalculation, polling
│       │   ├── scheduler.ts     # Configurable background commit polling worker
│       │   ├── slackService.ts  # Slack Block Kit formatter, webhook/bot delivery, and retry handler
│       │   └── analyzer.test.ts # Unit tests (node:test via tsx)
│       └── routes/
│           ├── dashboard.ts     # GET /api/dashboard/analytics
│           ├── repositories.ts  # Repository CRUD, test, branches, analyze, compare-branches
│           ├── reviews.ts       # Review listing, detail, rerun, send-slack, recalculate-scores
│           ├── standards.ts     # Language .md coding standards CRUD & rule extraction preview
│           ├── slack.ts         # Slack delivery logs, test notification, retry
│           ├── oauth.ts         # Read-only GitHub & GitLab OAuth handshake & session exchange
│           ├── webhooks.ts      # GitHub & GitLab push webhook receivers
│           └── settings.ts      # Runtime settings, risk policy, custom recommendations, sample seed
│
└── client/
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts
    └── src/
        ├── App.tsx              # App shell, connected navigation, bottom Settings anchor, modals
        ├── types.ts             # Frontend TypeScript interfaces
        ├── api/client.ts        # Typed fetch API client
        └── components/
            ├── Badges.tsx                # Severity, verdict, provider, status, and Slack badges
            ├── DashboardView.tsx         # KPI cards, 6 Recharts visualizations, spotlight & recent findings
            ├── RepositoriesView.tsx      # Connected repositories, toggles, webhooks, & Branch Compare launcher
            ├── RepoOnboardingModal.tsx   # Add repo wizard (Public/Private, PAT/OAuth, scope warnings)
            ├── RepoBranchCompareModal.tsx# Per-repo popup modal for comparing two branches
            ├── BranchCompareView.tsx     # Two-branch diff workspace, .md selector, Slack auto-alert mode
            ├── ReviewsAndSlackView.tsx   # Unified Code Reviews & Slack Alerts module
            ├── ReviewsView.tsx           # Review history table, filters, bulk/single Slack send, recalculate scores
            ├── SlackView.tsx             # Slack webhook/bot config, test alert, delivery logs & payload viewer
            ├── ReviewDetailModal.tsx     # Full review inspector (breakdown, major changes, findings, commits, diffs)
            ├── RiskScoreBreakdownCard.tsx# Transparent 0–100 risk score factor breakdown & progress bar
            ├── MajorChangesPanel.tsx     # Production impact areas & pre-deploy rollout checklists
            ├── FindingsList.tsx          # Line-level findings list with production impact & fixes
            ├── DiffFilesViewer.tsx       # Expandable unified hunk diff viewer
            ├── SettingsView.tsx          # Bottom-pinned Settings hub (AI, Risk Policy, OAuth, Polling, .md Hub)
            ├── MdSuggestionsSection.tsx  # Suggested .md templates & custom recommendation builder
            └── StandardsView.tsx         # Language .md coding standards upload, edit, preview, & Default Mode
```

---

## 3. Connected Modules & Capabilities

### 3.1 Dashboard Overview (`DashboardView`)
- Date range filtering: `Today`, `7 Days`, `30 Days`, `90 Days`, and `Custom Range`.
- KPI cards for connected repositories, total reviews, Critical/High/Medium/Low issues, repositories requiring attention, job execution health, and Slack notification delivery stats.
- Latest analysis spotlight, recent production risk findings feed, and 6 interactive Recharts graphs.
- Optional sample dataset seeding (`POST /api/settings/seed-sample`) for instant evaluation.

### 3.2 Git Repositories & Per-Repo Branch Compare Popup (`RepositoriesView` + `RepoBranchCompareModal`)
- Connects **GitHub** and **GitLab** repositories (public or private) using read-only OAuth or Personal Access Tokens (PAT), with automatic scope warnings if write/admin scopes are detected.
- Per-repository controls:
  - **Analyze Latest Commit**: Compares the latest commit on the tracked branch against its parent commit.
  - **Compare Branches (Popup Modal)**: Opens a repository-scoped modal (`RepoBranchCompareModal`) displaying that project's live branches so users can compare any two branches (`baseBranch` vs `targetBranch`, e.g., `main` vs `staging` or `feature/*`) with a branch swapper and custom ref fallback.
  - **Auto-Review Toggle**, **Slack Toggle**, and **Push Webhook URL** copy action.

### 3.3 Two-Branch Diff & Major Production Changes (`BranchCompareView` + `MajorChangesPanel`)
- Fetches full commit history and file-by-file unified diffs between two branches via GitHub Compare API and GitLab Compare API.
- **Major Production Changes Detector (`detectMajorProductionChanges`)** groups high-impact risks into 7 operational areas with rollout checklists and affected files:
  1. **Database & Schema** (`migrations/`, `prisma`, `drizzle`, `alembic`, `.sql`, destructive SQL)
  2. **Infrastructure & CI/CD** (`Dockerfile`, `docker-compose`, `.github/workflows`, `.gitlab-ci.yml`, `k8s`, `helm`, `terraform`, `nginx`)
  3. **Dependencies & Runtime** (`package.json`, lockfiles, `requirements*.txt`, `go.mod`, `.nvmrc`)
  4. **Auth & Security** (auth/JWT/OAuth/RBAC/CORS/middleware files and security/secret findings)
  5. **Config & Env Vars** (`.env*`, `config/`, `tsconfig.json`, `next.config.*`, `vite.config.*`, removed env variables)
  6. **API & Contracts** (`routes/`, `controllers/`, `graphql`, `.proto`, `openapi` modifications/deletions)
  7. **Blast Radius & Deletions** (deleted non-test files, high-churn files >= 150 lines, or >= 15 files / >= 500 total lines changed)
- Supports **Slack Alert Modes** directly in the compare popup:
  - `Auto-Send if Risk is High` (sends automatically if verdict is `BLOCK_PRODUCTION` or `NEEDS_REVIEW`, or has critical/high findings, or meets review threshold)
  - `Always Send Report to Slack`
  - `Manual Only`

### 3.4 Production Risk Score Engine (`calculateProductionRiskScore` + `RiskScoreBreakdownCard`)
- Produces a `0–100` score and verdict (`SAFE_TO_DEPLOY`, `NEEDS_REVIEW`, `BLOCK_PRODUCTION`) backed by an itemized `RiskScoreBreakdown`:
  - **Line-Level Risk Findings** using configurable weights (default: Critical `45`, High `20`, Medium `8`, Low `2`)
  - **Major Production Areas** (`critical` `+20`, `high` `+10`, `medium` `+4`)
  - **Change Blast Radius** (up to `+15` for high file counts, large line churn, and deleted non-test files)
  - **AI Contextual Adjustment** (`-10` to `+20` when external LLM analysis is active)
  - **Verdict-Score Consistency Floor**: Ensures `BLOCK_PRODUCTION` reviews (any critical finding) score at least `max(blockThreshold, 75)` and `NEEDS_REVIEW` reviews score at least `reviewThreshold` (`25`).
- Existing historical reviews can be re-scored in place via `POST /api/reviews/recalculate-scores` (**Recalculate Risk Scores** button in Reviews).

### 3.5 Unified Reviews & Slack Alerts Module (`ReviewsAndSlackView`)
- Combines **Code Reviews & Risk Alerts** and **Slack Alerts & Delivery Logs** into one connected workspace:
  - Filter reviews by repository, type (`Commit Reviews` / `Branch Diffs`), status, severity (`At Risk`, `Has Critical`, `Has High`), and search query.
  - Unsent high-risk alert banner with one-click **Send High-Risk Alerts to Slack** bulk dispatch and per-row **Slack / Resend** buttons.
  - Slack configuration (Incoming Webhook URL or Bot OAuth Token, target channel, minimum severity threshold, global toggle), **Send Test Message**, payload preview modal, and one-click retry on failed deliveries.

### 3.6 Settings, Risk Policy & `.md` Coding Standards Hub (Bottom-Pinned Sidebar)
- Pinned at the bottom of the sidebar (`Settings & .md Standards`), split into two sub-tabs:
  1. **AI, Risk Policy & OAuth**:
     - Select Built-in Engine or external AI (`OpenAI`, `Google Gemini`, `Anthropic Claude`, `Custom OpenAI-Compatible`).
     - Tune **Production Risk Score Weights & Verdict Thresholds** (`Critical`, `High`, `Medium`, `Low`, `Needs Review >=`, `Block Prod >=`).
     - Configure GitHub/GitLab OAuth App credentials and background auto-review polling interval.
  2. **`.md` Standards & Suggestions (`MdSuggestionsSection` + `StandardsView`)**:
     - **Suggested Language `.md` Templates**: One-click preset templates for TypeScript/Node.js, React, Python, SQL, and Docker/DevOps.
     - **Add New Custom Recommendation**: Create custom rules (title, language, severity, forbidden pattern, fix guidance) saved in Settings (`customRecommendations`) and automatically written into `.md` standard files.
     - **Language `.md` Standards Manager**: Upload `.md` files or author guidelines in-app, assign programming language, toggle **Default Mode** (`isDefault`), and preview extracted deterministic rules (`extractMarkdownRules`).
     - Used in Branch Compare & Commit Analysis via 4 selectable modes: `Default Mode`, `Select Specific .md File` (dropdown), `Auto-Match by Language`, or `None`.

---

## 4. Database Schema (`data/code-checker.db`)

- `repositories`: Connected GitHub/GitLab repositories, encrypted read-only tokens, tracked branch, auto-review/Slack flags, webhook secret.
- `code_reviews`: Commit and branch-diff reviews (`review_type`, `base_branch`, `target_branch`, `commits_count`, `risk_score`, `production_verdict`, `diff_files_json`, `commits_json`, `major_changes_json`, `risk_breakdown_json`, `applied_standards_json`).
- `findings`: Line-level static & AI findings linked to `code_reviews` and `repositories`.
- `coding_standards`: Uploaded/created `.md` guidelines per language with `is_default` flag and extracted rule count.
- `slack_notifications`: Delivery attempts, HTTP status, Block Kit JSON payload, and error logs.
- `app_settings`: Encrypted AI/Slack/OAuth secrets, `riskScoringPolicyJson`, `customRecommendationsJson`, and polling configuration.
- `oauth_states`: Short-lived OAuth CSRF state records.

---

## 5. Key API Endpoints

- `GET /api/health` — Backend health check
- `GET /api/dashboard/analytics` — KPI & chart analytics by date range
- `GET / POST / PATCH / DELETE /api/repositories` — Repository management
- `POST /api/repositories/test-connection` & `POST /api/repositories/:id/test` — Connectivity & read-only scope check
- `GET /api/repositories/:id/branches` — Fetch repository branches
- `POST /api/repositories/:id/analyze` — Analyze latest commit vs parent
- `POST /api/repositories/:id/compare-branches` — Compare two branches with `.md` standards & high-risk Slack auto-send
- `GET /api/reviews`, `GET /api/reviews/:id`, `POST /api/reviews/:id/rerun`, `POST /api/reviews/:id/send-slack`, `POST /api/reviews/recalculate-scores`
- `GET / POST / PATCH / DELETE /api/standards`, `GET /api/standards/:id` — Manage language `.md` coding standards
- `GET /api/slack/logs`, `POST /api/slack/test`, `POST /api/slack/logs/:id/retry`
- `GET / PUT /api/settings`, `POST /api/settings/seed-sample`
- `GET /api/oauth/:provider/start`, `GET /api/oauth/:provider/callback`, `GET /api/oauth/session/:key`
- `POST /api/webhooks/github/:repoId`, `POST /api/webhooks/gitlab/:repoId`

---

## 6. Scripts & Verification

```bash
npm run install:all   # Install root, server, and client dependencies
npm run dev           # Start API (port 4000) and React UI (port 5173)
npm test              # Run backend unit tests (node:test via tsx)
npm run build         # Type-check & build server (tsc) and client (tsc -b && vite build)
npm start             # Run compiled production backend
```

---

## 7. Feature & Change Log

> Update this section whenever adding a new feature or modifying existing functionality.

- **2026-12-08 — Initial Platform & Commit-vs-Parent Analyzer:**
  - GitHub & GitLab read-only repo onboarding (PAT/OAuth), commit-vs-parent diff engine, built-in static risk rules + optional external LLM support, Dashboard KPIs & 6 Recharts visualizations, Slack Block Kit alerts, push webhooks, and polling scheduler.
- **2026-12-08 — Two-Branch Comparison & Major Production Impact Analyzer:**
  - Added GitHub & GitLab branch-to-branch comparison (`fetchBranchComparison`, `runBranchComparisonReview`), 7-area `detectMajorProductionChanges` engine with pre-deploy rollout checklists, commit list inspection, and branch-diff Slack payloads.
- **2026-12-08 — Production Risk Score Upgrade & Policy Controls:**
  - Added `calculateProductionRiskScore` combining findings, major production areas, blast radius, AI adjustments, and verdict-score consistency floors; added `RiskScoreBreakdownCard`, configurable weights/thresholds in Settings, and `POST /api/reviews/recalculate-scores`.
- **2026-12-08 — Language `.md` Coding Standards & Settings Suggestions Hub:**
  - Added `coding_standards` persistence, `/api/standards` CRUD, `extractMarkdownRules` / `evaluateMarkdownStandardsOnComparison` (offline + LLM enforcement), `Default Mode` + dropdown selection during branch checks, preset `.md` templates, and custom recommendation builder inside Settings (`MdSuggestionsSection`).
- **2026-12-08 — Connected UX, Repo Compare Popup & Unified Reviews/Slack Module:**
  - Added full `.gitignore` structure, moved branch comparison into an in-repository popup (`RepoBranchCompareModal`), unified Code Reviews and Slack Alerts into `ReviewsAndSlackView` with high-risk bulk/row Slack actions and `sendSlackIfHighRisk`, and pinned `Settings & .md Standards` to the bottom of the sidebar.
- **2026-12-08 — Static Viewport-Locked Sidebar Layout:**
  - Locked the desktop sidebar (`lg:h-screen lg:sticky lg:top-0`) and isolated page scrolling to the main content pane (`lg:h-screen lg:overflow-y-auto`) with text truncation guards so sidebar width, layout, and bottom Settings/Connect actions stay completely static regardless of page height or page data.
