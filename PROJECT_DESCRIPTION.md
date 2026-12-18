# CodeGuard AI — Project Description & Feature Specification

> [!IMPORTANT]
> **Mandatory Living Documentation Rule (Developers & AI Agents):**
> Whenever you **implement a new feature**, **change an API/DB schema**, or **update existing UI/backend behavior** in this repository, you **MUST update this `PROJECT_DESCRIPTION.md` file** (Folder Structure, Modules & Capabilities, Schema/API lists, and the **Feature & Change Log** below) as part of the same task. This file is the single project-wide reference so any developer or AI agent can immediately understand the entire architecture and current behavior.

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
├── package.json                 # Root workspace scripts (dev, build, start, test, install:all, checkers:install)
├── README.md                    # Quick start & overview
├── PROJECT_DESCRIPTION.md       # Complete living project description & feature tracker (this file)
├── data/                        # Runtime SQLite DB, uploaded workspaces & local checker binaries (gitignored)
│
├── server/
│   ├── package.json
│   ├── tsconfig.json
│   ├── checkers/                # Local checker profiles & ESLint config (eslint.config.mjs, python.md, php-laravel.md, csharp-unity.md, javascript-typescript.md)
│   └── src/
│       ├── index.ts             # Express HTTP server, Helmet/CORS, API routes, scheduler lifecycle
│       ├── config/env.ts        # Centralized environment config loader
│       ├── scripts/
│       │   └── installLocalCheckers.ts # Installs local ESLint, Ruff, PHPCS & Laravel Pint under data/checkers/
│       ├── types/index.ts       # Shared backend TypeScript domain interfaces
│       ├── utils/
│       │   ├── crypto.ts        # AES-256-GCM encryption/decryption for tokens & webhooks
│       │   ├── logger.ts        # Structured server logger
│       │   └── zipBuilder.ts    # Pure-Node ZIP archive builder for Web VS Code approved fix downloads
│       ├── db/
│       │   └── database.ts      # SQLite schema, migrations, analytics queries, and CRUD layer
│       ├── services/
│       │   ├── analyzer.test.ts          # Unit & integration tests (node:test via tsx)
│       │   ├── authService.ts            # Registration, login, session tokens & 10-char User ID generation
│       │   ├── codeAnalyzer.ts           # Static diff rules, Major Production Changes, Risk Score engine, LLM runner & AI fix synthesis
│       │   ├── codeSuggestionEngine.ts   # Deterministic + TS-verified code fix generation & 1-commit/zip bundling
│       │   ├── gitignoreHelper.ts        # `.gitignore` parser & matcher (globs, dir-only, negations, nested rules)
│       │   ├── gitProvider.ts            # GitHub & GitLab connection tests, OAuth, commit & branch-diff fetching
│       │   ├── issueLifecycle.ts         # Deduplication, commit-by-commit topic lifecycle, & log metric syncing
│       │   ├── localFolderProvider.ts    # Local Git/non-Git folder browse/scan, upload persistence & .gitignore filtering
│       │   ├── localLintService.ts       # Local ESLint/Ruff/PHPCS/Pint/dotnet-format runner scoped to changed diff lines
│       │   ├── markdownStandardParser.ts # Extracts & enforces coding rules from uploaded .md files/folders
│       │   ├── mdGenerator.ts            # Dynamic AI/template coding standard .md generator
│       │   ├── repositoryContextService.ts # Builds & syncs per-project `.md` context (`repositoryContextMarkdown`)
│       │   ├── reviewMemoryService.ts    # Personal `review-activity-memory.md` tracking across checks & fixes
│       │   ├── reviewOrchestrator.ts     # Commit & branch-diff orchestration, owner-scoped recalculation & polling
│       │   ├── scheduler.ts              # Configurable background commit polling worker
│       │   └── slackService.ts           # Slack Block Kit formatter, webhook/bot delivery, and retry handler
│       └── routes/
│           ├── auth.ts                   # Register, login, logout, /me
│           ├── dashboard.ts              # GET /api/dashboard/analytics
│           ├── gitCredentials.ts         # Saved GitHub/GitLab username & key CRUD, verify, default toggle
│           ├── oauth.ts                  # Read-only GitHub & GitLab OAuth handshake & session exchange
│           ├── repositories.ts           # Repo/local upload CRUD, test, branches, analyze, compare, share, resolve topics
│           ├── reviews.ts                # Review listing, detail, rerun, send-slack, suggestions approve/reject/commit/zip
│           ├── settings.ts               # Runtime settings, risk policy, custom recommendations, sample seed
│           ├── slack.ts                  # Slack delivery logs, test notification, retry
│           ├── standards.ts              # Language .md coding standards CRUD, folder bundling, share & batch review
│           └── webhooks.ts               # GitHub & GitLab push webhook receivers
│
└── client/
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts
    ├── public/                  # SVG app icons & site.webmanifest
    └── src/
        ├── App.tsx                       # App shell, navigation, auth/fullscreen VS Code routing, theme toggle, cross-tab sync
        ├── types.ts                      # Frontend TypeScript interfaces
        ├── api/client.ts                 # Typed fetch API client
        ├── context/
        │   ├── PopupContext.tsx          # Confirmation modal (`confirmPopup`) & Toast queue (`showToast` / `notifyPopup`)
        │   └── ThemeContext.tsx          # Global Light/Dark & primary accent theme state provider
        ├── theme/
        │   └── themeManager.ts           # Runtime CSS variable theme & accent palette manager
        ├── utils/
        │   ├── clipboard.ts              # Safe clipboard copy helper with fallback
        │   ├── gitignore.ts              # Client-side `.gitignore` parser for folder uploads
        │   ├── mdUpload.ts               # Project & `.md` file/folder picker + drag-and-drop readers
        │   ├── reviewLifecycleWarning.ts # Unfixed-issue warnings, clean-review fix guards & Slack toast helper
        │   └── vscodeLauncher.ts         # New-tab VS Code launcher + BroadcastChannel/storage cross-tab sync
        └── components/
            ├── AppIcons.tsx              # Brand & UI SVG icon components
            ├── AuthView.tsx              # Login / signup UI
            ├── Badges.tsx                # Severity, verdict, provider, status, and Slack badges
            ├── BranchCompareView.tsx     # Two-branch diff workspace, .md selector, Slack auto-alert mode
            ├── CheckOptionsBar.tsx       # Unified AI model & `.md` coding standard selector
            ├── CommonPopupModal.tsx      # Confirmation popup modal
            ├── DashboardView.tsx         # KPI cards, 6 Recharts visualizations, spotlight & recent findings
            ├── DiffFilesViewer.tsx       # Collapsible unified hunk diff viewer
            ├── FindingsList.tsx          # Line-level findings list with production impact & fixes
            ├── FolderDropzone.tsx        # Drag & drop + website-native folder picker, multi-file upload & file confirmation modal
            ├── FullScreenVsCodePage.tsx  # Full-screen standalone Web VS Code workbench tab
            ├── GitCredentialsPanel.tsx   # Manage saved GitHub/GitLab usernames & access keys
            ├── IssueLifecycleBanner.tsx  # Deduplication & issue-topic resolution notice banner
            ├── MajorChangesPanel.tsx     # Production impact areas & pre-deploy rollout checklists
            ├── MdSuggestionsSection.tsx  # Suggested .md templates & custom recommendation builder
            ├── ModalFrame.tsx            # Shared accessible modal container
            ├── RepoBranchCompareModal.tsx# Per-repo modal wrapper for BranchCompareView
            ├── RepoIssuesView.tsx        # Unified repository details (Past Logs, Open Topics, Single/Compare Checks)
            ├── RepoOnboardingModal.tsx   # User-friendly Add/Edit & Delete modal (GitHub, GitLab, Local Folder upload)
            ├── RepositoriesView.tsx      # Connected repos/folders workspace with top Check Agent bar & Access Tokens panel
            ├── RepositoryCard.tsx        # Modular 2-column repo card with health tiles & quick action row
            ├── ReviewDetailModal.tsx     # Full review inspector modal
            ├── ReviewsAndSlackView.tsx   # Unified Code Reviews & Slack Alerts module
            ├── ReviewsView.tsx           # Review history table, filters, bulk/single Slack send, recalculate scores
            ├── RiskPolicyPanel.tsx       # Dropdown Policy Preset & Issue Thresholds, switch-based Release Guardrails & tester
            ├── RiskScoreBreakdownCard.tsx# Transparent 0–100 risk score factor breakdown & progress bar
            ├── SettingsView.tsx          # 4-tab Settings hub (AI, Release & Risk Policy, `.md` Coding Standards, Git Accounts & Polling)
            ├── ShareRepoModal.tsx        # Share repositories & view users with access / private verification
            ├── ShareStandardModal.tsx    # Share `.md` coding standards by 10-character User ID
            ├── SlackView.tsx             # Slack webhook/bot config, test alert, delivery logs & payload viewer
            ├── StandardsView.tsx         # Language `.md` coding standards upload, edit, preview, & Default Mode
            ├── StatusBanner.tsx          # Shared inline status alert banner (`ok`, `err`, `warning`, `info`)
            ├── ToastContainer.tsx        # Non-blocking top-right toast notifications (`info`, `success`, `warning`, `danger`)
            └── WebVsCodeReviewPanel.tsx  # Interactive Web VS Code workbench (Split Diff, Live Editor, Approve/Reject, Commit/.zip)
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

