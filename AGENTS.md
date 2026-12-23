# Agent notes

- Product details belong in code and `docs/`.
- All comments must be written in English.
- User-facing text must support i18n (`lib/i18n/`).
- Notifications & Logs Standard: User-facing notifications (`notify.success`, `notify.error`, toasts) must strictly support i18n (`lib/i18n/`, `t(...)` / `tr(...)` with English fallback). System diagnostics, service/process logs, and console messages must strictly be written in English.
- Documentation index is located at `docs/README.md`.
- Workbench UI layout, toolbar 3-zone grid (`1fr auto 1fr`), centered icon+tooltip view tabs, and platform icon rules are specified in `docs/ux/git-workbench-layout-spec.md` — follow them without requiring user reminders.
- All UI icons must strictly use `react-icons` (e.g. `react-icons/lu`, `react-icons/io5`). Never use raw Unicode emojis for UI iconography.
- Code file size limit: Files must not exceed 600-800 lines of code. Decompose oversized components and business logic into dedicated submodules, custom hooks, or utility files.
- Never use hardcoded keyword or regex matching to recognize user intent in `lib/agent/` or `services/agent/` (enforced by `pnpm intent:check`, pre-commit, and `pnpm ok:ci`). Rely on structured LLM output, explicit UI bindings, BM25/embedding tool retrieval, and runtime permission/approval gates instead.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
