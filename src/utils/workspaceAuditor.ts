import * as vscode from 'vscode';
import { ExtractedLocator, AuditSummary } from '../types';
import { scoreLocatorHeuristic } from './locatorUtils';

// ─── Workspace Auditor (Phase 3B) ────────────────────────────────────────────
// Scans all test files in the open workspace and highlights brittle locators
// as inline editor warnings — like ESLint but specifically for Playwright locators.

/** Regex patterns to extract locator strings from test files */
const LOCATOR_PATTERNS: RegExp[] = [
  /page\.locator\(\s*['"`](.*?)['"`]\s*\)/g,          // page.locator('...')
  /page\.\$\(\s*['"`](.*?)['"`]\s*\)/g,                // page.$('...')
  /page\.waitForSelector\(\s*['"`](.*?)['"`]\s*\)/g,   // page.waitForSelector('...')
  /\.locator\(\s*['"`](.*?)['"`]\s*\)/g,               // .locator('...') chained
  /getByTestId\(\s*['"`](.*?)['"`]\s*\)/g,             // getByTestId('...')
  /getByRole\(\s*['"`](.*?)['"`]/g,                     // getByRole('...')
  /getByLabel\(\s*['"`](.*?)['"`]\s*\)/g,              // getByLabel('...')
  /getByPlaceholder\(\s*['"`](.*?)['"`]\s*\)/g,        // getByPlaceholder('...')
  /getByText\(\s*['"`](.*?)['"`]\s*\)/g,               // getByText('...')
];

/** Extract raw locator strings and their positions from a single file */
export function extractLocatorsFromFile(
  fileContent: string,
  _filePath: string
): ExtractedLocator[] {
  const results: ExtractedLocator[] = [];
  const lines = fileContent.split('\n');

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    for (const pattern of LOCATOR_PATTERNS) {
      // Reset regex state
      const regex = new RegExp(pattern.source, pattern.flags);
      let match: RegExpExecArray | null;
      while ((match = regex.exec(line)) !== null) {
        const fullMatch = match[0];
        const character = match.index;

        results.push({
          raw: fullMatch,
          line: lineIdx,
          character,
          length: fullMatch.length,
        });
      }
    }
  }

  return results;
}

/**
 * Main entry point — scan all test files and push VS Code diagnostics.
 * Uses heuristic scoring in free tier. With an API key, could upgrade to AI scoring.
 */
export async function auditWorkspace(
  diagnosticCollection: vscode.DiagnosticCollection,
  _apiKey?: string
): Promise<AuditSummary> {
  diagnosticCollection.clear();

  const summary: AuditSummary = {
    filesScanned: 0,
    totalLocators: 0,
    fragileCount: 0,
    criticalCount: 0,
  };

  // Find all test files (Playwright convention: *.spec.ts, *.test.ts, *.spec.js, *.test.js)
  const testFiles = await vscode.workspace.findFiles(
    '**/*.{spec,test}.{ts,js,tsx,jsx}',
    '**/node_modules/**',
    500
  );

  // Also look for page object files
  const pomFiles = await vscode.workspace.findFiles(
    '**/pages/**/*.{ts,js}',
    '**/node_modules/**',
    200
  );

  const allFiles = [...testFiles, ...pomFiles];

  for (const fileUri of allFiles) {
    const document = await vscode.workspace.openTextDocument(fileUri);
    const content = document.getText();
    const extracted = extractLocatorsFromFile(content, fileUri.fsPath);

    if (extracted.length === 0) { continue; }

    summary.filesScanned++;
    summary.totalLocators += extracted.length;

    const diagnostics: vscode.Diagnostic[] = [];

    for (const loc of extracted) {
      // Score the locator using the heuristic scorer
      // The raw match IS the CSS/locator string — extract inner selector if possible
      const innerMatch = loc.raw.match(/['"`](.*?)['"`]/);
      const selector = innerMatch?.[1] ?? loc.raw;
      const playwrightStr = loc.raw; // full match for playwright scoring

      const { score, reason } = scoreLocatorHeuristic(selector, playwrightStr);

      if (score < 40) {
        // Critical — red underline
        summary.criticalCount++;
        const range = new vscode.Range(
          new vscode.Position(loc.line, loc.character),
          new vscode.Position(loc.line, loc.character + loc.length)
        );
        diagnostics.push(
          new vscode.Diagnostic(
            range,
            `LocatorLens: Critical locator (score ${score}/100) — ${reason}`,
            vscode.DiagnosticSeverity.Error
          )
        );
      } else if (score < 70) {
        // Fragile — yellow underline
        summary.fragileCount++;
        const range = new vscode.Range(
          new vscode.Position(loc.line, loc.character),
          new vscode.Position(loc.line, loc.character + loc.length)
        );
        diagnostics.push(
          new vscode.Diagnostic(
            range,
            `LocatorLens: Fragile locator (score ${score}/100) — ${reason}`,
            vscode.DiagnosticSeverity.Warning
          )
        );
      }
      // Score 70–100 → no diagnostic
    }

    if (diagnostics.length > 0) {
      diagnosticCollection.set(fileUri, diagnostics);
    }
  }

  return summary;
}
