#!/usr/bin/env node

/**
 * LocatorLens CI — Standalone locator validation script.
 *
 * Usage:
 *   node bin/locatorlens-ci.js \
 *     --locators ./locators.json \
 *     --url https://staging.example.com \
 *     --github-token $GITHUB_TOKEN \
 *     --pr-number $PR_NUMBER
 *
 * Environment variables:
 *   LOCATORLENS_API_KEY — (optional) for AI-powered suggestions on broken locators
 *
 * Exit codes:
 *   0 — all locators passed
 *   1 — one or more locators are broken
 *   2 — invalid arguments or runtime error
 */

const fs = require('fs');
const path = require('path');
const https = require('https');

// ─── Parse CLI arguments ──────────────────────────────────────────────────────

function parseArgs() {
  const args = process.argv.slice(2);
  const parsed = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) {
      const key = args[i].slice(2);
      const val = args[i + 1] && !args[i + 1].startsWith('--') ? args[++i] : true;
      parsed[key] = val;
    }
  }
  return parsed;
}

const args = parseArgs();

if (!args.locators || !args.url) {
  console.error('Usage: node locatorlens-ci.js --locators <path> --url <base-url> [--github-token <token>] [--pr-number <number>]');
  process.exit(2);
}

// ─── Load locators ───────────────────────────────────────────────────────────

function loadLocators(filePath) {
  const raw = fs.readFileSync(path.resolve(filePath), 'utf-8');
  const data = JSON.parse(raw);
  if (Array.isArray(data)) return data;
  if (data.locators && Array.isArray(data.locators)) return data.locators;
  throw new Error('Invalid locators.json format');
}

// ─── Validate locators ──────────────────────────────────────────────────────

async function validate(locators, baseUrl) {
  let chromium;
  try {
    chromium = require('playwright').chromium;
  } catch {
    try {
      chromium = require('@playwright/test').chromium;
    } catch {
      console.error('ERROR: Playwright not installed. Run: npm i -D @playwright/test && npx playwright install chromium');
      process.exit(2);
    }
  }

  const report = {
    totalChecked: locators.length,
    passed: [],
    broken: [],
    changed: [],
    timestamp: new Date().toISOString(),
    baseUrl,
  };

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();

  // Group by page URL
  const byUrl = new Map();
  for (const loc of locators) {
    const url = loc.pageUrl || baseUrl;
    if (!byUrl.has(url)) byUrl.set(url, []);
    byUrl.get(url).push(loc);
  }

  for (const [pageUrl, pageLocators] of byUrl) {
    const page = await context.newPage();
    try {
      const targetUrl = pageUrl.startsWith('http') ? pageUrl : `${baseUrl}${pageUrl}`;
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

      for (const loc of pageLocators) {
        try {
          const handle = page.locator(loc.css);
          const count = await handle.count();
          if (count > 0) {
            report.passed.push(loc);
          } else {
            report.broken.push({ ...loc, error: 'Locator not found on page (0 matches)' });
          }
        } catch (err) {
          report.broken.push({ ...loc, error: (err.message || String(err)).slice(0, 200) });
        }
      }
    } catch (err) {
      for (const loc of pageLocators) {
        report.broken.push({ ...loc, error: `Navigation failed: ${(err.message || String(err)).slice(0, 150)}` });
      }
    } finally {
      await page.close();
    }
  }

  await browser.close();
  return report;
}

// ─── Format as GitHub PR comment ─────────────────────────────────────────────

function formatGithubComment(report) {
  const lines = [
    '## 🎯 LocatorLens Validation Report',
    '',
    `**Base URL:** \`${report.baseUrl}\``,
    `**Timestamp:** ${report.timestamp}`,
    `**Total checked:** ${report.totalChecked}`,
    '',
  ];

  if (report.broken.length === 0) {
    lines.push('✅ **All locators passed!**');
    return lines.join('\n');
  }

  lines.push(`### ❌ Broken locators (${report.broken.length})`);
  lines.push('');
  lines.push('| Locator | Page | Error |');
  lines.push('|---------|------|-------|');
  for (const b of report.broken) {
    const label = b.label || b.css;
    let page;
    try { page = new URL(b.pageUrl).pathname; } catch { page = b.pageUrl; }
    lines.push(`| \`${label}\` | ${page} | ${b.error} |`);
  }
  lines.push('');
  lines.push(`### ✅ Passed: ${report.passed.length} / ${report.totalChecked}`);

  return lines.join('\n');
}

// ─── Post GitHub PR comment ──────────────────────────────────────────────────

function postGithubComment(token, prNumber, body) {
  // Extract owner/repo from GITHUB_REPOSITORY env var
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) {
    console.warn('GITHUB_REPOSITORY not set — skipping PR comment.');
    return Promise.resolve();
  }

  const data = JSON.stringify({ body });

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: 'api.github.com',
        path: `/repos/${repo}/issues/${prNumber}/comments`,
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data),
          'User-Agent': 'LocatorLens-CI',
          'Accept': 'application/vnd.github+json',
        },
      },
      (res) => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            console.log('✓ GitHub PR comment posted successfully.');
            resolve();
          } else {
            console.error(`GitHub API error ${res.statusCode}: ${body.slice(0, 200)}`);
            reject(new Error(`GitHub API ${res.statusCode}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
  try {
    console.log('🎯 LocatorLens CI — Validating locators…');
    console.log(`   Locators file: ${args.locators}`);
    console.log(`   Base URL: ${args.url}`);
    console.log('');

    const locators = loadLocators(args.locators);
    console.log(`   Found ${locators.length} locators to check.`);
    console.log('');

    const report = await validate(locators, args.url);

    // Print console summary
    console.log('─── Results ───');
    console.log(`   ✅ Passed: ${report.passed.length}`);
    console.log(`   ❌ Broken: ${report.broken.length}`);
    if (report.broken.length > 0) {
      console.log('');
      for (const b of report.broken) {
        console.log(`   • ${b.label || b.css} — ${b.error}`);
      }
    }
    console.log('');

    // Post GitHub PR comment if credentials provided
    if (args['github-token'] && args['pr-number']) {
      const comment = formatGithubComment(report);
      await postGithubComment(args['github-token'], args['pr-number'], comment);
    }

    // Exit with code 1 if any locators are broken
    process.exit(report.broken.length > 0 ? 1 : 0);

  } catch (err) {
    console.error('LocatorLens CI error:', err.message || err);
    process.exit(2);
  }
}

main();
