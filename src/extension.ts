import * as vscode from 'vscode';
import * as path from 'path';
import { LocatorPanel } from './panels/LocatorPanel';
import { LibraryPanel } from './panels/LibraryPanel';
import { auditWorkspace } from './utils/workspaceAuditor';

let panel: LocatorPanel;
let libraryPanel: LibraryPanel;

export function activate(context: vscode.ExtensionContext) {
  console.log('LocatorLens activated');

  // ── Register the sidebar webview provider ──────────────────────────────────
  panel = new LocatorPanel(context.extensionUri);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      LocatorPanel.viewType,
      panel,
      { webviewOptions: { retainContextWhenHidden: true } }
    )
  );

  // ── Register the team library panel ────────────────────────────────────────
  libraryPanel = new LibraryPanel(context.extensionUri, context);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      LibraryPanel.viewType,
      libraryPanel,
      { webviewOptions: { retainContextWhenHidden: true } }
    )
  );

  // Wire up the publish handler so the main panel can publish to the library
  panel.setPublishHandler((entry) => {
    libraryPanel.publishLocator(entry);
  });

  // ── Diagnostic collection for codebase audit ──────────────────────────────
  const diagnosticCollection = vscode.languages.createDiagnosticCollection('locatorlens');
  context.subscriptions.push(diagnosticCollection);

  // ── Register commands ──────────────────────────────────────────────────────

  // Open the sidebar panel (focus it)
  context.subscriptions.push(
    vscode.commands.registerCommand('locatorlens.openPanel', () => {
      vscode.commands.executeCommand('locatorlens.mainPanel.focus');
    })
  );

  // Start capture mode
  context.subscriptions.push(
    vscode.commands.registerCommand('locatorlens.startCapture', () => {
      panel.startCapture();
    })
  );

  // Clear all captured locators
  context.subscriptions.push(
    vscode.commands.registerCommand('locatorlens.clearLocators', () => {
      panel.clearLocators();
      vscode.window.showInformationMessage('LocatorLens: All locators cleared.');
    })
  );

  // Insert selected locator at cursor (called from webview action)
  context.subscriptions.push(
    vscode.commands.registerCommand('locatorlens.insertAtCursor', () => {
      vscode.window.showInformationMessage(
        'Click "Insert" on a locator card in the LocatorLens panel.'
      );
    })
  );

  // ── Phase 3B: Audit workspace ─────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand('locatorlens.auditWorkspace', async () => {
      const apiKey = vscode.workspace.getConfiguration('locatorlens').get<string>('apiKey');
      vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'LocatorLens: Auditing workspace…' },
        async () => {
          const summary = await auditWorkspace(diagnosticCollection, apiKey);
          vscode.window.showInformationMessage(
            `LocatorLens found ${summary.fragileCount} fragile and ${summary.criticalCount} critical locators across ${summary.filesScanned} files.`
          );
        }
      );
    })
  );

  // ── Phase 4B: Export locators to JSON ─────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand('locatorlens.exportLocators', async () => {
      const locators = panel.getLocators();
      if (locators.length === 0) {
        vscode.window.showWarningMessage('No locators to export. Capture some locators first.');
        return;
      }
      const workspaceFolders = vscode.workspace.workspaceFolders;
      if (!workspaceFolders) {
        vscode.window.showErrorMessage('No workspace folder open.');
        return;
      }
      const filePath = path.join(workspaceFolders[0].uri.fsPath, 'locators.json');
      const data = JSON.stringify({ locators, exportedAt: new Date().toISOString() }, null, 2);
      const encoder = new TextEncoder();
      await vscode.workspace.fs.writeFile(vscode.Uri.file(filePath), encoder.encode(data));
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
      await vscode.window.showTextDocument(doc);
      vscode.window.showInformationMessage(`Exported ${locators.length} locators to locators.json`);
    })
  );

  // ── Dev command: inject a demo locator for testing the UI ─────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand('locatorlens.addDemoLocator', () => {
      panel.addDemoLocator();
    })
  );

  // ── Status bar item ────────────────────────────────────────────────────────
  const statusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100
  );
  statusBar.text = '$(target) LocatorLens';
  statusBar.tooltip = 'Open LocatorLens panel';
  statusBar.command = 'locatorlens.openPanel';
  statusBar.show();
  context.subscriptions.push(statusBar);
}

export function deactivate() {
  panel?.dispose();
}