### 3.4 Production Risk Score & Count-Based Release Policy (`calculateProductionRiskScore` + `RiskPolicyPanel`)
- Produces a verdict (`SAFE_TO_DEPLOY`, `NEEDS_REVIEW`, `BLOCK_PRODUCTION`) and calibrated `0–100` `RiskScoreBreakdown`:
  - **Configurable Issue Count Rules (Recommended):** Set exact finding counts (`0 = Off`) for `Block Production` (`blockCriticalCount`, `blockHighCount`, `blockMediumCount`, `blockLowCount`) and `Needs Review` (`reviewCriticalCount`, `reviewHighCount`, `reviewMediumCount`, `reviewLowCount`).
  - **Additional Blockages:** `blockOnCriticalAreaChanges`, `reviewOnMajorChanges`, and `maxDeletedFilesBeforeBlock` (non-test deleted files limit).
  - **Score Breakdown Factors:** Line-level findings, Major Production Areas (`critical` `+20`, `high` `+10`, `medium` `+4`), Change Blast Radius (up to `+15`), AI Contextual Adjustment (`-10` to `+20`), and verdict-consistent score alignment.
- **Owner-Scoped Sync:** Policies always apply per repository owner (`repo.ownerUserId`). Saving settings via `PUT /api/settings` automatically calls `recalculateAllReviewScores(userId)` to refresh verdicts/scores across all owned projects and updates each owned project's `.md` context (`syncProjectPolicyAndStatusMarkdown`), without altering shared projects owned by other users.
- Manual re-scoring is also available via `POST /api/reviews/recalculate-scores`.

