import { LocatorEntry, StabilityRating } from '../types';
import * as crypto from 'crypto';

// ─── Generate a unique ID for a locator entry ─────────────────────────────────
export function generateId(): string {
  return crypto.randomUUID();
}

// ─── Heuristic stability scorer (free tier, no AI) ───────────────────────────
// Returns 0–100. Higher = more stable.
// The AI-powered version (Pro) replaces this with a real API call.
export function scoreLocatorHeuristic(css: string, playwright: string): {
  score: number;
  rating: StabilityRating;
  reason: string;
} {
  let score = 100;
  const reasons: string[] = [];

  // Penalise dynamic-looking IDs (UUIDs, numeric IDs, framework-generated patterns)
  if (
    /[#\[]id[=\s]['"]\d+['"]/.test(css) ||   // pure numeric id
    /id="\w{8}-\w{4}/.test(css) ||            // UUID format
    /#(ember|ng|react|field|input|item|row|col|cell)-\d+/.test(css) || // framework-generated
    /#[a-f0-9]{8,}/.test(css)                 // hex-only id
  ) {
    score -= 40;
    reasons.push('Uses a numeric or auto-generated ID that will break on next render');
  }

  // Penalise nth-child / nth-of-type selectors
  if (/:nth-child|:nth-of-type/.test(css)) {
    score -= 30;
    reasons.push('Uses :nth-child positioning — breaks if DOM order changes');
  }

  // Penalise deeply nested selectors (more than 3 levels)
  const levels = css.split(/>|\s+/).filter(Boolean).length;
  if (levels > 3) {
    score -= 10 * (levels - 3);
    reasons.push(`Selector is ${levels} levels deep — brittle to DOM restructuring`);
  }

  // Penalise generic tags with no class/id anchor
  if (/^(div|span|p|td|tr)\s*$/.test(css.trim())) {
    score -= 50;
    reasons.push('Bare tag selector with no class or attribute anchor');
  }

  // Reward Playwright getByRole / getByLabel / getByText (most stable)
  if (/getByRole|getByLabel|getByPlaceholder/.test(playwright)) {
    score = Math.min(100, score + 10);
    reasons.push('Uses semantic Playwright locator — excellent stability');
  }

  // Reward data-testid attributes
  if (/\[data-testid|getByTestId/.test(css + playwright)) {
    score = Math.min(100, score + 15);
    reasons.push('Uses data-testid — designed for testing, very stable');
  }

  score = Math.max(0, Math.min(100, score));

  const rating: StabilityRating =
    score >= 70 ? 'stable' :
    score >= 40 ? 'fragile' :
    'fragile';

  const reason = reasons.length > 0
    ? reasons[0]
    : 'Locator looks stable based on structure';

  return { score, rating, reason };
}

// ─── Build a display label from a CSS selector ────────────────────────────────
export function inferLabel(css: string, playwright: string): string {
  // Try to pull a meaningful name from Playwright locator first
  const pwMatch = playwright.match(/['"]([\w\s\-]+)['"]/);
  if (pwMatch) {
    return pwMatch[1].slice(0, 40);
  }

  // Fall back to last meaningful segment of CSS
  const parts = css.split(/\s+|>/).filter(Boolean);
  const last = parts[parts.length - 1] || css;
  return last.replace(/[\[\]#.]/g, ' ').trim().slice(0, 40) || 'Element';
}

// ─── Create a LocatorEntry with heuristic scoring ────────────────────────────
export function createLocatorEntry(params: {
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
}): LocatorEntry {
  const { score, rating, reason } = scoreLocatorHeuristic(params.css, params.playwright);

  let label = inferLabel(params.css, params.playwright);
  if (params.dragRole === 'source') { label = `Drag Source: ${label}`; }
  if (params.dragRole === 'target') { label = `Drop Target: ${label}`; }

  return {
    id: generateId(),
    label,
    playwright: params.playwright,
    css: params.css,
    xpath: params.xpath,
    stability: rating,
    stabilityScore: score,
    stabilityReason: reason,
    pageUrl: params.pageUrl,
    capturedAt: Date.now(),
    tags: [],
    ...(params.isShadowDom     ? { isShadowDom: true } : {}),
    ...(params.isInsideIframe  ? { isInsideIframe: true, frameSelector: params.frameSelector } : {}),
    ...(params.isCanvas        ? { isCanvas: true, canvasPosition: params.canvasPosition } : {}),
    ...(params.isWebComponent  ? { isWebComponent: true } : {}),
    ...(params.dragRole        ? { dragRole: params.dragRole } : {}),
  };
}

// ─── Format a locator for insertion into a test file ─────────────────────────
export function formatForInsertion(entry: LocatorEntry, format: string): string {
  switch (format) {
    case 'playwright': {
      const base = `page.${entry.playwright}`;
      if (entry.isCanvas && entry.canvasPosition) {
        return `${base}.click({ position: { x: ${entry.canvasPosition.x}, y: ${entry.canvasPosition.y} } })`;
      }
      return base;
    }
    case 'css':   return `'${entry.css}'`;
    case 'xpath': return `'${entry.xpath}'`;
    default: {
      const base = `page.${entry.playwright}`;
      if (entry.isCanvas && entry.canvasPosition) {
        return `${base}.click({ position: { x: ${entry.canvasPosition.x}, y: ${entry.canvasPosition.y} } })`;
      }
      return base;
    }
  }
}
