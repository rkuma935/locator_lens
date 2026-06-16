import * as vscode from 'vscode';
import * as path from 'path';
import { LocatorEntry, WebviewToExtensionMessage, ExtensionToWebviewMessage, LocatorFormat } from '../types';
import { createLocatorEntry, formatForInsertion } from '../utils/locatorUtils';
import { CdpBridge } from '../utils/cdpBridge';
import { analyseLocator as aiAnalyseLocator } from '../utils/aiService';
import { generatePomClass, writePomFile } from '../utils/pomGenerator';

export class LocatorPanel implements vscode.WebviewViewProvider {
  public static readonly viewType = 'locatorlens.mainPanel';

  private _view?: vscode.WebviewView;
  private _locators: LocatorEntry[] = [];
  private _isCapturing = false;
  private _bridge: CdpBridge = new CdpBridge();
  private _onPublish?: (entry: LocatorEntry) => void;

  constructor(private readonly _extensionUri: vscode.Uri) {}

  dispose() {
    this._bridge.dispose();
  }

  // ─── Called by VS Code when the sidebar view is opened ─────────────────────
  resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ) {
    this._view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this._extensionUri],
    };

    webviewView.webview.html = this._getHtml(webviewView.webview);

    // ── Handle messages coming FROM the webview ──────────────────────────────
    webviewView.webview.onDidReceiveMessage((msg: WebviewToExtensionMessage) => {
      switch (msg.type) {
        case 'ready':
          this._syncLocators();
          break;

        case 'copyLocator': {
          const entry = this._locators.find(l => l.id === msg.id);
          if (!entry) { return; }
          const text = formatForInsertion(entry, msg.format);
          vscode.env.clipboard.writeText(text);
          vscode.window.showInformationMessage(`Copied ${msg.format} locator to clipboard`);
          break;
        }

        case 'insertAtCursor': {
          const entry = this._locators.find(l => l.id === msg.id);
          if (!entry) { return; }
          this._insertAtCursor(formatForInsertion(entry, msg.format));
          break;
        }

        case 'deleteLocator':
          this._locators = this._locators.filter(l => l.id !== msg.id);
          this._syncLocators();
          break;

        case 'renameLocator': {
          const entry = this._locators.find(l => l.id === msg.id);
          if (entry) { entry.label = msg.label; }
          this._syncLocators();
          break;
        }

        case 'analyseLocator':
          this._analyseLocator(msg.id);
          break;

        case 'startCapture':
          this.startCapture();
          break;

        case 'generatePom':
          this._generatePom();
          break;

        case 'exportLocators':
          this._exportLocators();
          break;

        case 'publishLocator': {
          const entry = this._locators.find(l => l.id === msg.id);
          if (entry && this._onPublish) { this._onPublish(entry); }
          break;
        }

        case 'clearAll':
          this._locators = [];
          this._syncLocators();
          break;
      }
    });
  }

  // ─── Public API used by extension.ts commands ──────────────────────────────

  async startCapture() {
    this._post({ type: 'captureStarted' });
    try {
      if (!this._bridge.isConnected) {
        await this._bridge.launch();
      }
      this._isCapturing = true;
      await this._bridge.startCapture((element) => {
        const entry = createLocatorEntry(element);
        this._locators.unshift(entry);
        this._syncLocators();
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage('LocatorLens: ' + msg);
      this._isCapturing = false;
      this._post({ type: 'captureStopped' });
    }
  }

  stopCapture() {
    this._isCapturing = false;
    this._bridge.stopCapture();
    this._post({ type: 'captureStopped' });
  }

  clearLocators() {
    this._locators = [];
    this._syncLocators();
  }

  // ─── Add a locator (called from CDP bridge in Phase 2) ─────────────────────
  addLocator(params: { playwright: string; css: string; xpath: string; pageUrl: string }) {
    const entry = createLocatorEntry(params);
    this._locators.unshift(entry);   // newest first
    this._syncLocators();
    return entry;
  }

  // ─── Add a demo/test locator (for development only) ────────────────────────
  addDemoLocator() {
    const demos = [
      {
        playwright: "getByRole('button', { name: 'Sign in' })",
        css: 'button.auth-submit',
        xpath: "//button[contains(@class,'auth-submit')]",
        pageUrl: 'https://example.com/login',
      },
      {
        playwright: "getByPlaceholder('Email address')",
        css: 'input[placeholder="Email address"]',
        xpath: "//input[@placeholder='Email address']",
        pageUrl: 'https://example.com/login',
      },
      {
        playwright: "locator('#app > div:nth-child(3) > button')",
        css: '#app > div:nth-child(3) > button',
        xpath: "//*[@id='app']/div[3]/button",
        pageUrl: 'https://example.com/login',
      },
    ];
    const pick = demos[this._locators.length % demos.length];
    this.addLocator(pick);
  }

  // ─── Private helpers ───────────────────────────────────────────────────────

  private _syncLocators() {
    this._post({ type: 'locatorsUpdated', locators: this._locators });
  }

  private _post(msg: ExtensionToWebviewMessage) {
    this._view?.webview.postMessage(msg);
  }

  private _insertAtCursor(text: string) {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showWarningMessage('Open a test file first, then insert.');
      return;
    }
    editor.edit(edit => {
      for (const sel of editor.selections) {
        edit.replace(sel, text);
      }
    });
  }

  private async _analyseLocator(id: string) {
    const entry = this._locators.find(l => l.id === id);
    if (!entry) { return; }

    const apiKey = vscode.workspace.getConfiguration('locatorlens').get<string>('apiKey');
    if (!apiKey) {
      this._post({
        type: 'error',
        message: 'AI analysis requires an Anthropic API key. Go to VS Code Settings → search "locatorlens" → paste your key in the Api Key field.',
      });
      // Fall back to heuristic score
      this._post({
        type: 'locatorAnalysed',
        id,
        score: entry.stabilityScore,
        rating: entry.stability === 'unknown' ? 'fragile' : entry.stability,
        reason: entry.stabilityReason,
      });
      return;
    }

    // Show loading state
    this._post({ type: 'info', message: 'Analysing locator with AI…' });

    try {
      const result = await aiAnalyseLocator(entry, apiKey);
      // Update the entry in memory
      entry.stabilityScore = result.score;
      entry.stability = result.rating;
      entry.stabilityReason = result.reason;

      this._post({
        type: 'locatorAnalysed',
        id,
        score: result.score,
        rating: result.rating,
        reason: result.reason,
        suggestions: result.suggestions,
        fixes: result.fixes,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this._post({ type: 'error', message: 'AI analysis failed: ' + msg });
      // Fall back to heuristic
      this._post({
        type: 'locatorAnalysed',
        id,
        score: entry.stabilityScore,
        rating: entry.stability === 'unknown' ? 'fragile' : entry.stability,
        reason: entry.stabilityReason,
      });
    }
  }

  private async _generatePom() {
    if (this._locators.length < 2) {
      vscode.window.showWarningMessage('Capture at least 2 locators before generating a Page Object Model.');
      return;
    }

    const pageName = await vscode.window.showInputBox({
      prompt: 'Page class name (e.g. LoginPage)',
      placeHolder: 'LoginPage',
      validateInput: (v) => {
        if (!v || !/^[A-Z][a-zA-Z0-9]*$/.test(v)) {
          return 'Use PascalCase with no spaces (e.g. LoginPage, CheckoutPage)';
        }
        return null;
      },
    });

    if (!pageName) { return; }

    const pageUrl = this._locators[0]?.pageUrl || 'https://example.com';
    const source = generatePomClass(this._locators, pageName, pageUrl);

    try {
      await writePomFile(source, pageName);
      vscode.window.showInformationMessage(`LocatorLens: Generated ${pageName}.ts in pages/ folder.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage('POM generation failed: ' + msg);
    }
  }

  private async _exportLocators() {
    const data = JSON.stringify({ locators: this._locators, exportedAt: new Date().toISOString() }, null, 2);

    // Determine save path: prefer workspace root, fall back to Save-As dialog
    let fileUri: vscode.Uri | undefined;
    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (workspaceFolders && workspaceFolders.length > 0) {
      fileUri = vscode.Uri.file(path.join(workspaceFolders[0].uri.fsPath, 'locators.json'));
    } else {
      fileUri = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file('locators.json'),
        filters: { 'JSON': ['json'] },
        saveLabel: 'Export Locators',
      });
    }

    if (!fileUri) { return; }  // user cancelled

    const encoder = new TextEncoder();
    await vscode.workspace.fs.writeFile(fileUri, encoder.encode(data));

    const doc = await vscode.workspace.openTextDocument(fileUri);
    await vscode.window.showTextDocument(doc);
    vscode.window.showInformationMessage(`Exported ${this._locators.length} locators to ${path.basename(fileUri.fsPath)}`);
  }

  /** Set the callback for when a user wants to publish a locator to the team library */
  setPublishHandler(handler: (entry: LocatorEntry) => void) {
    this._onPublish = handler;
  }

  /** Get current locator list (used by extension.ts for export) */
  getLocators(): LocatorEntry[] {
    return this._locators;
  }

  // ─── Build the full webview HTML ───────────────────────────────────────────
  private _getHtml(_webview: vscode.Webview): string {
    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<title>LocatorLens</title>
<style>
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

  body {
    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size);
    color: var(--vscode-foreground);
    background: var(--vscode-sideBar-background);
    padding: 0;
    overflow-x: hidden;
  }

  /* ── Header ── */
  .header {
    padding: 10px 12px 8px;
    border-bottom: 1px solid var(--vscode-sideBarSectionHeader-border, var(--vscode-panel-border));
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .logo { display: flex; align-items: center; gap: 7px; }
  .logo-icon {
    width: 20px; height: 20px; border-radius: 5px;
    background: var(--vscode-button-background);
    display: flex; align-items: center; justify-content: center;
    font-size: 12px;
  }
  .logo-text { font-weight: 600; font-size: 13px; letter-spacing: -.01em; }
  .status-dot {
    width: 7px; height: 7px; border-radius: 50%;
    background: var(--vscode-testing-iconSkipped);
    flex-shrink: 0;
    transition: background .3s;
  }
  .status-dot.active { background: var(--vscode-testing-iconPassed); }
  .status-dot.capturing { background: var(--vscode-charts-orange); animation: pulse 1s infinite; }
  @keyframes pulse { 0%,100%{opacity:1} 50%{opacity:.4} }

  /* ── Controls bar ── */
  .controls {
    padding: 8px 12px;
    display: flex;
    gap: 6px;
    border-bottom: 1px solid var(--vscode-panel-border);
  }
  .btn {
    flex: 1;
    padding: 5px 8px;
    font-size: 11px;
    font-family: var(--vscode-font-family);
    cursor: pointer;
    border-radius: 3px;
    border: 1px solid var(--vscode-button-border, transparent);
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    white-space: nowrap;
    text-align: center;
    transition: background .15s;
  }
  .btn:hover { background: var(--vscode-button-secondaryHoverBackground); }
  .btn.primary {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
  }
  .btn.primary:hover { background: var(--vscode-button-hoverBackground); }
  .btn.danger { background: transparent; color: var(--vscode-errorForeground); border-color: transparent; }
  .btn:disabled { opacity: .5; cursor: default; }

  /* ── Format selector ── */
  .format-tabs {
    padding: 6px 12px;
    display: flex;
    gap: 2px;
    border-bottom: 1px solid var(--vscode-panel-border);
  }
  .fmt-tab {
    flex: 1; padding: 3px 6px; font-size: 11px; cursor: pointer;
    border-radius: 3px; border: none;
    background: transparent;
    color: var(--vscode-descriptionForeground);
    font-family: var(--vscode-editor-font-family, monospace);
    text-align: center;
    transition: background .1s;
  }
  .fmt-tab:hover { background: var(--vscode-list-hoverBackground); }
  .fmt-tab.active {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
  }

  /* ── Locator list ── */
  .locator-list { padding: 6px 0; }

  .locator-card {
    margin: 0 8px 6px;
    border-radius: 4px;
    border: 1px solid var(--vscode-panel-border);
    background: var(--vscode-editor-background);
    overflow: hidden;
    transition: border-color .15s;
  }
  .locator-card:hover { border-color: var(--vscode-focusBorder); }

  .card-header {
    padding: 7px 10px 5px;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .card-label {
    flex: 1;
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: text;
  }
  .card-label[contenteditable="true"] {
    outline: 1px solid var(--vscode-focusBorder);
    border-radius: 2px;
    padding: 0 3px;
    white-space: normal;
    cursor: text;
  }

  /* Stability badge */
  .stability {
    font-size: 10px;
    padding: 2px 5px;
    border-radius: 10px;
    font-weight: 500;
    flex-shrink: 0;
    cursor: help;
  }
  .stability.stable  { background: var(--vscode-testing-iconPassed);    color: #fff; }
  .stability.fragile { background: var(--vscode-testing-iconFailed);     color: #fff; }
  .stability.unknown { background: var(--vscode-testing-iconSkipped);    color: var(--vscode-foreground); }

  .score-bar-wrap { height: 3px; background: var(--vscode-panel-border); border-radius: 2px; flex-shrink: 0; width: 36px; }
  .score-bar { height: 100%; border-radius: 2px; transition: width .4s; }

  /* Locator code */
  .card-code {
    padding: 4px 10px 7px;
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 11px;
    color: var(--vscode-editor-foreground);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
    border-top: 1px solid var(--vscode-panel-border);
    background: var(--vscode-textCodeBlock-background, var(--vscode-editor-background));
  }
  .card-code:hover { color: var(--vscode-textLink-foreground); }

  /* Card action row */
  .card-actions {
    display: flex;
    border-top: 1px solid var(--vscode-panel-border);
  }
  .card-action {
    flex: 1; padding: 4px 6px; font-size: 10px;
    cursor: pointer; border: none; background: transparent;
    color: var(--vscode-descriptionForeground);
    font-family: var(--vscode-font-family);
    text-align: center;
    border-right: 1px solid var(--vscode-panel-border);
    transition: background .1s;
  }
  .card-action:last-child { border-right: none; }
  .card-action:hover { background: var(--vscode-list-hoverBackground); color: var(--vscode-foreground); }

  /* Stability reason tooltip text */
  .card-reason {
    padding: 4px 10px 6px;
    font-size: 10px;
    color: var(--vscode-descriptionForeground);
    border-top: 1px solid var(--vscode-panel-border);
    display: none;
    line-height: 1.4;
  }
  .locator-card.show-reason .card-reason { display: block; }

  /* ── Empty state ── */
  .empty {
    padding: 32px 20px;
    text-align: center;
    color: var(--vscode-descriptionForeground);
  }
  .empty-icon { font-size: 28px; margin-bottom: 10px; }
  .empty-title { font-size: 13px; font-weight: 500; margin-bottom: 6px; color: var(--vscode-foreground); }
  .empty-desc { font-size: 11px; line-height: 1.5; }

  /* ── Page URL badge ── */
  .card-url {
    padding: 0 10px 5px;
    font-size: 10px;
    color: var(--vscode-descriptionForeground);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* ── Count badge ── */
  .count-badge {
    font-size: 10px;
    padding: 1px 6px;
    border-radius: 10px;
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
  }

  /* ── Dev demo banner ── */
  .dev-banner {
    margin: 6px 8px 2px;
    padding: 6px 10px;
    background: var(--vscode-editorInfo-background, rgba(0,120,212,.1));
    border: 1px solid var(--vscode-editorInfo-border, rgba(0,120,212,.3));
    border-radius: 4px;
    font-size: 10px;
    color: var(--vscode-descriptionForeground);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .dev-banner-dismiss { cursor: pointer; opacity: .6; font-size: 12px; }
  .dev-banner-dismiss:hover { opacity: 1; }
</style>
</head>
<body>

<!-- ── Header ──────────────────────────────────────────────── -->
<div class="header">
  <div class="logo">
    <div class="logo-icon">🎯</div>
    <span class="logo-text">LocatorLens</span>
  </div>
  <div style="display:flex;align-items:center;gap:6px">
    <span id="countBadge" class="count-badge" style="display:none">0</span>
    <div id="statusDot" class="status-dot" title="Idle"></div>
  </div>
</div>

<!-- ── Controls ────────────────────────────────────────────── -->
<div class="controls">
  <button id="btnCapture" class="btn primary" onclick="onStartCapture()">▶ Start Capture</button>
  <button id="btnPom"     class="btn"         onclick="onGeneratePom()"  title="Generate Page Object Model">POM</button>
  <button id="btnExport"  class="btn"         onclick="onExport()"       title="Export locators to JSON">Export</button>
  <button id="btnClear"   class="btn danger"  onclick="onClearAll()">Clear</button>
</div>

<!-- ── Format selector ─────────────────────────────────────── -->
<div class="format-tabs">
  <button class="fmt-tab active" data-fmt="playwright" onclick="setFormat('playwright')">Playwright</button>
  <button class="fmt-tab"        data-fmt="css"        onclick="setFormat('css')">CSS</button>
  <button class="fmt-tab"        data-fmt="xpath"      onclick="setFormat('xpath')">XPath</button>
</div>

<!-- ── Locator list ─────────────────────────────────────────── -->
<div id="locatorList" class="locator-list"></div>

<script>
  const vscode = acquireVsCodeApi();
  let locators = [];
  let activeFormat = 'playwright';

  // ── Boot: tell extension webview is ready ──
  vscode.postMessage({ type: 'ready' });

  // ── Listen for messages from extension ────
  window.addEventListener('message', e => {
    const msg = e.data;
    switch (msg.type) {
      case 'locatorsUpdated':
        locators = msg.locators;
        renderList();
        break;
      case 'captureStarted':
        document.getElementById('statusDot').className = 'status-dot capturing';
        document.getElementById('statusDot').title = 'Capturing…';
        document.getElementById('btnCapture').textContent = '⏹ Stop';
        document.getElementById('btnCapture').onclick = onStopCapture;
        break;
      case 'captureStopped':
        document.getElementById('statusDot').className = 'status-dot active';
        document.getElementById('statusDot').title = 'Connected';
        document.getElementById('btnCapture').textContent = '▶ Start Capture';
        document.getElementById('btnCapture').onclick = onStartCapture;
        break;
      case 'locatorAnalysed': {
        const entry = locators.find(l => l.id === msg.id);
        if (entry) {
          entry.stabilityScore = msg.score;
          entry.stability = msg.rating;
          entry.stabilityReason = msg.reason;
          renderList();
        }
        break;
      }
      case 'error':
        showToast(msg.message, 'error');
        break;
      case 'info':
        showToast(msg.message, 'info');
        break;
    }
  });

  // ── Format selection ───────────────────────
  function setFormat(fmt) {
    activeFormat = fmt;
    document.querySelectorAll('.fmt-tab').forEach(t => {
      t.classList.toggle('active', t.dataset.fmt === fmt);
    });
    renderList();
  }

  // ── Render the full list ───────────────────
  function renderList() {
    const list = document.getElementById('locatorList');
    const badge = document.getElementById('countBadge');

    badge.textContent = locators.length;
    badge.style.display = locators.length ? 'inline' : 'none';

    if (locators.length === 0) {
      list.innerHTML = \`
        <div class="empty">
          <div class="empty-icon">🎯</div>
          <div class="empty-title">No locators captured yet</div>
          <div class="empty-desc">
            Click <strong>Start Capture</strong>, then click<br>
            any element in your browser to capture its locator.
          </div>
        </div>\`;
      return;
    }

    list.innerHTML = locators.map(entry => renderCard(entry)).join('');
  }

  // ── Render a single locator card ────────────
  function renderCard(entry) {
    const locStr = escHtml(getLocatorString(entry));
    const score  = entry.stabilityScore ?? 50;
    const rating = entry.stability ?? 'unknown';
    const color  = rating === 'stable' ? 'var(--vscode-testing-iconPassed)' :
                   rating === 'fragile' ? 'var(--vscode-testing-iconFailed)' :
                   'var(--vscode-testing-iconSkipped)';
    const domain = (() => { try { return new URL(entry.pageUrl).hostname; } catch { return entry.pageUrl; } })();

    return \`
<div class="locator-card" id="card-\${entry.id}">
  <div class="card-header">
    <span class="card-label"
          contenteditable="false"
          ondblclick="startRename(this, '\${entry.id}')"
          onblur="finishRename(this, '\${entry.id}')"
          onkeydown="if(event.key==='Enter'){event.preventDefault();this.blur()}"
    >\${escHtml(entry.label)}</span>
    <div class="score-bar-wrap" title="Stability: \${score}/100">
      <div class="score-bar" style="width:\${score}%;background:\${color}"></div>
    </div>
    <span class="stability \${rating}"
          onclick="toggleReason('\${entry.id}')"
          title="\${escHtml(entry.stabilityReason)}">\${score}</span>
  </div>
  <div class="card-url" title="\${escHtml(entry.pageUrl)}">\${escHtml(domain)}</div>
  <div class="card-code"
       onclick="copyLocator('\${entry.id}')"
       title="Click to copy">\${locStr}</div>
  <div class="card-reason" id="reason-\${entry.id}">\${escHtml(entry.stabilityReason)}</div>
  <div class="card-actions">
    <button class="card-action" onclick="copyLocator('\${entry.id}')">Copy</button>
    <button class="card-action" onclick="insertLocator('\${entry.id}')">Insert</button>
    <button class="card-action" onclick="analyseLocator('\${entry.id}')" title="AI stability analysis">AI Score</button>
    <button class="card-action" onclick="publishLocator('\${entry.id}')" title="Publish to team library">Publish</button>
    <button class="card-action" onclick="deleteLocator('\${entry.id}')">Delete</button>
  </div>
</div>\`;
  }

  // ── Actions ────────────────────────────────
  function copyLocator(id) {
    vscode.postMessage({ type: 'copyLocator', id, format: activeFormat });
    const card = document.getElementById('card-' + id);
    if (card) {
      card.style.borderColor = 'var(--vscode-focusBorder)';
      setTimeout(() => card.style.borderColor = '', 600);
    }
  }

  function insertLocator(id) {
    vscode.postMessage({ type: 'insertAtCursor', id, format: activeFormat });
  }

  function deleteLocator(id) {
    vscode.postMessage({ type: 'deleteLocator', id });
  }

  function analyseLocator(id) {
    vscode.postMessage({ type: 'analyseLocator', id });
  }

  function toggleReason(id) {
    const card = document.getElementById('card-' + id);
    card?.classList.toggle('show-reason');
  }

  function startRename(el, _id) {
    el.contentEditable = 'true';
    el.focus();
    // select all
    const range = document.createRange();
    range.selectNodeContents(el);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
  }

  function finishRename(el, id) {
    el.contentEditable = 'false';
    vscode.postMessage({ type: 'renameLocator', id, label: el.textContent.trim() });
  }

  function onStartCapture() {
    vscode.postMessage({ type: 'startCapture' });
  }

  function onStopCapture() {
    // Extension will handle stop from the notification action
    document.getElementById('statusDot').className = 'status-dot';
    document.getElementById('btnCapture').textContent = '▶ Start Capture';
    document.getElementById('btnCapture').onclick = onStartCapture;
  }

  function onAddDemo() {
    // Asks extension to inject a demo locator (dev / testing only)
    vscode.postMessage({ type: 'startCapture' });  // triggers addDemoLocator via command
    vscode.postMessage({ type: 'ready' });
  }

  function onClearAll() {
    vscode.postMessage({ type: 'clearAll' });
  }

  function onGeneratePom() {
    vscode.postMessage({ type: 'generatePom' });
  }

  function onExport() {
    vscode.postMessage({ type: 'exportLocators' });
  }

  function publishLocator(id) {
    vscode.postMessage({ type: 'publishLocator', id });
  }

  // ── Helpers ────────────────────────────────
  function getLocatorString(entry) {
    switch (activeFormat) {
      case 'playwright': {
        const base = 'page.' + entry.playwright;
        if (entry.isCanvas && entry.canvasPosition) {
          return base + '.click({ position: { x: ' + entry.canvasPosition.x + ', y: ' + entry.canvasPosition.y + ' } })';
        }
        return base;
      }
      case 'css':   return entry.css;
      case 'xpath': return entry.xpath;
      default: {
        const base = 'page.' + entry.playwright;
        if (entry.isCanvas && entry.canvasPosition) {
          return base + '.click({ position: { x: ' + entry.canvasPosition.x + ', y: ' + entry.canvasPosition.y + ' } })';
        }
        return base;
      }
    }
  }

  function escHtml(str) {
    return (str ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  function showToast(msg, level) {
    const el = document.createElement('div');
    el.style.cssText = \`
      position: fixed; bottom: 12px; left: 50%; transform: translateX(-50%);
      background: var(--vscode-notifications-background);
      border: 1px solid var(--vscode-notifications-border);
      color: var(--vscode-notifications-foreground);
      padding: 6px 14px; border-radius: 4px; font-size: 11px;
      z-index: 999; max-width: 90%;
    \`;
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  renderList();
</script>
</body>
</html>`;
  }
}