### 3.5 Unified Reviews & Slack Alerts Module (`ReviewsAndSlackView`)
- Combines **Code Reviews & Risk Alerts** and **Slack Alerts & Delivery Logs** into one connected workspace:
  - Filter reviews by repository, type (`Commit Reviews` / `Branch Diffs`), status, severity (`At Risk`, `Has Critical`, `Has High`), and search query.
  - Unsent high-risk alert banner with one-click **Send High-Risk Alerts to Slack** bulk dispatch and per-row **Slack / Resend** buttons.
  - Slack configuration (Incoming Webhook URL or Bot OAuth Token, target channel, minimum severity threshold, global toggle), **Send Test Message**, payload preview modal, and one-click retry on failed deliveries.

### 3.6 Settings, Release & Risk Policy & `.md` Coding Standards Hub (Bottom-Pinned Sidebar)
- Pinned at the bottom of the sidebar (`Settings & .md Standards`), organized into four focused tabs:
  1. **AI Engine**: Configure external AI agent API keys (`OpenAI`, `Google Gemini`, `Anthropic Claude`, `Custom OpenAI-Compatible`), test key connectivity, and manage encrypted per-user provider keys.
  2. **Release & Risk Policy (`RiskPolicyPanel`)**:
     - **Policy Preset** dropdown inside the **Issue Thresholds** section (`Balanced (Recommended)`, `Strict`, `Relaxed`, `Review Only`, or `Custom`) that auto-updates all thresholds and guardrails below, with inline conflict detection (`Align limits`) when Block < Review.
     - **Issue Thresholds** table using clean dropdowns (`Off`, `1+ issues`, …, `Custom...` with inline numeric input) for **Ask for Review** and **Block Release** across `Critical`, `High`, `Medium`, and `Low` severities.
     - **Release Guardrails** bottom section using toggle switches for **Block critical area changes**, **Flag major changes for review**, and **Block bulk source file deletions** (with an inline file-count input when enabled), plus collapsible **Test Policy Behavior** (inputs + switch) and **Score Weights & Thresholds (Advanced)** sections.
     - Saving automatically updates owned project statuses and syncs each owned project's `.md` context file.
  3. **Coding Standards (`.md`) (`StandardsView` + `MdSuggestionsSection`)**:
     - **Suggested Language `.md` Templates** & AI generator (`mdGenerator.ts`), **Add New Custom Recommendation**, and **Language `.md` Standards Manager** with **Default Mode** (`isDefault`), folder bundling, and 10-char User ID sharing (`ShareStandardModal`).
  4. **Git Accounts & Polling**: Saved encrypted GitHub/GitLab credentials (`GitCredentialsPanel`) and automatic commit polling interval (`pollIntervalSeconds`).

