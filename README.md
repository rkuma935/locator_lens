# LocatorLens

**LocatorLens** is a VS Code extension for QA engineers and Playwright test automation developers. Click elements in Chrome — get stable, scored locators directly in your editor.

---

## Features

- **Live element capture** — click anything in Chrome and instantly see Playwright, CSS, and XPath locators in the VS Code sidebar
- **Stability scoring** — every locator is scored 0–100 with a green/yellow/red rating so you know at a glance how likely it is to break
- **AI-powered analysis** — optionally plug in an Anthropic API key for deeper Claude-powered scoring, ranked alternatives, and fix suggestions
- **Page Object Model generator** — converts your captured locators into a ready-to-use TypeScript Playwright POM class in one click
- **Workspace auditor** — scans existing test files for brittle locators and shows inline VS Code diagnostics (red/yellow underlines)
- **Team library** — publish locators to a shared cloud library so your whole team reuses stable selectors
- **No browser extension needed** — uses Chrome DevTools Protocol directly, so nothing gets installed in the browser

---

## Installation

### From the VS Code Marketplace *(coming soon)*

Search for **LocatorLens** in the Extensions panel (`Ctrl+Shift+X`).

### From a `.vsix` file

```bash
npm install
npm run package          # builds locator-lens-0.1.0.vsix
```

Then in VS Code: `Extensions → ⋯ → Install from VSIX…` → select the `.vsix` file.

---

## Getting Started

1. Open any project in VS Code
2. Click the **crosshair icon** in the Activity Bar to open the LocatorLens sidebar
3. Click **Start Capture** — Chrome opens automatically
4. Click any element on any webpage
5. The locator appears as a card in the sidebar with its stability score

From there you can **copy**, **insert at cursor**, **rename**, **delete**, or **analyse with AI**.

---

## Configuration

Open VS Code Settings (`Ctrl+,`) and search for `locatorlens`:

| Setting | Default | Description |
|---------|---------|-------------|
| `locatorlens.defaultFormat` | `"playwright"` | Preferred locator format: `playwright`, `css`, or `xpath` |
| `locatorlens.showStabilityScore` | `true` | Show score badges on locator cards |
| `locatorlens.apiKey` | *(empty)* | Anthropic API key for AI-powered analysis |
| `locatorlens.workspaceId` | *(empty)* | Team workspace ID for shared library |

---

## Stability Scoring

Locators are scored without any API calls by default:

| Rule | Score change |
|------|-------------|
| Base score | +100 |
| Numeric / UUID-style ID (auto-generated) | −40 |
| `:nth-child` / `:nth-of-type` (breaks on reorder) | −30 |
| Each nesting level beyond 3 | −10 |
| Bare tag with no class or attribute (e.g. `div`) | −50 |
| `getByRole` / `getByLabel` / `getByPlaceholder` | +10 |
| `data-testid` attribute | +15 |

**Score bands:** 70–100 = stable (green) · 40–69 = fragile (yellow) · 0–39 = critical (red)

With an Anthropic API key set, Claude performs a deeper analysis and also suggests better alternatives.

---

## Locator Priority Order

**Playwright:** `getByTestId` > `getByLabel` > `getByPlaceholder` > `getByRole` > `getByText` > `locator(css)`

**CSS:** `[data-testid]` > `#id` > `tag.class1.class2`

**XPath:** `//*[@id]` > `//*[@data-testid]` > absolute path

---

## Project Structure

```
src/
├── extension.ts              Entry point — registers commands, panels, status bar
├── types/index.ts            Shared TypeScript types (LocatorEntry, message unions)
├── panels/
│   ├── LocatorPanel.ts       Main sidebar webview UI
│   └── LibraryPanel.ts       Team library sidebar
└── utils/
    ├── cdpBridge.ts          Chrome DevTools Protocol bridge
    ├── locatorUtils.ts       Heuristic stability scorer
    ├── aiService.ts          Claude AI integration
    ├── pomGenerator.ts       Page Object Model class generator
    ├── workspaceAuditor.ts   Workspace scanner with inline diagnostics
    ├── libraryService.ts     Team library cloud API client
    └── ciChecker.ts          CI/CD locator validation
demo/
├── index.html                Demo page with edge cases (shadow DOM, iframes, canvas)
└── iframe-content.html       Embedded payment form for iframe demo
```

---

## Development

```bash
npm install          # Install dependencies
npm run watch        # Watch mode — auto-compiles on save
```

Press **F5** in VS Code to launch the Extension Development Host. After saving a code change, press **Ctrl+R** in that window to reload — no need to press F5 again.

```bash
npm run compile      # One-off TypeScript compile
npm run lint         # ESLint on src/**/*.ts
npm run package      # Bundle as .vsix for distribution
```

---

## How Data Flows

```
User clicks element in Chrome
        ↓
Injected JS (inside browser tab)
        ↓  window.__locatorLensCallback(payload)
CdpBridge (WebSocket listener in Node.js)
        ↓  fires callback with CapturedElement
LocatorPanel.addLocator()
        ↓  scores with locatorUtils, builds LocatorEntry
postMessage → Webview HTML
        ↓
Locator card rendered in sidebar
```

---

## Implementation Status

| Phase | Status |
|-------|--------|
| Phase 1 — Foundation (extension scaffold, CDP bridge, sidebar UI) | Complete |
| Phase 2 — Live capture (element click → locator card) | Complete |
| Phase 3 — AI scoring, workspace audit, POM generator | In progress |
| Phase 4 — Team library, CI integration, shadow DOM / iframe / canvas | Planned |

---

## Tech Stack

| Technology | Role |
|-----------|------|
| VS Code Extension API | Sidebar panels, commands, diagnostics, status bar |
| Chrome DevTools Protocol | Live browser element capture via WebSocket |
| `ws` library | WebSocket transport for CDP |
| Anthropic Claude API | AI-powered locator analysis |
| TypeScript | All source code |
| Node.js `child_process` | Spawns Chrome automatically |
| VS Code Webview API | Renders sidebar HTML inside VS Code |

---

## License

MIT
