# LocatorLens 🎯

> AI-powered web element locator capture, analysis, and management for Playwright test automation — everything Playwright codegen isn't.

---

## Table of Contents

- [What is LocatorLens?](#what-is-locatorlens)
- [Why it exists](#why-it-exists)
- [Current project structure](#current-project-structure)
- [Architecture overview](#architecture-overview)
- [Phase 1 — Foundation (COMPLETED)](#phase-1--foundation-completed)
- [Phase 2 — Real browser capture via CDP (COMPLETED)](#phase-2--real-browser-capture-via-cdp-completed)
- [Phase 3 — AI stability scorer and POM generator](#phase-3--ai-stability-scorer-and-pom-generator)
- [Phase 4 — Team locator library and CI integration](#phase-4--team-locator-library-and-ci-integration)
- [Data models](#data-models)
- [Message protocol](#message-protocol)
- [Monetization model](#monetization-model)
- [Development setup](#development-setup)

---

## What is LocatorLens?

LocatorLens is a VS Code extension for QA engineers and frontend developers who write Playwright tests. It solves the most painful part of test automation: finding, capturing, validating, and managing web element locators.

The extension lives in the VS Code sidebar. When the user clicks **Start Capture**, LocatorLens automatically launches a Chrome browser with remote debugging enabled. As the user hovers over elements in that browser, a blue highlight shows the target. When the user clicks an element, LocatorLens instantly captures:

- A **Playwright-native locator** (`getByRole`, `getByLabel`, `getByTestId`, etc.)
- A **CSS selector** (clean, de-noised, avoiding auto-generated class names)
- An **XPath** (absolute path with smart fallbacks for IDs and data attributes)

Each captured locator is shown as a card in the VS Code sidebar with a **stability score (0–100)** that tells the user how likely the locator is to break when the application changes. The user can copy any locator in any format, insert it directly at their cursor in the test file, rename it, delete it, or request a deeper AI analysis.

---

## Why it exists

**Playwright codegen limitations that LocatorLens solves:**

1. **Codegen runs in a separate terminal window** — it breaks your editor flow. LocatorLens lives entirely inside VS Code.

2. **Codegen generates brittle locators** — it frequently emits `nth-child`, dynamic IDs, deeply nested CSS selectors that break on the next deploy. LocatorLens scores every locator and warns you before it becomes a problem.

3. **Codegen has zero awareness of your existing test files** — it cannot tell you that `#app > div:nth-child(3) > button` is already in your codebase and is about to break. LocatorLens can audit your entire codebase.

4. **Codegen dumps flat raw scripts** — no Page Object Model, no reuse, no organisation. LocatorLens generates typed POM classes from captured locators in one click.

5. **Codegen fails on shadow DOM, iframes, canvas** — modern SPAs use all of these. LocatorLens handles pierce selectors and frame-aware locators.

6. **No team sharing** — every developer re-records the same locators. LocatorLens has a shared team library synced via the cloud.

---

## Capability demo

A local demo website is included in the `demo/` folder that showcases every edge case where Playwright Codegen fails and LocatorLens succeeds.

### Running the demo

```bash
# Any local static server works:
npx serve demo        # recommended
# or
npx http-server demo
# or open demo/index.html directly in the browser launched by LocatorLens
```

Then in VS Code: open the LocatorLens sidebar, click **Start Capture** — this launches Chrome with CDP enabled. Navigate to `http://localhost:3000` (or whatever port `serve` picks) and click elements on the page.

### What the demo covers

| Section | What it demonstrates | Codegen? | LocatorLens? |
|---------|---------------------|----------|--------------|
| **Stable Locators** | `data-testid`, ARIA labels, roles, placeholders — best-practice elements | ✅ Works | ✅ Scores 70–100 |
| **Fragile Selectors** | Deeply nested elements with no attributes; Codegen emits `:nth-child` | ⚠️ Fragile | ✅ Warns + suggests alternative |
| **Shadow DOM** | Open and nested shadow roots; capture script injected via `composedPath()` | ❌ Recorder breaks | ✅ `pierce::` selectors via CDP |
| **Canvas** | Interactive bar chart; click coordinates captured relative to bounding box | ❌ Fails for canvas apps | ✅ `canvas.click({ position: {x, y} })` |
| **SVG** | Clickable SVG bar chart with `data-bar`, `id`, and `aria-label` attributes | ⚠️ Generic `nth-child` fallback | ✅ XPath with data attribute anchors |
| **Web Components** | Custom elements (`<app-button>`, `<icon-badge>`) with shadow internals | ⚠️ Dives into shadow internals | ✅ Host-level attribute selectors |
| **Hover Menus** | Navigation dropdowns only visible on hover | ❌ Not recorded ([issue #37075](https://github.com/microsoft/playwright/issues/37075)) | ✅ CDP `mouseenter` reveals then captures |
| **iFrame** | Cross-document payment form inside an iframe | ❌ Recording stops ([issue #20642](https://github.com/microsoft/playwright/issues/20642)) | ✅ `frameLocator()` selectors via CDP frame targeting |
| **Drag & Drop** | Kanban board with draggable task cards | ❌ Not recorded ([issue #19892](https://github.com/microsoft/playwright/issues/19892)) | ✅ `pointerdown → pointermove → pointerup` captured |
| **Dynamic IDs** | Inputs with runtime-generated UUIDs, Ember IDs, and numeric IDs | ❌ Emits unstable ID selectors | ✅ Scores down, suggests `getByRole`/`getByPlaceholder` |

### Demo file structure

```
demo/
├── index.html          # Main demo page — all 10 capability sections
└── iframe-content.html # Payment form rendered inside the <iframe> section
```

---

## Current project structure

```
locator-lens/
├── .vscode/
│   ├── launch.json          # F5 debug config — launches Extension Development Host
│   └── tasks.json           # Pre-launch TypeScript compile task
├── media/
│   └── icon.svg             # Activity bar icon (crosshair/target)
├── src/
│   ├── extension.ts         # Entry point — activates extension, registers all commands
│   ├── types/
│   │   └── index.ts         # All shared TypeScript types (LocatorEntry, messages, formats)
│   ├── utils/
│   │   ├── locatorUtils.ts  # Heuristic stability scorer, label inference, format helpers
│   │   └── cdpBridge.ts     # Chrome DevTools Protocol bridge — launches Chrome, injects JS
│   └── panels/
│       └── LocatorPanel.ts  # Webview panel — full sidebar UI + message bridge to extension
├── package.json             # Extension manifest, commands, views, contributes, dependencies
├── tsconfig.json            # TypeScript config
└── README.md                # This file
```

---

## Architecture overview

```
VS Code Extension Host (Node.js)
│
├── extension.ts
│   └── Registers commands, status bar, creates LocatorPanel instance
│
├── LocatorPanel (WebviewViewProvider)
│   ├── Manages the sidebar HTML/CSS/JS webview
│   ├── Receives messages from webview (copy, insert, delete, rename, analyse)
│   ├── Sends messages to webview (locator updates, capture state, errors)
│   └── Calls CdpBridge for real browser operations
│
└── CdpBridge
    ├── Finds Chrome/Edge/Brave executable on the user's machine
    ├── Spawns browser process with --remote-debugging-port=9222
    ├── Connects to Chrome DevTools Protocol over WebSocket
    ├── Injects JavaScript into the active browser tab
    └── Receives element data via Runtime.addBinding callback
        └── Fires callback → LocatorPanel.addLocator() → webview re-renders
```

**Webview message flow:**

```
Webview (HTML/JS)  ──postMessage──▶  LocatorPanel.ts  ──calls──▶  CdpBridge / vscode API
Webview (HTML/JS)  ◀──postMessage──  LocatorPanel.ts  ◀──fires──  CdpBridge callback
```

All types for these messages are defined in `src/types/index.ts` as discriminated unions (`WebviewToExtensionMessage` and `ExtensionToWebviewMessage`).

---

## Phase 1 — Foundation (COMPLETED)

**Status: Done and working.**

### What was built

- Full VS Code extension scaffold with TypeScript
- Sidebar webview panel registered under activity bar icon
- Three-tab format selector: Playwright | CSS | XPath
- Locator card UI with: label, stability score bar, code display, copy/insert/delete/rename actions
- Heuristic stability scorer in `locatorUtils.ts` — scores locators 0–100 without any API calls
- Insert-at-cursor functionality — drops the locator string at the active editor's cursor position
- Demo locator injection for testing the UI during development
- Status bar item showing extension is active
- All VS Code commands registered: `openPanel`, `startCapture`, `clearLocators`, `insertAtCursor`, `addDemoLocator`

### Heuristic stability scoring rules (locatorUtils.ts)

The free-tier heuristic scorer in `src/utils/locatorUtils.ts` applies these rules to calculate a score:

- Starts at 100
- **-40** if the selector uses a numeric or UUID-style ID (likely auto-generated)
- **-30** if the selector uses `:nth-child` or `:nth-of-type` (breaks on DOM reorder)
- **-10 per extra level** beyond 3 levels of nesting (deep CSS is brittle)
- **-50** if the selector is a bare tag with no class or attribute anchor (`div`, `span`, etc.)
- **+10** if the Playwright locator uses `getByRole`, `getByLabel`, or `getByPlaceholder`
- **+15** if the selector uses `data-testid` attribute

Score 70–100 = `stable` (green badge). Score 0–69 = `fragile` (red badge).

---

## Phase 2 — Real browser capture via CDP (COMPLETED)

**Status: Done and working.**

### What was built

`src/utils/cdpBridge.ts` — the Chrome DevTools Protocol bridge:

- **Auto-finds the browser executable** on Windows, macOS, and Linux. Checks Chrome, Edge, and Brave in standard installation paths.
- **Spawns the browser process** with `--remote-debugging-port=9222` and `--no-first-run` flags. The user does not need to manually open Chrome.
- **Waits for CDP to become available** with a retry loop (20 attempts × 300ms) before trying to connect.
- **Connects via WebSocket** to the first available `page` target discovered from the `/json` endpoint.
- **Enables CDP domains**: `Runtime` and `Page`. Registers a named binding called `__locatorLensCallback` so injected JS can communicate back to Node.js.
- **Injects a JavaScript capture script** into the active tab via `Runtime.evaluate`. The script:
  - Creates a blue highlight overlay div (`__locatorLensOverlay`) that follows the mouse on `mouseover`
  - Intercepts all `click` events using capture phase with `preventDefault` and `stopPropagation`
  - For each clicked element, builds three locator strings (Playwright, CSS, XPath)
  - Calls `window.__locatorLensCallback(payload)` with a JSON payload to send data back to Node.js
  - Flashes the overlay green briefly to confirm the capture
  - Re-injects itself when the user navigates to a new page (`Page.frameNavigated` event)

### Locator building logic (inside injected JS in cdpBridge.ts)

**Playwright locator priority order (highest to lowest stability):**
1. `getByTestId(value)` — if element has `data-testid` attribute
2. `getByLabel(text)` — if a `<label for="id">` element exists that points to this element
3. `getByPlaceholder(text)` — if element has `placeholder` attribute
4. `getByRole(role, { name })` — if element has an ARIA role and an accessible name
5. `getByText(text)` — for buttons and links with visible text content
6. `locator(css)` — fallback to CSS selector when none of the above apply

**CSS selector priority order:**
1. `[data-testid="value"]` — test attribute (most stable, designed for testing)
2. `#id` — if ID exists, is not purely numeric, and does not look like a UUID or auto-generated hash
3. `tag.class1.class2` — tag combined with up to 2 stable class names. Filters out state-based classes (`active`, `hover`, `selected`, `disabled`, `ng-*`, `js-*`) that change at runtime

**XPath priority order:**
1. `//*[@id="value"]` — if a stable ID exists
2. `//*[@data-testid="value"]` — if test attribute exists
3. Full absolute path — computed by walking the `parentNode` chain upward to the document root

---

## Phase 3 — AI stability scorer and POM generator

**Status: Not yet built. This is the next phase to implement.**

### 3A — AI-powered locator analysis

**Goal:** Replace the heuristic scorer with a real AI call that understands context — the page URL, the element's role, surrounding DOM structure, and what makes locators break in practice.

**New file to create: `src/utils/aiService.ts`**

This file handles all calls to the AI backend. During development, it can call the Anthropic Claude API directly. In production it should call the LocatorLens Pro backend which proxies the AI calls.

```typescript
// Analyse a single locator and return a rich result with alternatives
export async function analyseLocator(entry: LocatorEntry, apiKey: string): Promise<AIAnalysisResult>

// Analyse all locators extracted from a single test file
export async function auditFile(filePath: string, apiKey: string): Promise<AuditReport>
```

**`AIAnalysisResult` type to add to `src/types/index.ts`:**

```typescript
export interface AIAnalysisResult {
  score: number;                        // 0–100
  rating: 'stable' | 'fragile' | 'critical';
  reason: string;                       // One sentence: why this score
  suggestions: LocatorSuggestion[];     // Ranked alternative locators
  fixes: string[];                      // e.g. "Ask dev to add data-testid='submit-btn'"
}

export interface LocatorSuggestion {
  playwright: string;
  css: string;
  score: number;
  reason: string;
}
```

**The AI prompt to send (inside `aiService.ts`):**

Send the following as the user message to the AI model:

```
Analyse this web element locator for test automation stability.

Element details:
- Playwright locator: {entry.playwright}
- CSS selector: {entry.css}
- XPath: {entry.xpath}
- Page URL: {entry.pageUrl}
- Captured label: {entry.label}

Score this locator from 0 to 100 where:
- 90–100: Extremely stable (uses data-testid, getByRole with stable name, getByLabel)
- 70–89: Good (uses meaningful class names, stable attributes)
- 40–69: Fragile (uses auto-generated IDs, positional selectors, unstable classes)
- 0–39: Will break (nth-child, dynamic IDs, bare tags, deeply nested)

Return ONLY a JSON object with this exact shape:
{
  "score": number,
  "rating": "stable" | "fragile" | "critical",
  "reason": "One sentence explanation",
  "suggestions": [
    { "playwright": "...", "css": "...", "score": number, "reason": "..." }
  ],
  "fixes": ["Actionable recommendation 1", "Actionable recommendation 2"]
}
```

**How to call this from `LocatorPanel.ts`:**

The `_analyseLocator(id)` method in `LocatorPanel.ts` currently returns the heuristic score. Replace it with a call to `aiService.analyseLocator()`. Show a loading spinner on the card while the API call is in flight. On success, call `this._post({ type: 'locatorAnalysed', ... })` with the result to update the card.

**API key check:**

Read the key with `vscode.workspace.getConfiguration('locatorlens').get<string>('apiKey')`. If empty, post an `error` message to the webview saying: "AI analysis requires LocatorLens Pro. Add your API key in VS Code Settings → Extensions → LocatorLens."

### 3B — Codebase locator audit (ESLint-style diagnostics)

**Goal:** Scan all test files in the open workspace and highlight brittle locators as inline editor warnings — like ESLint but specifically for Playwright locators.

**New file to create: `src/utils/workspaceAuditor.ts`**

```typescript
// Main entry point — scan all test files and push VS Code diagnostics
export async function auditWorkspace(
  diagnosticCollection: vscode.DiagnosticCollection,
  apiKey?: string
): Promise<AuditSummary>

// Extract raw locator strings and their positions from a single file
export function extractLocatorsFromFile(
  fileContent: string,
  filePath: string
): ExtractedLocator[]

export interface ExtractedLocator {
  raw: string;                // The raw locator string as it appears in code
  line: number;               // Zero-based line number in the file
  character: number;          // Zero-based character offset on the line
  length: number;             // Character length of the locator string
}

export interface AuditSummary {
  filesScanned: number;
  totalLocators: number;
  fragileCount: number;
  criticalCount: number;
}
```

**Regex patterns to extract locators from test files:**

```typescript
const patterns = [
  /page\.locator\(['"`](.*?)['"`]\)/g,          // page.locator('...')
  /page\.\$\(['"`](.*?)['"`]\)/g,                // page.$('...')
  /page\.waitForSelector\(['"`](.*?)['"`]\)/g,   // page.waitForSelector('...')
  /\.locator\(['"`](.*?)['"`]\)/g,               // .locator('...') chained
  /getByTestId\(['"`](.*?)['"`]\)/g,             // getByTestId('...')
];
```

**Diagnostic severity mapping:**

- Score 0–39 → `vscode.DiagnosticSeverity.Error` — red underline — message: "LocatorLens: Critical locator (score {n}/100) — {reason}"
- Score 40–69 → `vscode.DiagnosticSeverity.Warning` — yellow underline — message: "LocatorLens: Fragile locator (score {n}/100) — {reason}"
- Score 70–100 → no diagnostic

**New command to register in `extension.ts` and `package.json`:**

`locatorlens.auditWorkspace` — runs the full audit. On completion shows: "LocatorLens found 12 fragile and 3 critical locators across 8 files."

**Where to create the `DiagnosticCollection`:**

Create it in `extension.ts` with `vscode.languages.createDiagnosticCollection('locatorlens')` and pass it to the auditor. Add it to `context.subscriptions` so it is cleaned up on deactivation.

### 3C — Page Object Model generator

**Goal:** After the user captures locators from a page, one click generates a complete, typed Playwright Page Object Model class in a new TypeScript file.

**New file to create: `src/utils/pomGenerator.ts`**

```typescript
// Generate the full POM TypeScript source code as a string
export function generatePomClass(
  locators: LocatorEntry[],
  pageName: string,    // e.g. "LoginPage" — provided by user via input box
  pageUrl: string      // taken from the first locator's pageUrl
): string

// Convert a human label like "Sign in button" to a camelCase property name
export function toCamelCase(label: string): string
// "Sign in button" → "signInButton"
// "Email input" → "emailInput"
// "nav bar logo" → "navBarLogo"

// Write the generated class to disk and open it in the editor
export async function writePomFile(
  classSource: string,
  pageName: string
): Promise<void>
// File is created at: {workspaceRoot}/pages/{pageName}.ts
// Then opened with: vscode.window.showTextDocument(uri)
```

**Example of what `generatePomClass` should output:**

Input: locators labelled "Email input", "Password input", "Sign in button" captured on `https://app.example.com/login`, `pageName = "LoginPage"`:

```typescript
import { Page, Locator } from '@playwright/test';

export class LoginPage {
  readonly page: Page;
  readonly emailInput: Locator;
  readonly passwordInput: Locator;
  readonly signInButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.emailInput = page.getByPlaceholder('Email address');
    this.passwordInput = page.getByPlaceholder('Password');
    this.signInButton = page.getByRole('button', { name: 'Sign in' });
  }

  async navigateTo() {
    await this.page.goto('https://app.example.com/login');
  }

  async login(email: string, password: string) {
    await this.emailInput.fill(email);
    await this.passwordInput.fill(password);
    await this.signInButton.click();
  }
}
```

The generator should auto-detect input fields (tag `input` or `textarea`) and add `.fill()` calls. It should auto-detect buttons and links and add `.click()` calls. Navigation method uses the `pageUrl` of the first captured locator.

**UI changes needed in `LocatorPanel.ts` webview HTML:**

- Add a "Generate POM" button in the panel controls bar. Only enable it when `locators.length >= 2`.
- When clicked, send `{ type: 'generatePom' }` to the extension.
- The extension handles it by calling `vscode.window.showInputBox({ prompt: 'Page name (e.g. LoginPage)' })` to get the class name, then calling `pomGenerator.generatePomClass()` and `pomGenerator.writePomFile()`.

**New message type to add in `src/types/index.ts`:**

```typescript
// Add to WebviewToExtensionMessage union:
| { type: 'generatePom' }
```

---

## Phase 4 — Team locator library and CI integration

**Status: Not yet built. Build after Phase 3.**

### 4A — Team locator library

**Goal:** A shared cloud-synced library where the entire QA team saves, searches, and reuses locators. One developer captures the login page locators once — the whole team can use them.

**New file to create: `src/utils/libraryService.ts`**

```typescript
// Upload a locator to the team cloud library
export async function publishLocator(
  entry: LocatorEntry,
  workspaceId: string,
  apiKey: string
): Promise<void>

// Fetch all locators saved by the team
export async function fetchLibrary(
  workspaceId: string,
  apiKey: string
): Promise<LocatorEntry[]>

// Search by label, URL domain, or tag
export async function searchLibrary(
  query: string,
  workspaceId: string,
  apiKey: string
): Promise<LocatorEntry[]>

// Remove a locator from the team library
export async function deleteFromLibrary(
  id: string,
  workspaceId: string,
  apiKey: string
): Promise<void>
```

**New panel to create: `src/panels/LibraryPanel.ts`**

A second webview view registered in `package.json` under `locatorlens-sidebar`. It shows the team library. Its UI should have:

- A search bar at the top that filters by label, URL, or tag in real time
- Locator cards grouped by page URL (the `pageUrl` property of `LocatorEntry`)
- Each card shows: label, Playwright locator string, stability score badge, author name, relative timestamp
- A "Use this" button on each card that sends `{ type: 'insertAtCursor', id, format }` back to the extension
- A "Publish" button on local locator cards to push them to the team library
- A tag filter bar showing all distinct tags used in the library

**Local caching strategy:**

Use `context.globalStorageUri` (available in `extension.ts` via `context`) to cache the library as a JSON file. Read from cache on panel open. Refresh from API in background. Show "Last synced X minutes ago" when using cached data.

**New config setting to add in `package.json`:**

```json
"locatorlens.workspaceId": {
  "type": "string",
  "default": "",
  "description": "Your LocatorLens team workspace ID (found in your dashboard)"
}
```

### 4B — Locator change alerts (CI integration)

**Goal:** In CI/CD, after each deployment to staging, run a headless browser check that validates all saved locators against the live application. Post broken locators as a GitHub PR comment or Slack message before tests even run.

**New file to create: `src/utils/ciChecker.ts`**

```typescript
// Validate a list of LocatorEntry objects against a live URL using Playwright headless
export async function validateLocators(
  locators: LocatorEntry[],
  baseUrl: string,
  apiKey: string
): Promise<ValidationReport>

// Read locators from a locators.json file exported from the extension
export function loadLocatorsFromFile(filePath: string): LocatorEntry[]

// Format the report as a GitHub PR comment in Markdown
export function formatAsGithubComment(report: ValidationReport): string

// Format the report as a Slack Block Kit message JSON object
export function formatAsSlackMessage(report: ValidationReport): object
```

**Types to add to `src/types/index.ts`:**

```typescript
export interface ValidationReport {
  totalChecked: number;
  passed: LocatorEntry[];
  broken: BrokenLocator[];
  changed: ChangedLocator[];
  timestamp: string;
  baseUrl: string;
}

export interface BrokenLocator extends LocatorEntry {
  error: string;               // e.g. "Locator not found within 5s timeout"
}

export interface ChangedLocator extends LocatorEntry {
  suggestedPlaywright: string; // AI-suggested replacement locator
}
```

**New command to register:** `locatorlens.exportLocators` — exports the current locator list to `{workspaceRoot}/locators.json`. This file is what the CI script reads.

**Standalone CI script to create: `bin/locatorlens-ci.js`**

This is a plain Node.js script (not a VS Code extension) that runs in GitHub Actions or any CI pipeline:

```bash
node bin/locatorlens-ci.js \
  --locators ./locators.json \
  --url https://staging.example.com \
  --github-token $GITHUB_TOKEN \
  --pr-number $PR_NUMBER
```

**GitHub Actions workflow example (to document in README):**

```yaml
- name: Validate locators against staging
  run: node bin/locatorlens-ci.js --locators ./locators.json --url $STAGING_URL
  env:
    LOCATORLENS_API_KEY: ${{ secrets.LOCATORLENS_API_KEY }}
```

### 4C — Advanced shadow DOM, iframe, and canvas capture

**Goal:** Extend the CDP capture script in `cdpBridge.ts` to handle modern web patterns that Playwright codegen consistently fails on.

**Changes needed inside `_injectCaptureScript()` in `cdpBridge.ts`:**

**Shadow DOM handling:**
- After a click, check if `event.composedPath()` contains any `shadowRoot` nodes
- If it does, traverse `composedPath()` to find the shadow host element
- Generate a pierce selector: `div.my-component >> css=button.submit`
- Set a flag `isShadowDom: true` on the payload so the UI can show a shadow DOM badge

**Iframe handling:**
- If the clicked element's `ownerDocument !== window.document`, it is inside an iframe
- Get the iframe element from the parent document using `window.frameElement`
- Generate a frame-aware Playwright locator: `page.frameLocator('iframe[name="payment"]').getByLabel('Card number')`
- Include `isInsideIframe: true` and `frameSelector: string` in the payload

**Canvas elements:**
- If the clicked element is a `<canvas>` tag, capture the click coordinates relative to the canvas bounding box
- Generate: `page.locator('canvas').click({ position: { x: 142, y: 89 } })`
- Show a warning badge on the card: "Canvas element — positional locator, may be brittle"

**Custom web components:**
- If the element's `tagName` contains a hyphen (e.g. `<my-button>`, `<iron-input>`), it is a web component
- Prefer attributes on the host element over its internal shadow DOM structure
- Generate: `page.locator('my-button[variant="primary"]')` using the host element's own attributes

---

## Data models

### `LocatorEntry` (src/types/index.ts)

The core data structure. Every captured element becomes a `LocatorEntry`. This type is used everywhere — in the webview, in the extension host, in the library service, and in the CI checker.

```typescript
interface LocatorEntry {
  id: string;              // UUID from crypto.randomUUID()
  label: string;           // Human-friendly name — inferred from element, editable by user
  playwright: string;      // e.g. getByRole('button', { name: 'Submit' })
  css: string;             // e.g. button.submit-btn
  xpath: string;           // e.g. //button[@class='submit-btn']
  stability: 'stable' | 'fragile' | 'unknown';
  stabilityScore: number;  // 0–100 — heuristic in free tier, AI in Pro
  stabilityReason: string; // One sentence explanation of the score
  pageUrl: string;         // Full URL where the element was captured
  capturedAt: number;      // Unix timestamp in milliseconds
  tags: string[];          // User-defined tags for filtering and library organisation
}
```

---

## Message protocol

All communication between the webview HTML and the extension TypeScript goes through `vscode.postMessage`. Types are in `src/types/index.ts` as discriminated unions.

### Webview → Extension messages

| `type` | Additional fields | What happens |
|---|---|---|
| `ready` | — | Webview loaded; extension sends current locator list back |
| `startCapture` | — | Launches browser and begins element interception |
| `copyLocator` | `id, format` | Copies formatted locator string to system clipboard |
| `insertAtCursor` | `id, format` | Inserts locator at active text editor cursor position |
| `deleteLocator` | `id` | Removes locator from in-memory list |
| `renameLocator` | `id, label` | Updates the display label of a locator |
| `analyseLocator` | `id` | Triggers AI analysis for a locator (Pro feature) |
| `generatePom` | — | Opens input box for page name then generates POM file |
| `clearAll` | — | Empties the entire locator list |

### Extension → Webview messages

| `type` | Additional fields | What happens in the webview |
|---|---|---|
| `locatorsUpdated` | `locators: LocatorEntry[]` | Full re-render of the locator list |
| `captureStarted` | — | Changes status dot to orange pulsing, button to "Stop" |
| `captureStopped` | — | Changes status dot back to idle, button back to "Start Capture" |
| `locatorAnalysed` | `id, score, rating, reason` | Updates the specific card with the AI score and reason |
| `error` | `message: string` | Shows a red toast notification inside the webview |
| `info` | `message: string` | Shows a neutral toast notification inside the webview |

---

## Monetization model

| Tier | Price | Features |
|---|---|---|
| **Free** | $0 | Locator capture, 3 formats, heuristic stability score, insert at cursor, copy to clipboard |
| **Pro** | $9/mo per developer | AI stability score, ranked alternative suggestions, codebase audit with inline diagnostics, POM generator |
| **Team** | $49/mo per workspace | All Pro features + shared cloud locator library, team sync, published locator browsing |
| **Enterprise** | $199/mo | All Team features + CI/CD integration, GitHub PR comments, Slack alerts, on-premise API option |

The API key is stored in VS Code settings under `locatorlens.apiKey`. All Pro/Team/Enterprise features check for this key before running. If not present, they show an upgrade prompt with a link to the LocatorLens website.

---

## Development setup

```bash
# 1. Install dependencies
npm install

# 2. Compile TypeScript (keep this running in a terminal while developing)
npm run watch

# 3. Open the project in VS Code
code .

# 4. Press F5 to launch the Extension Development Host
#    A second VS Code window opens — this is where your extension runs.

# 5. In the second window, click the 🎯 crosshair icon in the Activity Bar
#    to open the LocatorLens sidebar panel.

# 6. Click "Start Capture" — Chrome launches automatically.
#    Navigate to any website and click elements to capture locators.
```

**After making code changes:**

With `npm run watch` running in the background, save your TypeScript files and press `Ctrl+R` in the Extension Development Host window to reload. You do not need to re-press F5.

**Key npm scripts:**

```bash
npm run watch    # TypeScript watch mode — auto-recompiles on save
npm run compile  # Single compile run
npm run package  # Build a .vsix file for distribution via VS Code Marketplace
```

---

## File naming conventions and coding rules

- All new utility/service files go in `src/utils/`
- All new VS Code webview panel classes go in `src/panels/`
- All TypeScript types and interfaces go in `src/types/index.ts`
- New VS Code commands must be registered in two places: `package.json` under `contributes.commands` AND in `src/extension.ts` using `vscode.commands.registerCommand`
- Webview HTML is generated as a TypeScript template literal inside the panel class's `_getHtml(webview)` method — it is not a separate HTML file
- All JavaScript that runs inside the browser (injected via CDP) lives as a template literal string inside `cdpBridge.ts` in the `_injectCaptureScript()` async method
- The webview uses VS Code CSS variables (e.g. `var(--vscode-button-background)`) for all colours so it automatically matches the user's VS Code theme (dark, light, high contrast)
- All user-visible strings in the extension use sentence case, never title case