### 3.7 Local Checkers, Noise Filtering & Verified Code Suggestions (`localLintService`, `codeAnalyzer`, `codeSuggestionEngine`)
- **Local Repository Checkers (`localLintService.ts` + `server/checkers/`):** Runs ESLint (JavaScript/TypeScript with browser, Node, and `webextensions` globals plus `_`-prefixed unused var ignores), Ruff (Python), PHP_CodeSniffer + Laravel Pint (PHP), and `dotnet format` (C# / Unity) strictly scoped to added diff lines (`filterFindingsToChangedLines`).
- **Low-Noise Diff & Standard Filtering:** Skips code-pattern rules on documentation/asset files (`README.md`, `*.md`, `*.css`, `*.svg`, lockfiles), ignores safe `innerHTML = ''` clears, skips `console.log` rules inside dedicated logger files (`log-helper`/`logger`), ignores conflicting `unknown`/`fetch` prose tokens in `markdownStandardParser.ts`, scopes `react` rules to `.tsx`/`.jsx`, caps repetitive style findings, and deduplicates overlapping `LINT-*`, `DIFF_RULES`, `MD-*`, and `AI-*` findings via `inferFindingTopicKey`.
- **Verified Code Suggestions (`codeSuggestionEngine.ts`):** Generates syntax- and TypeScript-compiler-verified (`createTsCandidateVerifier`) suggestions across static rules, `MD-*` path aliases (`tsconfig.json` `paths`/`baseUrl`), `MD-*` `> N` char line wrapping, `var` -> `const`/`let`, `Record<string, string>`/`unknown` type-safety fixes, and `LINT-no-unused-vars`/`no-useless-escape`/`no-extra-boolean-cast`, backed by parallel `synthesizeMissingAiSuggestions` second-pass AI synthesis.

---

## 4. Database Schema (`data/code-checker.db`)

- `repositories`: Connected GitHub/GitLab/local repositories, encrypted tokens, tracked branch, auto-review/Slack flags, webhook secret, `owner_user_id`, `git_credential_id`, `git_username`.
- `user_git_credentials`: Saved encrypted GitHub & GitLab access tokens and `@gitUsername` accounts per user (`is_default`, `last_verified_at`).
- `users`, `user_sessions`, `user_settings`: User profiles with unique 10-character `user_code`, revocable SHA-256 session tokens, and per-user runtime/AI/Slack settings.
- `repository_shares` & `coding_standard_shares`: ID-gated sharing with permission status (`active` / `pending_verification`) and method (`public`, `recipient_key_verified`, `owner_granted`).
- `code_reviews`, `findings`, `code_suggestions`, `repo_issue_topics`: Commit and branch-diff reviews, line findings, Web VS Code suggestions (`pending` / `approved` / `rejected` / `committed`), and open/resolved issue lifecycle tracking.
- `coding_standards`: Uploaded/created `.md` guidelines per language (and personal review-activity memory) with `is_default` flag and extracted rule count.
- `slack_notifications`: Delivery attempts, HTTP status, Block Kit JSON payload, and error logs.
- `app_settings` & `oauth_states`: Encrypted fallback settings and short-lived OAuth CSRF state records.

---

## 5. Key API Endpoints

- `GET /api/health` — Backend health check
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` — Session auth & 10-char User ID
- `GET /api/dashboard/analytics` — KPI & chart analytics by date range
- `GET / POST / PATCH / DELETE /api/git-credentials`, `POST /api/git-credentials/:id/verify`, `POST /api/git-credentials/:id/default` — Saved GitHub/GitLab usernames & keys
- `GET / POST / PATCH / DELETE /api/repositories` — Repository CRUD (with credential auto-save/sync)
- `GET /api/repositories/local-browse`, `POST /api/repositories/local-scan` — Website-native local directory browsing and `.gitignore`-first upload preview scan
- `POST /api/repositories/upload-local`, `POST /api/repositories/:id/upload-local` — Local folder upload (respecting `.gitignore` and preserving non-`.gitignore` files)
- `POST /api/repositories/:id/share`, `DELETE /api/repositories/:id/share/:targetUserId`, `POST /api/repositories/:id/verify-share-access`, `POST /api/repositories/:id/grant-share-access` — Permission-gated sharing
- `GET /api/repositories/:id/issue-topics`, `GET /api/repositories/:id/issues-overview`, `POST /api/repositories/:id/issue-topics/:topicId/resolve` — Open/fixed topic ledger & manual solve
- `POST /api/repositories/test-connection` & `POST /api/repositories/:id/test` — Connectivity & read-only scope check
- `GET /api/repositories/:id/branches` — Fetch repository branches
- `POST /api/repositories/:id/analyze` — Analyze latest commit/folder vs parent
- `POST /api/repositories/:id/compare-branches` — Compare two branches with `.md` standards & high-risk Slack auto-send
- `GET /api/reviews`, `GET /api/reviews/:id`, `POST /api/reviews/:id/rerun`, `POST /api/reviews/:id/send-slack`, `POST /api/reviews/recalculate-scores`
- `GET /api/reviews/:id/suggestions`, `PATCH /api/reviews/:id/suggestions/:sugId`, `POST /api/reviews/:id/suggestions/bulk-status`, `POST /api/reviews/:id/suggestions/commit`, `POST /api/reviews/:id/suggestions/download`, `GET /api/reviews/:id/suggestions/file-content` — Web VS Code suggestions & resolution workflow
- `GET / POST / PATCH / DELETE /api/standards`, `POST /api/standards/upload-files`, `POST /api/standards/review-all-repos`, `POST /api/standards/:id/share` — Manage language `.md` coding standards & batch checks
- `GET /api/slack/logs`, `POST /api/slack/test`, `POST /api/slack/logs/:id/retry`
- `GET / PUT /api/settings`, `POST /api/settings/seed-sample` — Load/update user settings (with `policySync` recalculation for all owned projects & project `.md` files)
- `GET /api/oauth/:provider/start`, `GET /api/oauth/:provider/callback`, `GET /api/oauth/session/:key`
- `POST /api/webhooks/github/:repoId`, `POST /api/webhooks/gitlab/:repoId`

---

## 6. Scripts & Verification

```bash
npm run install:all      # Install root, server, and client dependencies
npm run checkers:install # Install local ESLint, Ruff, PHPCS & Laravel Pint checkers under data/checkers/
npm run dev              # Start API (port 4000) and React UI (port 5173)
npm test                 # Run backend unit tests (node:test via tsx)
npm run build            # Type-check & build server (tsc) and client (tsc -b && vite build)
npm start                # Run compiled production backend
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
- **2026-12-08 — Local Folder Repositories (Git & Non-Git) + Folder Update:**
  - Added `local` provider support via `localFolderProvider.ts` (auto-detecting `.git` local branches/commits vs non-Git filesystem snapshot diffs), SQLite schema migration for `local` provider & snapshots, and **Update Folder** editing directly on repository cards.
- **2026-12-08 — Local `.md` Guidelines Folder & All-Repo Batch Review:**
  - Added `scanMarkdownFolder` and `loadSingleMarkdownFileFromPath` in `markdownStandardParser.ts`, `'folder'` mode in `StandardSelectionMode`, `defaultMdFolderPath` in Settings, `POST /api/standards/scan-folder`, `POST /api/standards/import-folder`, and `POST /api/standards/review-all-repos` to check all repositories (and branch comparisons) using an entire `.md` folder or a single selected `.md` file.
- **2026-12-08 — Restructured Settings UI & Dynamic AI `.md` Generator:**
  - Reorganized `SettingsView` into four clear sub-tabs (`AI Engine`, `Risk Score Policy` with live verdict zone bar, `Coding Standards (.md)` with 3-step workflow, and `Git OAuth & Polling`).
  - Added `mdGenerator.ts` (`generateAiCodingStandard`, `SUGGESTED_LANGUAGE_PROFILES`), `GET /api/standards/suggested-profiles`, and `POST /api/standards/generate-ai` using configured external LLMs (`invokeLlmPrompt`) or dynamic multi-pool + custom-recommendation synthesis; converted `Suggested Language .md Files` in `MdSuggestionsSection` into compact one-line rows with **AI Generate & Add**, **Recreate by AI**, custom language generator bar, and live AI preview drawer.
- **2026-12-08 — Direct Multi-File, Folder Picker & Drag-Drop `.md` Upload:**
  - Added `POST /api/standards/upload-files` in `standards.ts` with `guessLanguageFromMarkdown` and `isIgnoredMarkdownRelativePath` in `markdownStandardParser.ts` to persist single files, multi-file selections, and uploaded folders directly into `coding_standards` (extracting automated check rules on upload).
  - Created `client/src/utils/mdUpload.ts` (`readSelectedMarkdownFiles`, `readDroppedMarkdownItems`) and wired **Upload `.md` Files**, **Upload `.md` Folder** (`webkitdirectory`), and recursive Drag & Drop in both `StandardsView` and `MdSuggestionsSection`.
- **2026-12-08 — Issue Topic Deduplication, New-Commit Filtering & Auto-Resolution Lifecycle:**
  - Added `repo_issue_topics` table and `issue_lifecycle_json` in `database.ts` plus `issueLifecycle.ts` (`checkDuplicateCommitAttempt`, `reconcileCommitIssueTopics`) wired into `reviewOrchestrator.ts` for both regular commit checks and branch comparisons.
  - Same-commit re-checks return the existing review with an *"Already Raised Earlier — Code Not Fixed Yet"* notice instead of creating duplicates; fixed issues in a new commit are resolved and removed from open topics; new commits introducing new failures surface **only the new commit's issue topics**.
  - Added `IssueLifecycleBanner.tsx` to `BranchCompareView` and `ReviewDetailModal`, active raised topic counts on `RepositoriesView`, and `GET /api/repositories/:id/issue-topics`.
- **2026-12-08 — AI Model Catalog Dropdown, Default Auto-Model & Timeout/Fallback Resilience:**
  - Added `PROVIDER_MODEL_CATALOG` and `resolveModelCandidates` in `codeAnalyzer.ts` plus `18s` request timeouts and automatic per-provider model fallback chains in `invokeLlmPrompt` so code reviews and `.md` generation never hang or fail silently on a single model.
  - Exposed `modelCatalog` via `GET/PUT /api/settings`, defaulted `aiModel` to `'default'` in `database.ts`, and replaced the static text box in `SettingsView` with a provider-aware **AI Model Name** dropdown (including **Default Model (Auto-Select & Safe Fallback)** for every provider plus a custom model ID option).
- **2026-12-08 — Path-Free Drag & Drop + Folder Upload Across All Local File Sections:**
  - Added `POST /api/repositories/upload-local` and `POST /api/repositories/:id/upload-local` backed by `saveUploadedLocalWorkspace` (`localFolderProvider.ts`) and generalized `mdUpload.ts` (`readSelectedProjectFiles`, `readDroppedProjectItems`, plus `.md` helpers).
  - Created reusable `FolderDropzone.tsx` (Folder Picker, Multi-File Picker, and Drag & Drop) and integrated it into `RepoOnboardingModal` (Local Folder project upload/update), `BranchCompareView` (`standardMode: 'folder'`), `RepositoriesView` (batch `.md` review bar), and `MdSuggestionsSection` so users never have to manually enter filesystem paths.
- **2026-12-08 — Strict GitHub/GitLab Repository Verification & Reusable Common Popup UI:**
  - Enforced strict host validation in `parseGitRepositoryUrl` (`gitProvider.ts`) and live `testRepositoryConnection` verification inside `POST /api/repositories` and `PATCH /api/repositories/:id` (`repositories.ts`) so invalid or inaccessible GitHub/GitLab repos are rejected before saving.
  - Created reusable `CommonPopupModal.tsx` supporting configurable title/message/detail, Yes/No defaults, or custom button arrays, replacing all native browser `confirm()` popups in `RepositoriesView` and `StandardsView`.
- **2026-12-08 — Global Local Popup System (`PopupProvider`) & Single-Unit `.md` Folder Bundling:**
  - Added global `PopupContext` / `usePopup` (`client/src/context/PopupContext.tsx`) mounted in `main.tsx` so all confirmation and notification popups render exclusively via the in-app `CommonPopupModal` local popup system without browser popups.
  - Added `bundleMarkdownFolderStandard` and `@md-file` per-section language scoping in `markdownStandardParser.ts` and updated `/api/standards/upload-files`, `/scan-folder`, and `/import-folder` plus `StandardsView`, `MdSuggestionsSection`, `BranchCompareView`, and `RepositoriesView` so uploading or selecting an `.md` folder displays and attaches as **one unified folder option** instead of individual files.
- **2026-12-08 — Per-Repo & Popup `.md` Standard + Settings AI Model Check Selectors:**
  - Added optional per-check `aiProvider` & `aiModel` override support across `analyzeCommitComparison` (`codeAnalyzer.ts`), `reviewOrchestrator.ts`, `/api/repositories/:id/analyze`, `/compare-branches`, `/api/reviews/:id/rerun`, and `/api/standards/review-all-repos`.
  - Created reusable `CheckOptionsBar.tsx` providing a unified **`.md` Coding Standard Check** dropdown (Default, Auto-Match, Folder Upload, AI Only, plus direct selection of any uploaded `.md` file or bundled folder) alongside an **AI Check Model (From Settings)** dropdown defaulting to the active Settings AI setup and listing available models from Settings.
  - Integrated `CheckOptionsBar` across the normal Repositories page (`RepositoriesView` per-repo cards & batch bar), the inner big branch comparison popup (`RepoBranchCompareModal` / `BranchCompareView`), and `ReviewDetailModal`.
- **2026-12-08 — UI Overlap Fixes & Reusable Status/Modal Components:**
  - Created reusable `StatusBanner.tsx` and `ModalFrame.tsx` shared across `RepositoriesView`, `RepoBranchCompareModal`, `ReviewDetailModal`, `StandardsView`, `MdSuggestionsSection`, and `SlackView`.
  - Fixed responsive wrapping, long URL/filename truncation/breaking (`min-w-0`, `break-all`), compact dropdown widths in `CheckOptionsBar`, and Recharts X/Y axis label clipping & overlap in `DashboardView`.
- **2026-12-08 — High-Contrast Obsidian-Navy Dark Theme & Data Visibility Upgrade:**
  - Updated `client/src/index.css` `@theme` palette tokens (`slate-950` `#0b1220`, `slate-900` `#131d33`, `slate-800` `#1f2d47`, `slate-700` `#334666`) and lifted muted foreground shades (`slate-500` `#9baac2`, `slate-400` `#bcc8dc`, `slate-300` `#d6e0f0`, `slate-200` `#e9eff8`) alongside accessible `:focus-visible` outlines and refined scrollbars.
  - Upgraded data visibility across `ReviewsView`, `DashboardView`, `SlackView`, `DiffFilesViewer`, and `Badges` (table headers, timestamps, commit messages/hashes, diff line numbers, status badges, and chart axes/tooltips) while preserving full UI structure.
- **2026-12-08 — User Authentication, Unique 10-Character User ID & Restricted Repository Sharing:**
  - Added `users`, `user_sessions`, and `repository_shares` tables plus `owner_user_id` ownership column on `repositories` (`database.ts`), scrypt password hashing, SHA-256 revocable session tokens, and collision-checked unique 10-character uppercase alphanumeric `userCode` generation (`authService.ts`, `middleware/auth.ts`, `routes/auth.ts`).
  - Protected workspace routes (`dashboard`, `repositories`, `reviews`, `slack`, `settings`, `standards`, `oauth/start`, `oauth/session`) via `requireAuth` and isolated repositories, analytics, reviews, issue topics, and Slack logs per user while leaving webhooks and OAuth callbacks functional.
  - Added strict ID-only remote repository sharing (`POST /api/repositories/:id/share`, `DELETE /api/repositories/:id/share/:targetUserId`) requiring the recipient's exact 10-character User ID, while strictly blocking sharing of `local` repositories and uploaded local files (`provider === 'local'`).
  - Added `AuthView.tsx`, `ShareRepoModal.tsx`, sidebar profile & copyable 10-character User ID card with **Logout** in `App.tsx`, and owner/shared guards + `"Private (Local Only)"` badges in `RepositoriesView.tsx`.
- **2026-12-09 — Saved Git Accounts/Keys, Permission-Gated Sharing & Unified Repo Details:**
  - Added `user_git_credentials` table and `/api/git-credentials` routes (`gitCredentials.ts`) + `GitCredentialsPanel.tsx` to save, verify, label, and set default GitHub/GitLab usernames and keys, with auto-save from repository add/edit modals and VS Code commit keys.
  - Upgraded sharing so public repositories share immediately, local folders remain unshareable, private repositories require recipient PAT verification (`verify-share-access`) or explicit owner grant (`grant-share-access`), recipients see **Shared With You** tags, and senders see **Users With Access**.
  - Added Web VS Code workbench (`WebVsCodeReviewPanel.tsx` + `FullScreenVsCodePage.tsx`) supporting split diff, live editing, **Final Approve & Download (.zip)**, **Final Approve & Create 1 Commit**, and personal `review-activity-memory.md` (`reviewMemoryService.ts`).
  - Unified single-branch and two-branch comparison cleanly inside `RepoIssuesView`, moved agent/standard selection to a single top toolbar in `RepositoriesView`, and removed OAuth App manual config UI in favor of clear account/token onboarding.
- **2026-12-10 — Deduplicated Review Log Guards, Redesign, Toast System, Cross-Tab Sync & `.gitignore` Filtering:**
  - Updated `reviewOrchestrator.ts` and `issueLifecycle.ts` so unfixed re-checks preserve existing raised logs (instead of creating duplicates, wiping findings to `SAFE_TO_DEPLOY`, or inserting `failed / NEEDS_REVIEW` logs on pre-analysis fetch/rate-limit errors) and recalculate `code_reviews` verdicts/counts cleanly when issues are fixed (`updateReviewAfterFixes`, `resolveTopicManuallyAndSyncReview`).
  - Extracted modular `RepositoryCard.tsx` with 3-tile health metrics and clean multi-action bar (**Scan/Check**, **See Logs & Fix**, **Compare & Branches**), moved repository deletion inside `RepoOnboardingModal.tsx` (with `CommonPopupModal` raised to `z-[70]`), and kept completed/clean reviews focused without auto-expanding code diffs (`DiffFilesViewer.tsx`) or fix editors (`hasPendingReviewFixes`).
  - Fixed Web VS Code **Approve All / Reject All** enablement across `pending`/`approved`/`rejected` states, preserved inner/outer scroll positions on approve/reject clicks, and added cross-tab sync (`vscodeLauncher.ts`) so changes finished in a new VS Code tab reflect live in Logs and Repo pages.
  - Added `ToastContainer.tsx` and upgraded `PopupContext` (`showToast` / `notifyPopup`) so informational alerts display non-blocking toasts instead of blocking modals.
  - Added root and nested `.gitignore` parsing (`client/src/utils/gitignore.ts`, `mdUpload.ts`, `server/src/services/gitignoreHelper.ts`, `localFolderProvider.ts`) so gitignored files are automatically excluded during local folder upload and directory scanning.
- **2026-12-16 — Website-Native Folder Upload, Strict `.gitignore` Preservation & Count-Based Owner Policy Sync:**
  - Replaced native browser folder confirmation popups (`webkitdirectory` / `showDirectoryPicker` on project uploads) in `FolderDropzone.tsx` with CodeGuard's in-app **Choose Project Folder** modal (`GET /api/repositories/local-browse`, `POST /api/repositories/local-scan`) and **Confirm Selected Files Upload** preview popup showing file count, total size, skipped counts, and full file list.
  - Updated `mdUpload.ts` and `localFolderProvider.ts` (`scanFolderWithGitignoreStats`, `saveUploadedLocalWorkspace`) so `.gitignore` rules are evaluated first while keeping all non-`.gitignore` folders and files (including `dist/`, `build/`, `vendor/`, and empty files) up to `1500` files / `1 MB` per file / `10 MB` total payload.
  - Upgraded `RiskScoringPolicy` (`server/src/types/index.ts`, `client/src/types.ts`, `database.ts`, `codeAnalyzer.ts`) with user-friendly configurable count rules (`blockCriticalCount`, `blockHighCount`, `blockMediumCount`, `blockLowCount`, `reviewCriticalCount`, `reviewHighCount`, `reviewMediumCount`, `reviewLowCount`, `blockOnCriticalAreaChanges`, `reviewOnMajorChanges`, `maxDeletedFilesBeforeBlock`) and redesigned Settings via `RiskPolicyPanel.tsx`.
  - Enforced project-owner policy scoping across `analyzeCommitComparison` (`policyUserId`), `reviewOrchestrator.ts`, and `issueLifecycle.ts` (`syncReviewAfterTopicResolution`), and wired `PUT /api/settings` (`settings.ts`) to automatically call `recalculateAllReviewScores(userId)` and `syncProjectPolicyAndStatusMarkdown` (`repositoryContextService.ts`) so owned project statuses and project `.md` context files update immediately on save.
  - Closed suggestion-coverage gaps between raised findings and generated code changes (`codeSuggestionEngine.ts`, `codeAnalyzer.ts`, `reviewOrchestrator.ts`): added verified candidate rules across `SEC-SECRET-KEY`, `SEC-SQL-INJECTION`, `SEC-RCE-EVAL`, `SEC-CORS-WILDCARD`, `SEC-XSS-HTML`, `SEC-SENSITIVE-LOG`, `PROD-PROCESS-EXIT`, `PROD-LOCALHOST-HARDCODED`, `PERF-SYNC-IO`, `REL-ERROR-SWALLOWED`, `DB-UNBOUNDED-QUERY`, and `PROD-DOCKER-LATEST`; added deleted-guard restoration (`PROD-AUTH-REMOVED`, `REL-ERROR-HANDLER-REMOVED`); broadened diff/AI lookup matching; preserved open `alreadyRaisedTopics` suggestion coverage; and added focused `synthesizeMissingAiSuggestions` pass for remaining unfixed findings.
- **2026-12-18 — Theme Switcher, Local Multi-Language Checkers, Signal-to-Noise Fixes & Dropdown/Switch Risk Policy UI:**
  - Added `ThemeContext.tsx` and `themeManager.ts` supporting Light/Dark mode and accent theming, SVG brand assets in `client/public/`, and `zipBuilder.ts` for Web VS Code ZIP downloads.
  - Added `localLintService.ts`, `installLocalCheckers.ts`, and `server/checkers/*` profiles, updated `eslint.config.mjs` with `globals.webextensions` (`chrome`, `browser`) and `_`-prefixed `no-unused-vars` ignore patterns, and classified `no-useless-escape` as `low` severity.
  - Eliminated false-positive & duplicate review findings (`codeAnalyzer.ts`, `markdownStandardParser.ts`): skipped code rules on documentation/asset files (`README.md`), ignored empty `innerHTML = ''` clears, skipped `console.log` rules inside logger files, prevented `"unknown"` and `"fetch"` prose extraction, scoped `react` rules to `.tsx`/`.jsx`, capped repetitive style findings, and expanded `inferFindingTopicKey` deduplication across `LINT-*`, `DIFF_RULES`, `MD-*`, and `AI-*`.
  - Expanded verified suggestion coverage (`codeSuggestionEngine.ts`, `codeAnalyzer.ts`): added deterministic TS-verified fixers for `MD-*` relative parent imports (`tsconfig.json` `paths`/`baseUrl`), `MD-*` line-length wrapping (`> 160` chars), `MD-*` `var` -> `const`/`let`, `Record<string, string>`/`Record<string, unknown>`/`unknown[]` for initialized `any` variables, `LINT-no-unused-vars` (`catch {`), and `LINT-no-useless-escape`; normalized `projectRoot` in `createTsCandidateVerifier`; added `getExactDiffLine` fallback; and raised `synthesizeMissingAiSuggestions` capacity to 40 findings in parallel waves.
  - Redesigned `RiskPolicyPanel.tsx` into a clean Settings layout featuring a **Policy Preset** dropdown inside the **Issue Thresholds** dropdown table (`Balanced`, `Strict`, `Relaxed`, `Review Only`, `Custom`), inline conflict alignment, switch-based **Release Guardrails** (with inline deleted-file limit input), collapsible **Test Policy Behavior** (inputs + switch), and collapsible **Score Weights & Thresholds (Advanced)**.

---

> [!NOTE]
> **Reminder for Future Updates:** Every time you add a feature, endpoint, table, UI component, or behavioral change, update the relevant sections and append a dated entry to the **Feature & Change Log** above so any developer or AI agent reading `PROJECT_DESCRIPTION.md` always has an accurate map of the entire project.
