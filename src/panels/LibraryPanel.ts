import * as vscode from 'vscode';
import { LocatorEntry, LocatorFormat, ExtensionToWebviewMessage } from '../types';
import { formatForInsertion } from '../utils/locatorUtils';
import * as libraryService from '../utils/libraryService';

// ─── Team Library Panel (Phase 4A) ───────────────────────────────────────────
// A second webview view that shows the shared team locator library.

export class LibraryPanel implements vscode.WebviewViewProvider {
  public static readonly viewType = 'locatorlens.libraryPanel';

  private _view?: vscode.WebviewView;
  private _library: LocatorEntry[] = [];
  private _lastSynced: number = 0;
  private _context: vscode.ExtensionContext;

  constructor(
    private readonly _extensionUri: vscode.Uri,
    context: vscode.ExtensionContext
  ) {
    this._context = context;

    // Load from local cache on startup
    const cached = libraryService.readCache(context);
    if (cached) {
      this._library = cached.locators;
      this._lastSynced = cached.timestamp;
    }
  }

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

    webviewView.webview.onDidReceiveMessage(async (msg: { type: string;[key: string]: any }) => {
      switch (msg.type) {
        case 'ready':
          this._syncLibrary();
          // Try to refresh from API in background
          this._refreshFromApi();
          break;

        case 'insertAtCursor': {
          const entry = this._library.find(l => l.id === msg.id);
          if (!entry) { return; }
          const format = (msg.format || 'playwright') as LocatorFormat;
          this._insertAtCursor(formatForInsertion(entry, format));
          break;
        }

        case 'search':
          this._filterLocators(msg.query ?? '');
          break;

        case 'refresh':
          this._refreshFromApi();
          break;
      }
    });
  }

  /** Publish a locator from the main panel to the team library */
  async publishLocator(entry: LocatorEntry): Promise<void> {
    const config = vscode.workspace.getConfiguration('locatorlens');
    const apiKey = config.get<string>('apiKey');
    const workspaceId = config.get<string>('workspaceId');

    if (!apiKey || !workspaceId) {
      vscode.window.showErrorMessage(
        'Team library requires LocatorLens Team plan. Set your API key and workspace ID in settings.'
      );
      return;
    }

    try {
      await libraryService.publishLocator(entry, workspaceId, apiKey);
      this._library.unshift(entry);
      await libraryService.writeCache(this._context, this._library);
      this._syncLibrary();
      vscode.window.showInformationMessage(`Published "${entry.label}" to team library.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage('Failed to publish: ' + msg);
    }
  }

  private async _refreshFromApi(): Promise<void> {
    const config = vscode.workspace.getConfiguration('locatorlens');
    const apiKey = config.get<string>('apiKey');
    const workspaceId = config.get<string>('workspaceId');

    if (!apiKey || !workspaceId) { return; }

    try {
      this._library = await libraryService.fetchLibrary(workspaceId, apiKey);
      this._lastSynced = Date.now();
      await libraryService.writeCache(this._context, this._library);
      this._syncLibrary();
    } catch {
      // Silently fail — use cached data
    }
  }

  private _filterLocators(query: string): void {
    if (!query.trim()) {
      this._syncLibrary();
      return;
    }
    const q = query.toLowerCase();
    const filtered = this._library.filter(
      l =>
        l.label.toLowerCase().includes(q) ||
        l.pageUrl.toLowerCase().includes(q) ||
        l.tags.some(t => t.toLowerCase().includes(q)) ||
        l.playwright.toLowerCase().includes(q)
    );
    this._post({ type: 'locatorsUpdated', locators: filtered });
  }

  private _syncLibrary(): void {
    this._post({ type: 'locatorsUpdated', locators: this._library });
  }

  private _post(msg: ExtensionToWebviewMessage): void {
    this._view?.webview.postMessage(msg);
  }

  private _insertAtCursor(text: string): void {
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

  private _getHtml(_webview: vscode.Webview): string {
    const syncInfo = this._lastSynced
      ? `Last synced ${Math.round((Date.now() - this._lastSynced) / 60000)} min ago`
      : 'Not yet synced';

    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<title>Team Library</title>
<style>
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size);
    color: var(--vscode-foreground);
    background: var(--vscode-sideBar-background);
    padding: 0;
  }
  .header {
    padding: 10px 12px 8px;
    border-bottom: 1px solid var(--vscode-panel-border);
    display: flex; align-items: center; justify-content: space-between;
  }
  .logo { display: flex; align-items: center; gap: 7px; }
  .logo-icon { width:20px;height:20px;border-radius:5px;background:var(--vscode-button-background);display:flex;align-items:center;justify-content:center;font-size:12px; }
  .logo-text { font-weight: 600; font-size: 13px; }
  .sync-info { font-size: 10px; color: var(--vscode-descriptionForeground); }
  .search-bar {
    padding: 8px 12px;
    border-bottom: 1px solid var(--vscode-panel-border);
    display: flex; gap: 6px;
  }
  .search-input {
    flex: 1; padding: 5px 8px; font-size: 11px;
    border: 1px solid var(--vscode-input-border);
    background: var(--vscode-input-background);
    color: var(--vscode-input-foreground);
    border-radius: 3px; font-family: inherit;
    outline: none;
  }
  .search-input:focus { border-color: var(--vscode-focusBorder); }
  .btn {
    padding: 5px 8px; font-size: 11px; cursor: pointer;
    border-radius: 3px; border: 1px solid transparent;
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    font-family: inherit;
  }
  .btn:hover { background: var(--vscode-button-secondaryHoverBackground); }
  .card-list { padding: 6px 0; }
  .group-header {
    padding: 6px 12px; font-size: 11px; font-weight: 600;
    color: var(--vscode-descriptionForeground);
    border-bottom: 1px solid var(--vscode-panel-border);
    background: var(--vscode-sideBarSectionHeader-background);
  }
  .card {
    margin: 0 8px 6px; border-radius: 4px; border: 1px solid var(--vscode-panel-border);
    background: var(--vscode-editor-background); overflow: hidden;
  }
  .card:hover { border-color: var(--vscode-focusBorder); }
  .card-top { padding: 7px 10px; display: flex; align-items: center; gap: 6px; }
  .card-label { flex:1; font-size:12px; font-weight:500; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .badge { font-size:10px; padding:2px 5px; border-radius:10px; font-weight:500; }
  .badge.stable { background: var(--vscode-testing-iconPassed); color:#fff; }
  .badge.fragile { background: var(--vscode-testing-iconFailed); color:#fff; }
  .card-code {
    padding: 4px 10px 7px;
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
    border-top: 1px solid var(--vscode-panel-border);
    background: var(--vscode-textCodeBlock-background);
  }
  .card-actions {
    display: flex; border-top: 1px solid var(--vscode-panel-border);
  }
  .card-action {
    flex:1; padding:4px 6px; font-size:10px; cursor:pointer;
    border:none; background:transparent; color:var(--vscode-descriptionForeground);
    font-family:inherit; text-align:center;
    border-right: 1px solid var(--vscode-panel-border);
  }
  .card-action:last-child { border-right:none; }
  .card-action:hover { background:var(--vscode-list-hoverBackground); color:var(--vscode-foreground); }
  .empty { padding: 32px 20px; text-align: center; color: var(--vscode-descriptionForeground); }
  .empty-icon { font-size: 28px; margin-bottom: 10px; }
  .empty-title { font-size: 13px; font-weight: 500; color: var(--vscode-foreground); margin-bottom: 6px; }
  .empty-desc { font-size: 11px; line-height: 1.5; }
  .tag { display:inline-block; font-size:9px; padding:1px 5px; border-radius:8px; background:var(--vscode-badge-background); color:var(--vscode-badge-foreground); margin:0 2px; }
</style>
</head>
<body>
<div class="header">
  <div class="logo">
    <div class="logo-icon">📚</div>
    <span class="logo-text">Team Library</span>
  </div>
  <div>
    <span class="sync-info" id="syncInfo">${syncInfo}</span>
  </div>
</div>
<div class="search-bar">
  <input class="search-input" id="searchInput" placeholder="Search by label, URL, or tag…" oninput="onSearch()">
  <button class="btn" onclick="onRefresh()">↻ Sync</button>
</div>
<div id="cardList" class="card-list"></div>
<script>
  const vscode = acquireVsCodeApi();
  let locators = [];

  vscode.postMessage({ type: 'ready' });

  window.addEventListener('message', e => {
    const msg = e.data;
    if (msg.type === 'locatorsUpdated') {
      locators = msg.locators;
      render();
    }
  });

  function onSearch() {
    const q = document.getElementById('searchInput').value;
    vscode.postMessage({ type: 'search', query: q });
  }

  function onRefresh() {
    vscode.postMessage({ type: 'refresh' });
    document.getElementById('syncInfo').textContent = 'Syncing…';
  }

  function render() {
    const list = document.getElementById('cardList');
    if (locators.length === 0) {
      list.innerHTML = '<div class="empty"><div class="empty-icon">📚</div><div class="empty-title">Team library is empty</div><div class="empty-desc">Publish locators from the main panel<br>to share with your team.</div></div>';
      return;
    }
    // Group by pageUrl domain
    const groups = {};
    for (const l of locators) {
      let domain;
      try { domain = new URL(l.pageUrl).hostname; } catch { domain = l.pageUrl; }
      if (!groups[domain]) groups[domain] = [];
      groups[domain].push(l);
    }
    let html = '';
    for (const [domain, items] of Object.entries(groups)) {
      html += '<div class="group-header">' + esc(domain) + ' (' + items.length + ')</div>';
      for (const entry of items) {
        const r = entry.stability === 'stable' ? 'stable' : 'fragile';
        const tags = (entry.tags || []).map(t => '<span class="tag">' + esc(t) + '</span>').join(' ');
        html += '<div class="card"><div class="card-top"><span class="card-label">' + esc(entry.label) + '</span>' + tags + '<span class="badge ' + r + '">' + (entry.stabilityScore || '?') + '</span></div>';
        html += '<div class="card-code">' + esc('page.' + entry.playwright) + '</div>';
        html += '<div class="card-actions"><button class="card-action" onclick="useLocator(\\'' + entry.id + '\\')">Use this</button><button class="card-action" onclick="copyLocator(\\'' + entry.id + '\\')">Copy</button></div></div>';
      }
    }
    list.innerHTML = html;
  }

  function useLocator(id) {
    vscode.postMessage({ type: 'insertAtCursor', id, format: 'playwright' });
  }
  function copyLocator(id) {
    const entry = locators.find(l => l.id === id);
    if (entry) navigator.clipboard.writeText('page.' + entry.playwright);
  }
  function esc(s) { return (s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

  render();
</script>
</body>
</html>`;
  }
}
