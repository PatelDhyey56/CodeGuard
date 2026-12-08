# CodeGuard AI — Production Risk & Code Review Management Dashboard

An AI-powered Code Review, Two-Branch Comparison, Coding Standards Enforcement, and Production Risk Management Dashboard that connects to **GitHub** and **GitLab** repositories (public & private with strict read-only permissions), inspects commits and branch-to-branch diffs, flags production-breaking changes and security vulnerabilities, and automatically sends high-risk reports to **Slack**.

> For full architecture, module connections, database schema, API endpoints, and feature change history, see [PROJECT_DESCRIPTION.md](./PROJECT_DESCRIPTION.md).

## Key Capabilities

- **Dashboard Overview & Analytics**
  - KPI cards for connected repositories, total reviews, Critical/High/Medium/Low issues, repositories requiring attention, job execution health, and Slack notification delivery status.
  - Latest analysis spotlight & Recent Production Risk Findings feed.
  - 6 interactive charts: Issues Over Time, Repository-wise Distribution, Severity Distribution, Review Activity Over Time, Most Affected Repositories, and Common Problem Categories.
  - Date filters: `Today`, `7 Days`, `30 Days`, `90 Days`, and `Custom Range`.
- **Git Repository Management & In-Repo Branch Compare Popup (Read-Only Enforced)**
  - Supports GitHub & GitLab (Public and Private) via read-only OAuth or Personal Access Tokens (PAT), with scope verification warnings.
  - Per-repo **Compare Branches** popup modal to diff any two branches (`base` vs `target`), highlight **Major Production Changes** (Database, Infrastructure/CI, Dependencies, Auth/Security, Config/Env, API Contracts, Blast Radius), and optionally auto-send high-risk results to Slack.
  - Branch tracking, per-repo automatic review toggle, per-repo Slack toggle & channel override, push webhook endpoints, and background polling scheduler.
- **Production Risk Score Engine & Breakdown**
  - Calibrated `0–100` scoring combining line-level findings, major production areas, change blast radius, and optional AI adjustments with transparent factor breakdown, configurable weights/thresholds, and one-click score recalculation.
- **Unified Reviews & Slack Alerts Module**
  - Browse commit and branch-diff reviews, filter high-risk reviews (`At Risk`, `Critical`, `High`), send single or bulk high-risk Slack notifications, inspect Block Kit payloads, and retry failed deliveries.
- **Settings, `.md` Coding Standards & Custom Recommendations (Bottom-Pinned)**
  - Upload or create language-specific `.md` coding guidelines, mark files for **Default Mode** or choose from a dropdown during branch comparisons, add preset `.md` suggestions, or define custom recommendations directly in Settings.

## Quick Start

```bash
# 1. Install all dependencies
npm run install:all

# 2. (Optional) Copy environment template
cp .env.example .env

# 3. Start both backend API (port 4000) and React UI (port 5173)
npm run dev
```

Open `http://localhost:5173` in your browser.

### Production Build & Run

```bash
npm run build
npm start
```

### Run Tests

```bash
npm test
```
