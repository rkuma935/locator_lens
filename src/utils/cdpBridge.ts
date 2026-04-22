import * as vscode from 'vscode';
import * as cp from 'child_process';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import WebSocket from 'ws';

// ─── Types ────────────────────────────────────────────────────────────────────
export interface CapturedElement {
  playwright: string;
  css: string;
  xpath: string;
  pageUrl: string;
  isShadowDom?: boolean;
  isInsideIframe?: boolean;
  frameSelector?: string;
  isCanvas?: boolean;
  canvasPosition?: { x: number; y: number; width: number; height: number };
  isWebComponent?: boolean;
  dragRole?: 'source' | 'target';
}

type CdpCallback = (element: CapturedElement) => void;

// ─── Chrome executable paths by platform ─────────────────────────────────────
function findChrome(): string | null {
  const candidates: string[] = [];

  if (process.platform === 'win32') {
    const base = [
      process.env['PROGRAMFILES'],
      process.env['PROGRAMFILES(X86)'],
      process.env['LOCALAPPDATA'],
    ].filter(Boolean) as string[];

    for (const b of base) {
      candidates.push(
        path.join(b, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(b, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(b, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      );
    }
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    );
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/chromium-browser',
      '/usr/bin/chromium',
      '/usr/bin/microsoft-edge',
    );
  }

  return candidates.find(p => {
    try { return fs.existsSync(p); } catch { return false; }
  }) ?? null;
}

// ─── The CDP Bridge ───────────────────────────────────────────────────────────
export class CdpBridge {
  private _chromeProcess: cp.ChildProcess | null = null;
  private _ws: WebSocket | null = null;
  private _cmdId = 1;
  private _pendingCallbacks = new Map<number, (result: unknown) => void>();
  private _onElement: CdpCallback | null = null;
  private _capturing = false;
  private _currentWsUrl: string | null = null;
  private _targetWatcher: NodeJS.Timeout | null = null;
  private _isReconnecting = false;
  private _executionContexts = new Map<number, { frameId: string; isDefault: boolean }>();
  private _knownTargetIds = new Set<string>();
  private _captureScript: string | null = null;

  // ── Launch Chrome and connect ──────────────────────────────────────────────
  async launch(): Promise<void> {
    const chromePath = findChrome();
    if (!chromePath) {
      throw new Error(
        'Could not find Chrome, Edge, or Brave on this machine.\n' +
        'Please install Google Chrome and try again.'
      );
    }

    // Kill any leftover process on 9222
    await this._freePort();

    const browserName = path.basename(chromePath, '.exe').replace(/-/g, ' ');
    vscode.window.showInformationMessage(`LocatorLens: Launching ${browserName}…`);

    // Use a dedicated temp profile dir so Chrome always opens a new isolated window
    // instead of reusing an already-running Chrome instance (which would ignore
    // --remote-debugging-port and cause the "CDP did not respond" error).
    const profileDir = path.join(os.tmpdir(), 'locatorlens-chrome-profile');

    this._chromeProcess = cp.spawn(chromePath, [
      '--remote-debugging-port=9222',
      `--user-data-dir=${profileDir}`,       // isolated profile → forces a brand-new window
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--new-window',                        // open as a window, not a tab in existing Chrome
      'about:blank',                         // start on blank tab so user sees a fresh page
    ], { stdio: 'ignore', detached: false });

    this._chromeProcess.on('error', (err) => {
      vscode.window.showErrorMessage(`LocatorLens: Browser error — ${err.message}`);
    });

    // Wait for CDP to become available
    await this._waitForCdp();
    await this._connectCdp();
  }

  // ── Start intercepting clicks ──────────────────────────────────────────────
  async startCapture(onElement: CdpCallback): Promise<void> {
    this._onElement = onElement;
    this._capturing = true;
    await this._injectCaptureScript();
    this._startTargetWatcher();
    vscode.window.showInformationMessage(
      'LocatorLens: Alt+Click any element in the browser to capture its locator. Normal clicks work as usual.',
      'Stop Capture'
    ).then(action => {
      if (action === 'Stop Capture') { this.stopCapture(); }
    });
  }

  // ── Stop intercepting clicks ───────────────────────────────────────────────
  stopCapture(): void {
    this._capturing = false;
    this._captureScript = null;
    this._stopTargetWatcher();
    this._onElement = null;
    const cleanupExpr = `
      window.__locatorLensActive = false;
      window.__locatorLensCapturing = false;
      const overlay = document.getElementById('__locatorLensOverlay');
      if (overlay) overlay.remove();
      const toolbar = document.getElementById('__locatorLensToolbar');
      if (toolbar) toolbar.remove();
    `;
    // Clean up main frame and all tracked child frames
    this._send('Runtime.evaluate', { expression: cleanupExpr }).catch(() => {});
    for (const [ctxId] of this._executionContexts) {
      this._send('Runtime.evaluate', { expression: cleanupExpr, contextId: ctxId }).catch(() => {});
    }
  }

  // ── Navigate the browser to a URL ─────────────────────────────────────────
  async navigateTo(url: string): Promise<void> {
    await this._send('Page.navigate', { url });
  }

  // ── Tear down everything ───────────────────────────────────────────────────
  dispose(): void {
    this.stopCapture();
    this._stopTargetWatcher();
    try { this._ws?.close(); } catch {}
    try { this._chromeProcess?.kill(); } catch {}
    this._ws = null;
    this._chromeProcess = null;
    this._currentWsUrl = null;
    this._captureScript = null;
    this._knownTargetIds.clear();
    this._executionContexts.clear();
  }

  get isConnected(): boolean {
    return this._ws?.readyState === WebSocket.OPEN;
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  private async _waitForCdp(retries = 40, delayMs = 500): Promise<void> {
    for (let i = 0; i < retries; i++) {
      try {
        await this._httpGet('http://localhost:9222/json/version');
        return;
      } catch {
        await sleep(delayMs);
      }
    }
    throw new Error(
      'Browser started but DevTools Protocol did not respond after 20 s.\n' +
      'Make sure no other Chrome instance is using port 9222, then try again.'
    );
  }

  private async _connectCdp(wsUrl?: string): Promise<void> {
    const chosenWsUrl = wsUrl ?? await this._resolvePreferredWsUrl();

    if (!chosenWsUrl) {
      throw new Error('No debuggable browser tab found.');
    }

    if (this._ws) {
      try { this._ws.removeAllListeners(); } catch {}
      try { this._ws.close(); } catch {}
      this._ws = null;
    }

    this._pendingCallbacks.clear();

    await new Promise<void>((resolve, reject) => {
      this._ws = new WebSocket(chosenWsUrl);

      this._ws.on('open', async () => {
        // Enable required CDP domains
        await this._send('Runtime.enable', {});
        await this._send('Page.enable', {});
        // Register a binding so injected JS can call back into Node
        await this._send('Runtime.addBinding', { name: '__locatorLensCallback' });
        this._currentWsUrl = chosenWsUrl;
        resolve();
      });

      this._ws.on('message', (data: WebSocket.RawData) => {
        this._handleMessage(JSON.parse(data.toString()));
      });

      this._ws.on('error', reject);
    });
  }

  private async _resolvePreferredWsUrl(): Promise<string | null> {
    const active = await this._getActivePageTarget();
    if (active?.webSocketDebuggerUrl) {
      return active.webSocketDebuggerUrl;
    }

    const raw = await this._httpGet('http://localhost:9222/json');
    const targets: Array<{ type: string; url?: string; webSocketDebuggerUrl?: string }> = JSON.parse(raw);
    const pages = targets.filter(t => t.type === 'page' && !!t.webSocketDebuggerUrl);

    if (pages.length === 0) {
      return null;
    }

    const nonBlank = pages.find(t => (t.url ?? '').trim() && t.url !== 'about:blank');
    return (nonBlank ?? pages[0]).webSocketDebuggerUrl ?? null;
  }

  private async _getActivePageTarget(): Promise<{ webSocketDebuggerUrl?: string; type?: string } | null> {
    try {
      const raw = await this._httpGet('http://localhost:9222/json');
      const targets = JSON.parse(raw) as Array<{ type: string; url?: string; webSocketDebuggerUrl?: string }>;
      const pages = targets.filter(t => t.type === 'page' && !!t.webSocketDebuggerUrl);
      if (pages.length > 0) {
        const nonBlank = pages.find(t => t.url !== 'about:blank');
        return nonBlank ?? pages[0];
      }
    } catch {}
    return null;
  }

  private _startTargetWatcher(): void {
    if (this._targetWatcher) {
      return;
    }

    // Seed with all currently open page targets so first poll doesn't treat them as new
    this._httpGet('http://localhost:9222/json')
      .then(raw => {
        const targets = JSON.parse(raw) as Array<{ id: string; type: string }>;
        for (const t of targets) {
          if (t.type === 'page') { this._knownTargetIds.add(t.id); }
        }
      })
      .catch(() => {});

    this._targetWatcher = setInterval(() => {
      if (!this._capturing || this._isReconnecting) {
        return;
      }

      void (async () => {
        try {
          const raw = await this._httpGet('http://localhost:9222/json');
          const targets = JSON.parse(raw) as Array<{ id: string; type: string; url?: string; webSocketDebuggerUrl?: string }>;
          const pages = targets.filter(t => t.type === 'page' && !!t.webSocketDebuggerUrl);

          for (const page of pages) {
            if (!this._knownTargetIds.has(page.id)) {
              this._knownTargetIds.add(page.id);
              // New tab opened — switch to it and inject capture
              if (page.url && page.url !== 'about:blank' && page.webSocketDebuggerUrl !== this._currentWsUrl) {
                this._isReconnecting = true;
                try {
                  await this._connectCdp(page.webSocketDebuggerUrl);
                  if (this._capturing) {
                    await this._injectCaptureScript();
                  }
                } finally {
                  this._isReconnecting = false;
                }
                return;
              }
            }
          }

          // Prune closed tabs from the known set
          const currentIds = new Set(pages.map(p => p.id));
          for (const id of this._knownTargetIds) {
            if (!currentIds.has(id)) { this._knownTargetIds.delete(id); }
          }
        } catch {
          // ignore polling errors
        }
      })();
    }, 1000);
  }

  private _stopTargetWatcher(): void {
    if (this._targetWatcher) {
      clearInterval(this._targetWatcher);
      this._targetWatcher = null;
    }
    this._isReconnecting = false;
    this._knownTargetIds.clear();
  }

  private _handleMessage(msg: {
    id?: number;
    method?: string;
    params?: { name?: string; payload?: string; context?: { id?: number; auxData?: { frameId?: string; isDefault?: boolean } }; executionContextId?: number };
    result?: unknown;
  }): void {
    // Resolve pending command callbacks
    if (msg.id && this._pendingCallbacks.has(msg.id)) {
      this._pendingCallbacks.get(msg.id)!(msg.result);
      this._pendingCallbacks.delete(msg.id);
      return;
    }

    // Handle the binding call from injected JS
    if (
      msg.method === 'Runtime.bindingCalled' &&
      msg.params?.name === '__locatorLensCallback' &&
      this._capturing &&
      this._onElement
    ) {
      try {
        const element: CapturedElement = JSON.parse(msg.params.payload ?? '{}');
        this._onElement(element);
      } catch {
        // malformed payload — ignore
      }
    }

    // Re-inject script when navigating to a new page
    if (msg.method === 'Page.frameNavigated' && this._capturing) {
      setTimeout(() => this._injectCaptureScript(), 500);
    }

    // Track execution contexts so we can inject into same-origin iframes
    if (msg.method === 'Runtime.executionContextCreated' && msg.params?.context?.id) {
      this._executionContexts.set(msg.params.context.id, {
        frameId: msg.params.context.auxData?.frameId ?? '',
        isDefault: msg.params.context.auxData?.isDefault ?? false,
      });
      // Inject specifically into this one new context (iframe or redirected frame)
      const newCtxId = msg.params.context.id;
      if (this._capturing && (msg.params.context.auxData?.isDefault ?? false) && this._captureScript) {
        const scriptSnapshot = this._captureScript;
        setTimeout(() => {
          this._send('Runtime.evaluate', {
            expression: scriptSnapshot,
            contextId: newCtxId,
            awaitPromise: false,
          }).catch(() => {});
        }, 100);
      }
    }
    if (msg.method === 'Runtime.executionContextDestroyed' && msg.params?.executionContextId) {
      this._executionContexts.delete(msg.params.executionContextId);
    }
    if (msg.method === 'Runtime.executionContextsCleared') {
      this._executionContexts.clear();
    }
  }

  private async _injectCaptureScript(): Promise<void> {
    // The script injected into the page — adds click interceptor + visual highlight
    // Key UX: Alt+Click captures a locator, normal clicks pass through to the page.
    // A floating toolbar lets the user pause/resume/stop capture from the browser.
    const script = /* js */ `
(function() {
  if (window.__locatorLensActive) return;
  window.__locatorLensActive = true;
  window.__locatorLensCapturing = true;  // true = recording, false = paused
  const isInFrame = (window.self !== window.top);
  if (typeof window.__locatorLensPickMode === 'undefined') window.__locatorLensPickMode = false;

  // Safe DOM append — handles the case where body/head isn't ready yet (e.g. iframe)
  function safeAppend(el, where) {
    var dest = where === 'head' ? document.head : document.body;
    if (dest) { dest.appendChild(el); return; }
    document.addEventListener('DOMContentLoaded', function() {
      if (el.id && document.getElementById(el.id)) return;
      var d = where === 'head' ? document.head : document.body;
      if (d) d.appendChild(el);
    });
  }

  // ── Highlight overlay ────────────────────────────────────────────
  let overlay = document.createElement('div');
  overlay.id = '__locatorLensOverlay';
  overlay.style.cssText = \`
    position: fixed; pointer-events: none; z-index: 999999;
    border: 2px solid #4FC3F7; background: rgba(79,195,247,.12);
    border-radius: 3px; transition: all .08s; display: none;
  \`;
  safeAppend(overlay, 'body');

  function showOverlay(el) {
    const r = el.getBoundingClientRect();
    Object.assign(overlay.style, {
      display: 'block',
      top: r.top + 'px',
      left: r.left + 'px',
      width: r.width + 'px',
      height: r.height + 'px',
    });
  }

  function hideOverlay() {
    overlay.style.display = 'none';
  }

  document.addEventListener('mouseover', e => {
    // Only highlight when actively recording (not paused)
    if (window.__locatorLensActive && window.__locatorLensCapturing) {
      // Ignore events on our own toolbar
      if (e.target.closest && e.target.closest('#__locatorLensToolbar')) return;
      showOverlay(e.target);
    }
  }, true);

  document.addEventListener('mouseout', e => {
    if (e.target.closest && e.target.closest('#__locatorLensToolbar')) return;
    hideOverlay();
  }, true);

  let captureCount = 0;
  let countBadge = { textContent: '' }; // no-op placeholder; real element assigned below for top-level frame

  if (!isInFrame) {
  // ── Floating toolbar ─────────────────────────────────────────────
  const toolbar = document.createElement('div');
  toolbar.id = '__locatorLensToolbar';
  toolbar.style.cssText = \`
    position: fixed; top: 8px; right: 8px; z-index: 9999999;
    display: flex; align-items: center; gap: 6px;
    background: #1e1e1e; color: #fff; border-radius: 8px;
    padding: 6px 12px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    font-size: 12px; box-shadow: 0 4px 20px rgba(0,0,0,.45);
    border: 1px solid rgba(255,255,255,.12);
    user-select: none; cursor: default;
  \`;

  // Status indicator dot
  const dot = document.createElement('span');
  dot.id = '__locatorLensDot';
  dot.style.cssText = \`
    width: 8px; height: 8px; border-radius: 50%;
    background: #f44; flex-shrink: 0;
    animation: __llPulse 1s infinite;
  \`;
  toolbar.appendChild(dot);

  // Status label
  const statusLabel = document.createElement('span');
  statusLabel.id = '__locatorLensStatus';
  statusLabel.textContent = 'Recording';
  statusLabel.style.cssText = 'margin-right: 4px; font-weight: 500; min-width: 56px;';
  toolbar.appendChild(statusLabel);

  // Capture count badge
  countBadge = document.createElement('span');
  countBadge.id = '__locatorLensCount';
  countBadge.textContent = '0';
  countBadge.style.cssText = \`
    background: #4FC3F7; color: #000; border-radius: 10px;
    padding: 1px 7px; font-size: 11px; font-weight: 600;
    min-width: 20px; text-align: center;
  \`;
  toolbar.appendChild(countBadge);

  // Separator
  const sep = document.createElement('span');
  sep.style.cssText = 'width: 1px; height: 16px; background: rgba(255,255,255,.2); margin: 0 2px;';
  toolbar.appendChild(sep);

  // Button factory
  function makeBtn(label, title, color) {
    const btn = document.createElement('button');
    btn.textContent = label;
    btn.title = title;
    btn.style.cssText = \`
      background: \${color}; color: #fff; border: none; border-radius: 4px;
      padding: 4px 10px; font-size: 11px; font-weight: 500; cursor: pointer;
      font-family: inherit; transition: opacity .15s;
    \`;
    btn.addEventListener('mouseenter', () => btn.style.opacity = '0.85');
    btn.addEventListener('mouseleave', () => btn.style.opacity = '1');
    return btn;
  }

  const btnPause  = makeBtn('⏸ Pause',  'Pause capture — normal browsing only', '#ff9800');
  const btnResume = makeBtn('▶ Resume', 'Resume capture — Alt+Click to capture', '#4caf50');
  const btnStop   = makeBtn('⏹ Stop',   'Stop capture and disconnect',           '#f44336');

  btnResume.style.display = 'none';
  toolbar.appendChild(btnPause);
  toolbar.appendChild(btnResume);
  toolbar.appendChild(btnStop);

  const btnPick = makeBtn('📌 Pick', 'Click to capture (no Alt key needed)', '#2196F3');
  toolbar.appendChild(btnPick);

  const btnDrag = makeBtn('🎯 Drag', 'Capture drag source + drop target locators', '#9c27b0');
  toolbar.appendChild(btnDrag);

  // Hint text
  const hint = document.createElement('span');
  hint.id = '__locatorLensHint';
  hint.style.cssText = 'font-size: 10px; color: rgba(255,255,255,.55); margin-left: 2px;';
  hint.textContent = 'Alt+Click to capture';
  toolbar.appendChild(hint);

  safeAppend(toolbar, 'body');

  // Pulse animation (injected as a <style> tag)
  const styleTag = document.createElement('style');
  styleTag.textContent = \`
    @keyframes __llPulse { 0%,100%{opacity:1} 50%{opacity:.3} }
  \`;
  safeAppend(styleTag, 'head');

  // ── Toolbar button handlers ──────────────────────────────────────
  btnPause.addEventListener('click', e => {
    e.stopPropagation();
    window.__locatorLensCapturing = false;
    hideOverlay();
    dot.style.background = '#ff9800';
    dot.style.animation = 'none';
    statusLabel.textContent = 'Paused';
    hint.textContent = 'Click Resume to continue';
    btnPause.style.display = 'none';
    btnResume.style.display = '';
  });

  btnResume.addEventListener('click', e => {
    e.stopPropagation();
    window.__locatorLensCapturing = true;
    dot.style.background = '#f44';
    dot.style.animation = '__llPulse 1s infinite';
    statusLabel.textContent = 'Recording';
    hint.textContent = 'Alt+Click to capture';
    btnResume.style.display = 'none';
    btnPause.style.display = '';
  });

  btnStop.addEventListener('click', e => {
    e.stopPropagation();
    window.__locatorLensActive = false;
    window.__locatorLensCapturing = false;
    window.__locatorLensPickMode = false;
    hideOverlay();
    toolbar.remove();
    overlay.remove();
    styleTag.remove();
  });

  btnPick.addEventListener('click', e => {
    e.stopPropagation();
    window.__locatorLensPickMode = !window.__locatorLensPickMode;
    btnPick.style.background = window.__locatorLensPickMode ? '#1565C0' : '#2196F3';
    btnPick.textContent = window.__locatorLensPickMode ? '📌 Picking…' : '📌 Pick';
    hint.textContent = window.__locatorLensPickMode ? 'Click any element' : 'Alt+Click to capture';
    document.querySelectorAll('iframe').forEach(function(f) {
      try { f.contentWindow.postMessage({__ll:'pick', v: window.__locatorLensPickMode}, '*'); } catch(ex) {}
    });
  });

  // ── Drag & Drop capture ─────────────────────────────────────────────────────
  // Alt+Click can't capture drag interactions — this dedicated mode listens for
  // the native HTML5 drag events instead: dragstart (source) → drop (target).
  window.__locatorLensDragMode = false;
  var __llDragSource = null;
  var __llDragoverHandler = null;

  function __llOnDragStart(e) {
    if (!window.__locatorLensActive || !window.__locatorLensDragMode) return;
    if (e.target.closest && e.target.closest('#__locatorLensToolbar')) return;
    __llDragSource = (e.target && e.target.nodeType === Node.ELEMENT_NODE)
      ? e.target
      : (e.target && e.target.parentElement ? e.target.parentElement : null);
    if (!__llDragSource) return;
    // Highlight source in purple so the user knows it was registered
    showOverlay(__llDragSource);
    overlay.style.borderColor = '#9c27b0';
    overlay.style.background  = 'rgba(156,39,176,0.15)';
    hint.textContent = 'Source locked — now drop it on the target';
  }

  function __llOnDrop(e) {
    if (!window.__locatorLensActive || !window.__locatorLensDragMode) return;
    if (!__llDragSource) return;

    // e.target is the element the user dropped onto
    var targetEl = e.target && e.target.nodeType === Node.ELEMENT_NODE
      ? e.target
      : (e.target && e.target.parentElement ? e.target.parentElement : null);
    if (!targetEl) { __llStopDragCapture(); return; }

    var srcPayload = JSON.stringify({
      playwright: buildPlaywright(__llDragSource),
      css:        buildCss(__llDragSource),
      xpath:      buildXPath(__llDragSource),
      pageUrl:    window.location.href,
      dragRole:   'source',
    });

    var tgtPayload = JSON.stringify({
      playwright: buildPlaywright(targetEl),
      css:        buildCss(targetEl),
      xpath:      buildXPath(targetEl),
      pageUrl:    window.location.href,
      dragRole:   'target',
    });

    try { window.__locatorLensCallback(srcPayload); } catch(ex) {}
    captureCount++;
    countBadge.textContent = String(captureCount);

    // Small delay so the two cards don't arrive in the same render tick
    setTimeout(function() {
      try { window.__locatorLensCallback(tgtPayload); } catch(ex) {}
      captureCount++;
      countBadge.textContent = String(captureCount);
    }, 60);

    __llStopDragCapture();

    // Flash overlay green to confirm
    overlay.style.borderColor = '#66BB6A';
    overlay.style.background  = 'rgba(100,220,100,.25)';
    setTimeout(function() { hideOverlay(); }, 500);
  }

  function __llOnDragEnd(e) {
    // Fired when drag ends without landing on a valid drop target
    // (e.g. user released outside any drop zone, or Escape was pressed)
    if (window.__locatorLensDragMode && !__llDragSource) {
      // Never found a source — just reset
      __llStopDragCapture();
    } else if (window.__locatorLensDragMode) {
      // Had a source but no drop fired — reset without capturing
      __llDragSource = null;
      overlay.style.borderColor = '#4FC3F7';
      overlay.style.background  = 'rgba(79,195,247,.12)';
      hideOverlay();
      hint.textContent = 'Drag mode: drag any element to its target';
      btnDrag.textContent = '🎯 Drag';
      btnDrag.style.background = '#9c27b0';
      window.__locatorLensDragMode = false;
      document.removeEventListener('dragstart', __llOnDragStart, true);
      document.removeEventListener('drop',      __llOnDrop,      true);
      document.removeEventListener('dragend',   __llOnDragEnd,   true);
      if (__llDragoverHandler) {
        document.removeEventListener('dragover', __llDragoverHandler, true);
        __llDragoverHandler = null;
      }
    }
  }

  function __llStopDragCapture() {
    window.__locatorLensDragMode = false;
    __llDragSource = null;
    btnDrag.style.background = '#9c27b0';
    btnDrag.textContent = '🎯 Drag';
    hint.textContent = 'Alt+Click to capture';
    document.removeEventListener('dragstart', __llOnDragStart, true);
    document.removeEventListener('drop',      __llOnDrop,      true);
    document.removeEventListener('dragend',   __llOnDragEnd,   true);
    if (__llDragoverHandler) {
      document.removeEventListener('dragover', __llDragoverHandler, true);
      __llDragoverHandler = null;
    }
  }

  btnDrag.addEventListener('click', function(e) {
    e.stopPropagation();
    if (window.__locatorLensDragMode) {
      __llStopDragCapture();
      return;
    }
    // Enter drag mode
    window.__locatorLensDragMode = true;
    __llDragSource = null;
    btnDrag.style.background = '#6a1b9a';
    btnDrag.textContent = '🎯 Dragging…';
    hint.textContent = 'Drag mode: drag any element to its target';

    document.addEventListener('dragstart', __llOnDragStart, true);
    document.addEventListener('drop',      __llOnDrop,      true);
    document.addEventListener('dragend',   __llOnDragEnd,   true);

    // Add a capture-phase dragover that calls preventDefault so the browser
    // allows the drop event to fire even on elements without their own dragover handler.
    __llDragoverHandler = function(ev) { if (window.__locatorLensDragMode) ev.preventDefault(); };
    document.addEventListener('dragover', __llDragoverHandler, true);
  });

  } // end if (!isInFrame)

  // ── Locator builders ─────────────────────────────────────────────
  function cssValue(value) {
    return String(value).replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"');
  }

  function xpathLiteral(value) {
    const v = String(value || '').trim();
    // No double-quotes in value → wrap in double-quotes (standard XPath string literal)
    if (v.indexOf('"') === -1) return '"' + v + '"';
    // No single-quotes in value → wrap in single-quotes
    if (v.indexOf("'") === -1) return "'" + v + "'";
    // Both quote types present → build XPath concat()
    // Split on single-quotes; each part is wrapped in double-quotes;
    // the single-quote characters themselves are represented as "'"
    const sq = "'";
    const parts = v.split(sq);
    const tokens = [];
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) tokens.push('"' + sq + '"');
      if (parts[i]) tokens.push('"' + parts[i] + '"');
    }
    return tokens.length === 1 ? tokens[0] : 'concat(' + tokens.join(',') + ')';
  }

  function normalizeText(value) {
    return String(value ?? '').replace(/\s+/g, ' ').trim();
  }

  function ownReadableText(el) {
    const source = el.innerText || el.textContent || '';
    return normalizeText(source).slice(0, 120);
  }

  function isUniqueCss(selector) {
    try {
      return document.querySelectorAll(selector).length === 1;
    } catch {
      return false;
    }
  }

  function buildCss(el) {
    const tag = el.tagName.toLowerCase();

    if (el.dataset?.testid) {
      const sel = \`[data-testid="\${cssValue(el.dataset.testid)}"]\`;
      if (isUniqueCss(sel)) return sel;
    }

    // Semantic attributes first — more stable than IDs for test automation
    const attrPriority = ['name', 'aria-label', 'placeholder', 'title', 'role', 'type', 'value', 'href', 'alt'];
    for (const attr of attrPriority) {
      const value = el.getAttribute(attr);
      if (!value || value.length > 120) continue;
      const sel = \`\${tag}[\${attr}="\${cssValue(value)}"]\`;
      if (isUniqueCss(sel)) return sel;
    }

    // Use ID only if it looks hand-authored — skip framework-generated patterns:
    // ember-NNNN, field-NNNN, ng-*, react-*, UUID-style, pure hex, double-underscore
    const dynIdPat = /^\\d|^[a-f0-9-]{20,}$|ember-\\d|[-_]\\d{4,}$|^ng-|^react-|^__|^[a-f0-9]{8,}$/i;
    if (el.id && !dynIdPat.test(el.id)) {
      const sel = '#' + CSS.escape(el.id);
      if (isUniqueCss(sel)) return sel;
    }

    if (el.classList && el.classList.length > 0) {
      const stableClasses = [...el.classList]
        .filter(c => c.length > 1 && c.length < 50 && !/^\d/.test(c) && !/active|hover|focus|selected|disabled|ng-|js-|ember|Mui/.test(c))
        .slice(0, 3);

      for (let i = 1; i <= stableClasses.length; i++) {
        const cls = stableClasses.slice(0, i).map(c => '.' + CSS.escape(c)).join('');
        const sel = \`\${tag}\${cls}\`;
        if (isUniqueCss(sel)) return sel;
      }
    }

    // ancestor anchor + direct child fallback
    let parent = el.parentElement;
    while (parent && parent !== document.documentElement) {
      const parentCss = parent.id ? '#' + CSS.escape(parent.id) : null;
      if (parentCss && isUniqueCss(parentCss)) {
        const sel = \`\${parentCss} > \${tag}\`;
        if (isUniqueCss(sel)) return sel;
      }
      parent = parent.parentElement;
    }

    // Last resort without absolute chain
    const siblings = Array.from(el.parentElement?.children ?? []).filter(n => n.tagName === el.tagName);
    const index = siblings.indexOf(el) + 1;
    return index > 0 ? \`\${tag}:nth-of-type(\${index})\` : tag;
  }

  function buildXPath(el) {
    const tag = el.tagName.toLowerCase();

    // Helper: check if an XPath returns exactly this element (unique on the page)
    function isUnique(xpath) {
      try {
        const result = document.evaluate(xpath, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
        return result.snapshotLength === 1;
      } catch { return false; }
    }

    // Helper: get all meaningful attributes of an element for combo matching
    function getAttrs(node) {
      const skip = new Set(['style','class','id','onclick','onmouseover','onmouseout','onload','onerror']);
      const out = [];
      for (const a of node.attributes || []) {
        if (!skip.has(a.name) && a.value && a.value.length < 80 && !/^[a-f0-9-]{20,}$/i.test(a.value)) {
          out.push({ name: a.name, value: a.value });
        }
      }
      return out;
    }

    // Helper: try to build a unique xpath for an element using its own attributes
    function selfXPath(node) {
      const t = node.tagName.toLowerCase();

      // data-testid
      if (node.dataset?.testid) return \`//\${t}[@data-testid="\${node.dataset.testid}"]\`;

      // stable id
      if (node.id && !/^\\d/.test(node.id) && !/^[a-f0-9-]{20,}$/i.test(node.id) && !/^_/.test(node.id)) {
        return \`//*[@id="\${node.id}"]\`;
      }

      // Try any single meaningful attribute
      const attrs = getAttrs(node);
      for (const a of attrs) {
        const xp = \`//\${t}[@\${a.name}="\${a.value.replace(/"/g,"'")}"]\`;
        if (isUnique(xp)) return xp;
      }

      // Try name, aria-label, placeholder, title, type, role, href, src, alt, for, value
      const tryAttrs = ['name','aria-label','placeholder','title','type','role','href','src','alt','for','value'];
      for (const attr of tryAttrs) {
        const val = node.getAttribute(attr);
        if (val && val.length > 0 && val.length < 80) {
          const xp = \`//\${t}[@\${attr}="\${val.replace(/"/g,"'")}"]\`;
          if (isUnique(xp)) return xp;
        }
      }

      // Try text content for interactive/text elements
      const textTags = ['button','a','label','h1','h2','h3','h4','h5','h6','span','p','li','td','th','option','summary'];
      const text = ownReadableText(node);
      if (text && text.length <= 60 && textTags.includes(t)) {
        const safe = xpathLiteral(text);
        const xpExact = \`//\${t}[normalize-space(.)=\${safe}]\`;
        if (isUnique(xpExact)) return xpExact;
        if (text.length > 5) {
          const short = xpathLiteral(text.slice(0, 30));
          const xpContains = \`//\${t}[contains(normalize-space(.),\${short})]\`;
          if (isUnique(xpContains)) return xpContains;
        }
      }

      // Try class-based
      if (node.className && typeof node.className === 'string') {
        const cls = [...node.classList]
          .filter(c => c.length > 1 && c.length < 40 && !/active|hover|focus|selected|disabled|ng-|js-|^\\d/.test(c))
          .slice(0, 2);
        if (cls.length > 0) {
          const cond = cls.map(c => \`contains(@class,"\${c}")\`).join(' and ');
          const xp = \`//\${t}[\${cond}]\`;
          if (isUnique(xp)) return xp;
        }
      }

      // Try combining two attributes
      if (attrs.length >= 2) {
        for (let i = 0; i < Math.min(attrs.length, 4); i++) {
          for (let j = i + 1; j < Math.min(attrs.length, 4); j++) {
            const xp = \`//\${t}[@\${attrs[i].name}="\${attrs[i].value.replace(/"/g,"'")}" and @\${attrs[j].name}="\${attrs[j].value.replace(/"/g,"'")}"]\`;
            if (isUnique(xp)) return xp;
          }
        }
      }

      return null; // couldn't build a unique self-xpath
    }

    // ── Main strategy chain ────────────────────────────────────────────

    // 1. Try a direct unique xpath for the element itself
    const direct = selfXPath(el);
    if (direct && isUnique(direct)) return direct;

    // 2. Walk up ancestors to find the nearest "landmark" (ancestor with id/testid/role/unique attrs)
    //    then build: ancestor-xpath//descendant-tag or ancestor-xpath//descendant-tag[qualifiers]
    let ancestor = el.parentElement;
    let depth = 1;
    const maxAncestorWalk = 8;

    while (ancestor && ancestor !== document.documentElement && depth <= maxAncestorWalk) {
      let anchorXPath = null;

      // Check data-testid on ancestor
      if (ancestor.dataset?.testid) {
        anchorXPath = \`//*[@data-testid="\${ancestor.dataset.testid}"]\`;
      }
      // Check stable id on ancestor
      else if (ancestor.id && !/^\\d/.test(ancestor.id) && !/^[a-f0-9-]{20,}$/i.test(ancestor.id) && !/^_/.test(ancestor.id)) {
        anchorXPath = \`//*[@id="\${ancestor.id}"]\`;
      }
      // Check role on ancestor
      else if (ancestor.getAttribute('role') && ['main','navigation','banner','search','form','dialog','region','contentinfo','complementary','menu','tabpanel','toolbar','list','listbox','grid','table','article','section'].includes(ancestor.getAttribute('role'))) {
        const r = ancestor.getAttribute('role');
        const aTag = ancestor.tagName.toLowerCase();
        anchorXPath = \`//\${aTag}[@role="\${r}"]\`;
        if (!isUnique(anchorXPath)) anchorXPath = null;
      }
      // Check landmark-like tags
      else if (['nav','main','header','footer','aside','form','section','article','dialog','table','thead','tbody','ul','ol'].includes(ancestor.tagName.toLowerCase())) {
        // Try to find a unique xpath for this ancestor
        const ancSelf = selfXPath(ancestor);
        if (ancSelf && isUnique(ancSelf)) {
          anchorXPath = ancSelf;
        }
      }
      // Check name attribute on ancestor
      else if (ancestor.getAttribute('name')) {
        const aTag = ancestor.tagName.toLowerCase();
        const nm = ancestor.getAttribute('name');
        const xp = \`//\${aTag}[@name="\${nm}"]\`;
        if (isUnique(xp)) anchorXPath = xp;
      }

      if (anchorXPath) {
        // Try: anchor//tag  (descendant)
        const xpDesc = \`\${anchorXPath}//\${tag}\`;
        if (isUnique(xpDesc)) return xpDesc;

        // Try: anchor//tag with an attribute qualifier from the element
        const attrs = getAttrs(el);
        for (const a of attrs) {
          const xp = \`\${anchorXPath}//\${tag}[@\${a.name}="\${a.value.replace(/"/g,"'")}"]\`;
          if (isUnique(xp)) return xp;
        }

        // Try: anchor//tag with text
        const text = ownReadableText(el);
        if (text && text.length <= 50) {
          const safe = xpathLiteral(text);
          const xpTxt = \`\${anchorXPath}//\${tag}[normalize-space(.)=\${safe}]\`;
          if (isUnique(xpTxt)) return xpTxt;
          const xpCont = \`\${anchorXPath}//\${tag}[contains(normalize-space(.),\${xpathLiteral(text.slice(0, 25))})]\`;
          if (isUnique(xpCont)) return xpCont;
        }

        // Try: anchor//tag with class
        if (el.className && typeof el.className === 'string') {
          const cls = [...el.classList]
            .filter(c => c.length > 1 && !/active|hover|focus|selected|disabled|ng-|js-|^\\d/.test(c))
            .slice(0, 2);
          if (cls.length > 0) {
            const cond = cls.map(c => \`contains(@class,"\${c}")\`).join(' and ');
            const xp = \`\${anchorXPath}//\${tag}[\${cond}]\`;
            if (isUnique(xp)) return xp;
          }
        }

        // Try: anchor//tag[position] — short indexed path from the anchor
        // Count same-name siblings under this ancestor
        const sameTag = ancestor.querySelectorAll(tag);
        if (sameTag.length > 0) {
          let idx = 0;
          for (let i = 0; i < sameTag.length; i++) {
            if (sameTag[i] === el) { idx = i + 1; break; }
          }
          if (idx > 0) {
            const xpIdx = \`(\${anchorXPath}//\${tag})[\${idx}]\`;
            if (isUnique(xpIdx)) return xpIdx;
          }
        }
      }

      ancestor = ancestor.parentElement;
      depth++;
    }

    // 3. Try any data-* attribute on the element
    for (const a of el.attributes || []) {
      if (a.name.startsWith('data-') && a.value && a.value.length < 60) {
        const xp = \`//\${tag}[@\${a.name}="\${a.value.replace(/"/g,"'")}"]\`;
        if (isUnique(xp)) return xp;
      }
    }

    // 4. Short relative path from nearest ancestor with any unique attribute
    ancestor = el.parentElement;
    depth = 1;
    const relSteps = [tag];
    while (ancestor && ancestor !== document.documentElement && depth <= 6) {
      const aTag = ancestor.tagName.toLowerCase();
      const ancSelf = selfXPath(ancestor);
      if (ancSelf && isUnique(ancSelf)) {
        // Build path: ancSelf/child-axis-steps
        const rel = ancSelf + '/' + relSteps.join('/');
        if (isUnique(rel)) return rel;
        // Or with descendant axis
        const relDesc = ancSelf + '//' + relSteps[relSteps.length - 1];
        if (isUnique(relDesc)) return relDesc;
      }
      // Add indexed step for this ancestor
      let idx = 1;
      let sib = ancestor.previousElementSibling;
      while (sib) { if (sib.tagName === ancestor.tagName) idx++; sib = sib.previousElementSibling; }
      relSteps.unshift(aTag + (idx > 1 ? \`[\${idx}]\` : ''));
      ancestor = ancestor.parentElement;
      depth++;
    }

    // 5. Final fallback — tag-scoped indexed XPath (avoids brittle /html/body/... chain)
    const sameTagNodes = document.getElementsByTagName(tag);
    let finalIdx = 0;
    for (let i = 0; i < sameTagNodes.length; i++) {
      if (sameTagNodes[i] === el) {
        finalIdx = i + 1;
        break;
      }
    }
    return finalIdx > 0 ? \`(//\${tag})[\${finalIdx}]\` : \`//\${tag}\`;
  }

  function buildPlaywright(el) {
    const tag  = el.tagName.toLowerCase();
    const role = el.getAttribute('role') || inferRole(tag);
    const exactText = ownReadableText(el);
    const name = el.getAttribute('aria-label') || exactText || '';
    const placeholder = el.getAttribute('placeholder');
    const testid = el.dataset?.testid;
    const labelEl = el.id ? document.querySelector(\`label[for="\${el.id}"]\`) : null;

    if (testid)        return \`getByTestId('\${testid}')\`;
    if (labelEl)       return \`getByLabel('\${labelEl.textContent?.trim()}')\`;
    if (placeholder)   return \`getByPlaceholder('\${placeholder}')\`;
    if (role && name)  return \`getByRole('\${role}', { name: '\${name.replace(/'/g,"\\\\'")}' })\`;
    if (exactText)     return \`getByText('\${exactText.replace(/'/g,"\\\\'")}', { exact: true })\`;
    return \`locator('\${buildCss(el)}')\`;
  }

  function inferRole(tag) {
    const map = { button:'button', a:'link', input:'textbox', select:'combobox',
                  textarea:'textbox', h1:'heading', h2:'heading', h3:'heading',
                  img:'img', nav:'navigation', main:'main', form:'form' };
    return map[tag] || null;
  }

  // Listen for messages from child iframes (capture relay) and parent frame (pick toggle)
  window.addEventListener('message', function(ev) {
    if (!ev.data || !ev.data.__ll) return;
    // Pick-mode toggle broadcast from parent toolbar button
    if (ev.data.__ll === 'pick') window.__locatorLensPickMode = !!ev.data.v;
    // Capture relay: an iframe captured an element and posted it up the frame chain
    if (ev.data.__ll === 'capture' && !isInFrame && window.__locatorLensActive) {
      try { window.__locatorLensCallback(ev.data.payload); } catch(e) {}
      captureCount++;
      countBadge.textContent = String(captureCount);
    }
  });

  // ── Click interceptor — Alt+Click or Pick mode captures, normal click passes through ──
  document.addEventListener('click', function handler(e) {
    if (!window.__locatorLensActive) {
      document.removeEventListener('click', handler, true);
      return;
    }

    // Ignore clicks on our own toolbar
    if (e.target.closest && e.target.closest('#__locatorLensToolbar')) return;

    // Capture when: recording is active AND (Alt is held OR pick mode is on)
    if (!window.__locatorLensCapturing) return;
    if (!e.altKey && !window.__locatorLensPickMode) return;

    // Alt+Click → capture the locator, prevent the default action
    e.preventDefault();
    e.stopPropagation();

    const el = (e.target && e.target.nodeType === Node.ELEMENT_NODE)
      ? e.target
      : (e.target && e.target.parentElement ? e.target.parentElement : null);
    if (!el) return;

    // ── Shadow DOM detection ────────────────────────────────────────
    let isShadowDom = false;
    try {
      const path = e.composedPath();
      isShadowDom = path.some(n => n instanceof ShadowRoot);
    } catch {}

    // ── Iframe detection ────────────────────────────────────────────
    // The capture script is injected into each frame directly, so detect
    // whether THIS execution context is a sub-frame using window.self.
    const isInsideIframe = (window.self !== window.top);
    let frameSelector = '';
    if (isInsideIframe) {
      try {
        // window.frameElement is the <iframe> DOM node in the parent page.
        // It is only accessible for same-origin parent pages.
        const fe = window.frameElement;
        if (fe) {
          const feName = fe.getAttribute('name');
          const feId = fe.id;
          const feSrc = fe.getAttribute('src');
          if (feName)
            frameSelector = \`frameLocator('iframe[name="\${feName}"]')\`;
          else if (feId)
            frameSelector = \`frameLocator('#\${feId}')\`;
          else if (feSrc)
            frameSelector = \`frameLocator('iframe[src="\${feSrc.split('?')[0]}"]')\`;
          else
            frameSelector = \`frameLocator('iframe')\`;
        } else {
          // Cross-origin: window.frameElement is null due to browser security.
          frameSelector = \`frameLocator('iframe[src*="\${window.location.hostname}"]')\`;
        }
      } catch {
        frameSelector = \`frameLocator('iframe')\`;
      }
    }

    // ── Canvas detection ────────────────────────────────────────────
    const isCanvas = el.tagName.toLowerCase() === 'canvas';
    let canvasPosition = null;
    if (isCanvas) {
      const rect = el.getBoundingClientRect();
      canvasPosition = {
        x: Math.round(e.clientX - rect.left),
        y: Math.round(e.clientY - rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      };
    }

    // ── Web Component detection ─────────────────────────────────────
    const isWebComponent = el.tagName.includes('-');

    const payload = JSON.stringify({
      playwright: buildPlaywright(el),
      css:        buildCss(el),
      xpath:      buildXPath(el),
      pageUrl:    window.location.href,
      isShadowDom,
      isInsideIframe,
      frameSelector: frameSelector || undefined,
      isCanvas,
      canvasPosition: canvasPosition || undefined,
      isWebComponent,
    });

    if (isInFrame) {
      // Inside an iframe: route payload to the top-level frame via postMessage.
      // postMessage works for both same-origin and cross-origin iframes.
      try {
        window.top.postMessage({__ll:'capture', payload: payload}, '*');
      } catch(topErr) {
        try { window.parent.postMessage({__ll:'capture', payload: payload}, '*'); } catch(e) {}
      }
    } else {
      try { window.__locatorLensCallback(payload); } catch(e) {}
      captureCount++;
      countBadge.textContent = String(captureCount);
    }

    // Flash the overlay green briefly (works in both main and iframe contexts)
    overlay.style.background = 'rgba(100,220,100,.25)';
    overlay.style.borderColor = '#66BB6A';
    setTimeout(() => {
      overlay.style.background = 'rgba(79,195,247,.12)';
      overlay.style.borderColor = '#4FC3F7';
    }, 400);

  }, true);
})();
    `;

    this._captureScript = script;

    await this._send('Runtime.evaluate', {
      expression: script,
      awaitPromise: false,
    });

    // Inject into all already-known iframe contexts (handles iframes loaded before capture started).
    // CDP silently rejects cross-origin or destroyed contexts — safe to ignore.
    for (const [ctxId, ctx] of this._executionContexts) {
      if (!ctx.isDefault) { continue; }
      this._send('Runtime.evaluate', {
        expression: script,
        contextId: ctxId,
        awaitPromise: false,
      }).catch(() => {});
    }
  }

  private _send(method: string, params: object): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this._ws || this._ws.readyState !== WebSocket.OPEN) {
        reject(new Error('WebSocket not connected'));
        return;
      }
      const id = this._cmdId++;
      this._pendingCallbacks.set(id, resolve);
      this._ws.send(JSON.stringify({ id, method, params }));
      // Timeout after 5s
      setTimeout(() => {
        if (this._pendingCallbacks.has(id)) {
          this._pendingCallbacks.delete(id);
          reject(new Error(`CDP command ${method} timed out`));
        }
      }, 5000);
    });
  }

  private _httpGet(url: string): Promise<string> {
    return new Promise((resolve, reject) => {
      http.get(url, res => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => resolve(data));
      }).on('error', reject);
    });
  }

  private async _freePort(): Promise<void> {
    // On Windows, try to kill any existing chrome using port 9222
    // Silently ignore errors — port may already be free
    try {
      if (process.platform === 'win32') {
        cp.execSync('for /f "tokens=5" %a in (\'netstat -aon ^| find "9222"\') do taskkill /F /PID %a', { stdio: 'ignore' });
      }
    } catch {}
  }
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}