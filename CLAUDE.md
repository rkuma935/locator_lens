# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**LocatorLens** is a VS Code extension for QA engineers and Playwright test automation developers. It captures web element locators via Chrome DevTools Protocol (CDP), scores their stability heuristically and via AI (Claude API), generates Page Object Model classes, and supports team library sharing.

## Commands

```bash
npm install          # Install dependencies
npm run compile      # Single TypeScript compile → ./out/
npm run watch        # Watch mode (recommended during development)
npm run lint         # ESLint on src/**/*.ts
npm run package      # Bundle as locator-lens-0.1.0.vsix
```

**No automated tests exist.** Manual testing is done via the Extension Development Host: press **F5** in VS Code (requires `npm run watch` running), which opens a new VS Code window with the extension loaded.

To reload after code changes: save → auto-compiled by watch → press **Ctrl+R** in the debug window.

## Architecture

```
Extension Host (Node.js)
├── extension.ts              — Entry point; registers commands, panels, diagnostics
├── types/index.ts            — Shared types: LocatorEntry, AIAnalysisResult, message unions
├── panels/
│   ├── LocatorPanel.ts       — Main sidebar webview (capture, analysis, POM generation)
│   └── LibraryPanel.ts       — Team library sidebar (cloud-synced shared locators)
└── utils/
    ├── cdpBridge.ts          — CDP bridge: launches Chrome, injects JS, streams clicks
    ├── locatorUtils.ts       — Heuristic stability scorer + locator formatting
    ├── aiService.ts          — Claude API integration (claude-sonnet-4-20250514)
    ├── pomGenerator.ts       — Generates typed Playwright Page Object Model classes
    ├── workspaceAuditor.ts   — Scans test files for locators; creates VS Code diagnostics
    ├── libraryService.ts     — Team library API client + local cache
    └── ciChecker.ts          — CI/CD validation stub
```

**Message flow:** Webview HTML/JS ↔ `postMessage` ↔ `LocatorPanel.ts` ↔ CDP / VS Code API

All webview↔extension messages are typed discriminated unions in `types/index.ts` (`WebviewToExtensionMessage`, `ExtensionToWebviewMessage`).

## Key Patterns

- **No separate HTML files:** Webview HTML is generated as template literals in `_getHtml()` methods inside panel classes.
- **CDP communication:** All browser interaction flows through WebSocket to port 9222. The injected JS calls `window.__locatorLensCallback(payload)` to return data to Node.js.
- **VS Code theming:** Webview CSS uses `var(--vscode-*)` variables for automatic light/dark/high-contrast support.
- **Locator persistence:** In-memory only during session; optional export to `locators.json`.
- **Graceful degradation:** When no Anthropic API key is set, falls back to heuristic scorer.

## Locator Priority Order

**Playwright:** `getByTestId` > `getByLabel` > `getByPlaceholder` > `getByRole` > `getByText` > `locator(css)`

**CSS:** `[data-testid]` > `#id` (stable) > `tag.class1.class2` (filtered)

**XPath:** `//*[@id]` > `//*[@data-testid]` > absolute path

## Heuristic Stability Scoring (`locatorUtils.ts`)

```
Start: 100
-40  numeric/UUID-style ID (auto-generated)
-30  :nth-child / :nth-of-type pseudo-selectors
-10  per nesting level beyond 3
-50  bare tag with no class/attribute anchor
+10  Playwright getByRole / getByLabel / getByPlaceholder
+15  data-testid attribute

70–100 → stable (green) | 40–69 → fragile (yellow) | 0–39 → critical (red)
```

## Extension Contributions

Commands must be registered in **both** `package.json` (`contributes.commands`) and `extension.ts`. VS Code settings are under the `locatorlens.*` namespace:
- `locatorlens.defaultFormat` — `"playwright" | "css" | "xpath"`
- `locatorlens.showStabilityScore` — boolean
- `locatorlens.apiKey` — Anthropic API key
- `locatorlens.workspaceId` — team workspace ID

## Chrome Detection & Launch (CdpBridge)

Auto-detects Chrome/Edge/Brave on Windows (`Program Files`, `Local AppData`), macOS (`/Applications/`), and Linux (`/usr/bin/`). Launches with `--remote-debugging-port=9222` and an isolated profile at `/tmp/locatorlens`. A target watcher polls `/json` every second for new tabs and re-injects the capture script automatically.

## External APIs

| API | Purpose | Key setting |
|-----|---------|-------------|
| Chrome DevTools Protocol | Browser capture | Local port 9222 |
| `api.anthropic.com/v1/messages` | AI stability scoring | `locatorlens.apiKey` |
| `api.locatorlens.dev` (planned) | Team library sync | `locatorlens.workspaceId` |

## Implementation Status

- **Phase 1** (Foundation) — Complete
- **Phase 2** (CDP capture) — Complete
- **Phase 3** (AI scoring, workspace audit, POM generator) — In progress
- **Phase 4** (Team library, CI integration, shadow DOM / iframe / canvas capture) — Planned
