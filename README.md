# CodeGuard AI — Production Risk & Code Review Management Dashboard

An AI-powered Code Review, Two-Branch Comparison, Coding Standards Enforcement, and Production Risk Management Dashboard that connects to **GitHub** and **GitLab** repositories (public & private with strict read-only permissions), inspects commits and branch-to-branch diffs, flags production-breaking changes and security vulnerabilities, and automatically sends high-risk reports to **Slack**.

> For full architecture, module connections, database schema, API endpoints, and feature change history, see [PROJECT_DESCRIPTION.md](./PROJECT_DESCRIPTION.md).

## Key Capabilities

- **Dashboard Overview & Analytics**
  - KPI cards for connected repositories, total reviews, Critical/High/Medium/Low issues, repositories requiring attention, job execution health, and Slack notification delivery status.
  - Latest analysis spotlight & Recent Production Risk Findings feed.
  - 6 interactive charts: Issues Over Time, Repository-wise Distribution, Severity Distribution, Review Activity Over Time, Most Affected Repositories, and Common Problem Categories.
  - Date filters: `Today`, `7 Days`, `30 Days`, `90 Days`, and `Custom Range`.
- **User Authentication, Git Accounts & Restricted Sharing**
  - User login/registration with unique 10-character User IDs (one-click copy with confirmation toast), isolated user workspaces, saved encrypted GitHub/GitLab accounts & access keys (`user_git_credentials`) with verification/default selection, and permission-gated repository sharing (`public` shareable directly, `private` gated by recipient key verification or owner grant, `local` never shareable).
- **Git & Local Folder Management (`RepositoriesView` + `RepositoryCard`)**
  - Supports GitHub, GitLab (Public & Private via read-only tokens), and Local Folders (both Git-backed and Non-Git filesystem snapshots via local disk path, website-native **Choose Project Folder** browser, multi-file upload, or drag-and-drop with an in-app **Confirm Selected Files Upload** preview modal and no native browser upload confirmation popup).
  - Automatically reads `.gitignore` files (root and nested rules with negations) first when uploading or scanning local folders while keeping all non-`.gitignore` files (including `dist/`, `build/`, `vendor/`, and empty files).
  - Per-card 3-action bar (**Scan Folder / Check Latest Code**, **See Logs & Fix**, **Compare & Branches**), top-level check agent & `.md` selector, Edit popup with safe **Delete** confirmation, push webhooks, and auto-review/Slack toggles.
- **Web VS Code Review Workbench & Issue Resolution Lifecycle**
  - Side-by-side suggested diffs with surrounding context lines, live full-file editor, **Approve / Reject / Approve All / Reject All** controls with scroll-position preservation, **Final Approve & Download (.zip)**, **Final Approve & Create 1 Commit**, new-tab VS Code mode with live cross-tab sync, and direct **Mark Solved** controls on the Repo Issues view.
  - Non-blocking Toast notifications for status/alerts and deduplicated review-log lifecycle tracking (preventing duplicate/failed `NEEDS_REVIEW` or wiped review logs while automatically hiding code diff/fix editors once reviews complete cleanly).
- **Release & Risk Policy, Slack Alerts & `.md` Coding Standards**
  - User-friendly count-based Release & Risk Policy (`Settings → Release & Risk Policy`) with presets (**Strict Production**, **Balanced**, **Relaxed / Advisory**), severity count steppers for **Needs Review** and **Block Production** (`Critical`, `High`, `Medium`, `Low`), critical/major area toggles, deleted-file blockage limits, and a live policy tester.
  - Policies strictly apply per project owner: saving settings automatically recalculates review statuses for all projects owned by that user and updates each owned project's `.md` context (`repositoryContextMarkdown`).
  - Also includes `.md` language rules/folder bundling, per-user `review-activity-memory.md` context updated after completed reviews, and Block Kit Slack alerts.

## Quick Start

```bash
# 1. Install all dependencies
npm run install:all

# 2. (Optional) Copy environment template
cp .env.example .env

# 3. Start both backend API (port 4000) and React UI (port 5173, exposed on localhost & local network)
npm run dev
```

For local-first lint checks before AI review, install the language checkers once:

```bash
npm run checkers:install
```

Checkers are stored under the local `data/checkers/` directory and run against changed files without modifying them. JavaScript/TypeScript, Python, PHP, and Laravel checkers are installed by this command; C# and Unity checks use `dotnet format` when the .NET SDK and a solution/project file are available.

Open `http://localhost:5173` on this machine, or `http://<your-local-ip>:5173` from other devices on your local network.

### Production Build & Run

```bash
npm run build
npm start
```

Serves both UI and API on port `4000` (`http://localhost:4000` and `http://<your-local-ip>:4000`).

### Run Tests

```bash
npm test
```
