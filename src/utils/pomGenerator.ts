import * as vscode from 'vscode';
import * as path from 'path';
import { LocatorEntry } from '../types';

// ─── Page Object Model generator (Phase 3C) ──────────────────────────────────

/**
 * Convert a human label like "Sign in button" to a camelCase property name.
 * "Sign in button" → "signInButton"
 * "Email input" → "emailInput"
 * "nav bar logo" → "navBarLogo"
 */
export function toCamelCase(label: string): string {
  const cleaned = label
    .replace(/[^a-zA-Z0-9\s]/g, '')     // remove non-alphanumeric
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (cleaned.length === 0) { return 'element'; }

  return cleaned
    .map((word, i) =>
      i === 0
        ? word.toLowerCase()
        : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
    )
    .join('');
}

/**
 * Detect the element type from the playwright locator to decide
 * whether it's fillable (input/textarea) or clickable (button/link).
 */
function detectElementType(pw: string): 'fill' | 'click' | 'other' {
  const lower = pw.toLowerCase();
  if (
    lower.includes('getbyplaceholder') ||
    lower.includes('getbylabel') ||
    lower.includes('textbox') ||
    lower.includes('input') ||
    lower.includes('textarea') ||
    lower.includes('combobox')
  ) {
    return 'fill';
  }
  if (
    lower.includes('getbytext') ||
    lower.includes('button') ||
    lower.includes('link') ||
    lower.includes('getbyrole(\'button') ||
    lower.includes('getbyrole(\'link') ||
    lower.includes('submit')
  ) {
    return 'click';
  }
  return 'other';
}

/**
 * Generate the full POM TypeScript source code as a string.
 */
export function generatePomClass(
  locators: LocatorEntry[],
  pageName: string,
  pageUrl: string
): string {
  // Deduplicate property names
  const usedNames = new Set<string>();
  const props: Array<{ name: string; playwright: string; type: 'fill' | 'click' | 'other' }> = [];

  for (const loc of locators) {
    let name = toCamelCase(loc.label);
    // Ensure unique property name
    if (usedNames.has(name)) {
      let i = 2;
      while (usedNames.has(name + i)) { i++; }
      name = name + i;
    }
    usedNames.add(name);
    props.push({
      name,
      playwright: loc.playwright,
      type: detectElementType(loc.playwright),
    });
  }

  // ── Build the class source ──
  const lines: string[] = [];

  lines.push(`import { Page, Locator } from '@playwright/test';`);
  lines.push('');
  lines.push(`export class ${pageName} {`);
  lines.push('  readonly page: Page;');

  // Locator property declarations
  for (const p of props) {
    lines.push(`  readonly ${p.name}: Locator;`);
  }

  lines.push('');
  lines.push('  constructor(page: Page) {');
  lines.push('    this.page = page;');

  // Locator assignments
  for (const p of props) {
    lines.push(`    this.${p.name} = page.${p.playwright};`);
  }

  lines.push('  }');
  lines.push('');

  // Navigation method
  lines.push('  async navigateTo() {');
  lines.push(`    await this.page.goto('${pageUrl}');`);
  lines.push('  }');

  // Auto-generate action methods for fillable fields and clickable elements
  const fillables = props.filter(p => p.type === 'fill');
  const clickables = props.filter(p => p.type === 'click');

  if (fillables.length > 0 || clickables.length > 0) {
    lines.push('');

    // Generate a combined action method with all fill + click operations
    const methodName = inferMethodName(pageName);
    const fillParams = fillables.map(f => `${f.name}: string`).join(', ');

    lines.push(`  async ${methodName}(${fillParams}) {`);

    for (const f of fillables) {
      lines.push(`    await this.${f.name}.fill(${f.name});`);
    }
    for (const c of clickables) {
      lines.push(`    await this.${c.name}.click();`);
    }

    lines.push('  }');
  }

  lines.push('}');
  lines.push('');

  return lines.join('\n');
}

/**
 * Infer a reasonable method name from the page class name.
 * "LoginPage" → "login"
 * "SearchPage" → "search"
 * "CheckoutPage" → "checkout"
 * Default: "performAction"
 */
function inferMethodName(pageName: string): string {
  const match = pageName.match(/^(\w+?)(Page|View|Screen|Modal|Dialog)?$/i);
  if (match) {
    const base = match[1];
    return base.charAt(0).toLowerCase() + base.slice(1);
  }
  return 'performAction';
}

/**
 * Write the generated class to disk and open it in the editor.
 * File is created at: {workspaceRoot}/pages/{pageName}.ts
 */
export async function writePomFile(
  classSource: string,
  pageName: string
): Promise<void> {
  let fileUri: vscode.Uri | undefined;

  const workspaceFolders = vscode.workspace.workspaceFolders;
  if (workspaceFolders && workspaceFolders.length > 0) {
    // Workspace is open — write into pages/ sub-folder
    const pagesDir = path.join(workspaceFolders[0].uri.fsPath, 'pages');
    const dirUri = vscode.Uri.file(pagesDir);
    try {
      await vscode.workspace.fs.stat(dirUri);
    } catch {
      await vscode.workspace.fs.createDirectory(dirUri);
    }
    fileUri = vscode.Uri.file(path.join(pagesDir, `${pageName}.ts`));
  } else {
    // No workspace — ask user where to save
    fileUri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(`${pageName}.ts`),
      filters: { 'TypeScript': ['ts'] },
      saveLabel: 'Save Page Object',
    });
  }

  if (!fileUri) { return; }  // user cancelled

  const encoder = new TextEncoder();
  await vscode.workspace.fs.writeFile(fileUri, encoder.encode(classSource));

  const doc = await vscode.workspace.openTextDocument(fileUri);
  await vscode.window.showTextDocument(doc);
}
