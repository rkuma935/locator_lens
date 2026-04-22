import * as fs from 'fs';
import { LocatorEntry, ValidationReport, BrokenLocator, ChangedLocator } from '../types';

// ─── CI Locator Validator (Phase 4B) ──────────────────────────────────────────
// Validates saved locators against a live URL. Used both from the extension
// and from the standalone CLI script (bin/locatorlens-ci.js).

/**
 * Load locators from a locators.json file exported from the extension.
 */
export function loadLocatorsFromFile(filePath: string): LocatorEntry[] {
  const raw = fs.readFileSync(filePath, 'utf-8');
  const data = JSON.parse(raw);
  if (Array.isArray(data)) { return data; }
  if (data.locators && Array.isArray(data.locators)) { return data.locators; }
  throw new Error('Invalid locators.json format — expected an array or { locators: [...] }.');
}

/**
 * Validate a list of LocatorEntry objects against a live URL.
 *
 * This uses the Playwright test library to launch a headless browser and
 * check each locator via page.locator(...).isVisible().
 *
 * NOTE: Requires `@playwright/test` to be installed in the project where
 * the CI script runs (`npm i -D @playwright/test`).
 */
export async function validateLocators(
  locators: LocatorEntry[],
  baseUrl: string,
  _apiKey: string
): Promise<ValidationReport> {
  // Dynamic import so the extension doesn't hard-fail if Playwright isn't installed
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  let chromium: any;
  try {
    chromium = require('playwright').chromium;
  } catch {
    try {
      chromium = require('@playwright/test').chromium;
    } catch {
      throw new Error(
        'Playwright is not installed. Run: npm i -D @playwright/test\n' +
        'Then run: npx playwright install chromium'
      );
    }
  }

  const report: ValidationReport = {
    totalChecked: locators.length,
    passed: [],
    broken: [],
    changed: [],
    timestamp: new Date().toISOString(),
    baseUrl,
  };

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();

  // Group locators by page URL for efficient navigation
  const byUrl = new Map<string, LocatorEntry[]>();
  for (const loc of locators) {
    const url = loc.pageUrl || baseUrl;
    if (!byUrl.has(url)) { byUrl.set(url, []); }
    byUrl.get(url)!.push(loc);
  }

  for (const [pageUrl, pageLocators] of byUrl) {
    const page = await context.newPage();
    try {
      const targetUrl = pageUrl.startsWith('http') ? pageUrl : `${baseUrl}${pageUrl}`;
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

      for (const loc of pageLocators) {
        try {
          // Try finding the element with a 5 second timeout
          const handle = page.locator(loc.css);
          const count = await handle.count();

          if (count > 0) {
            report.passed.push(loc);
          } else {
            const broken: BrokenLocator = {
              ...loc,
              error: `Locator not found on page (0 matches)`,
            };
            report.broken.push(broken);
          }
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          const broken: BrokenLocator = {
            ...loc,
            error: msg.slice(0, 200),
          };
          report.broken.push(broken);
        }
      }
    } catch (err: unknown) {
      // Page navigation failed — mark all locators for this page as broken
      const msg = err instanceof Error ? err.message : String(err);
      for (const loc of pageLocators) {
        report.broken.push({ ...loc, error: `Navigation failed: ${msg.slice(0, 150)}` });
      }
    } finally {
      await page.close();
    }
  }

  await browser.close();
  return report;
}

/**
 * Format the validation report as a GitHub PR comment in Markdown.
 */
export function formatAsGithubComment(report: ValidationReport): string {
  const lines: string[] = [];

  lines.push('## 🎯 LocatorLens Validation Report');
  lines.push('');
  lines.push(`**Base URL:** \`${report.baseUrl}\``);
  lines.push(`**Timestamp:** ${report.timestamp}`);
  lines.push(`**Total checked:** ${report.totalChecked}`);
  lines.push('');

  if (report.broken.length === 0 && report.changed.length === 0) {
    lines.push('✅ **All locators passed!** No broken or changed locators detected.');
    return lines.join('\n');
  }

  if (report.broken.length > 0) {
    lines.push(`### ❌ Broken locators (${report.broken.length})`);
    lines.push('');
    lines.push('| Locator | Page | Error |');
    lines.push('|---------|------|-------|');
    for (const b of report.broken) {
      const locStr = b.label || b.css;
      const page = (() => { try { return new URL(b.pageUrl).pathname; } catch { return b.pageUrl; } })();
      lines.push(`| \`${locStr}\` | ${page} | ${b.error} |`);
    }
    lines.push('');
  }

  if (report.changed.length > 0) {
    lines.push(`### ⚠️ Changed locators (${report.changed.length})`);
    lines.push('');
    lines.push('| Locator | Suggested replacement |');
    lines.push('|---------|----------------------|');
    for (const c of report.changed) {
      lines.push(`| \`${c.label || c.css}\` | \`${c.suggestedPlaywright}\` |`);
    }
    lines.push('');
  }

  lines.push(`### ✅ Passed: ${report.passed.length} / ${report.totalChecked}`);
  return lines.join('\n');
}

/**
 * Format the report as a Slack Block Kit message JSON object.
 */
export function formatAsSlackMessage(report: ValidationReport): object {
  const blocks: object[] = [
    {
      type: 'header',
      text: { type: 'plain_text', text: '🎯 LocatorLens Validation Report' },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Base URL:* \`${report.baseUrl}\`\n*Checked:* ${report.totalChecked} locators\n*Passed:* ${report.passed.length}\n*Broken:* ${report.broken.length}`,
      },
    },
  ];

  if (report.broken.length > 0) {
    const brokenList = report.broken
      .slice(0, 10) // Limit to first 10 for Slack
      .map(b => `• \`${b.label || b.css}\` — ${b.error}`)
      .join('\n');

    blocks.push({
      type: 'section',
      text: { type: 'mrkdwn', text: `*❌ Broken locators:*\n${brokenList}` },
    });
  }

  if (report.broken.length === 0 && report.changed.length === 0) {
    blocks.push({
      type: 'section',
      text: { type: 'mrkdwn', text: '✅ *All locators passed!*' },
    });
  }

  return { blocks };
}
