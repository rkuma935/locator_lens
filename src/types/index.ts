// ─── Locator formats supported ───────────────────────────────────────────────
export type LocatorFormat = 'playwright' | 'css' | 'xpath';

// ─── Stability rating for a locator ──────────────────────────────────────────
export type StabilityRating = 'stable' | 'fragile' | 'critical' | 'unknown';

// ─── A single captured locator entry ─────────────────────────────────────────
export interface LocatorEntry {
  id: string;
  label: string;           // Human-friendly name e.g. "Submit button"
  playwright: string;      // e.g. getByRole('button', { name: 'Submit' })
  css: string;             // e.g. button.submit-btn
  xpath: string;           // e.g. //button[@class='submit-btn']
  stability: StabilityRating;
  stabilityScore: number;  // 0–100, populated by AI (Pro feature)
  stabilityReason: string; // AI explanation of score
  pageUrl: string;
  capturedAt: number;      // timestamp
  tags: string[];
  // Phase 4C — advanced capture metadata
  isShadowDom?: boolean;
  isInsideIframe?: boolean;
  frameSelector?: string;
  isCanvas?: boolean;
  canvasPosition?: { x: number; y: number };
  isWebComponent?: boolean;
  dragRole?: 'source' | 'target';
}

// ─── Phase 3A — AI Analysis ──────────────────────────────────────────────────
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

// ─── Phase 3B — Workspace audit ──────────────────────────────────────────────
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

// ─── Phase 4B — CI Validation ────────────────────────────────────────────────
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

// ─── Messages sent from the Webview → Extension ───────────────────────────────
export type WebviewToExtensionMessage =
  | { type: 'copyLocator';     id: string; format: LocatorFormat }
  | { type: 'insertAtCursor';  id: string; format: LocatorFormat }
  | { type: 'deleteLocator';   id: string }
  | { type: 'renameLocator';   id: string; label: string }
  | { type: 'analyseLocator';  id: string }
  | { type: 'startCapture' }
  | { type: 'generatePom' }
  | { type: 'exportLocators' }
  | { type: 'publishLocator';  id: string }
  | { type: 'clearAll' }
  | { type: 'ready' };

// ─── Messages sent from the Extension → Webview ───────────────────────────────
export type ExtensionToWebviewMessage =
  | { type: 'locatorsUpdated';  locators: LocatorEntry[] }
  | { type: 'captureStarted' }
  | { type: 'captureStopped' }
  | { type: 'locatorAnalysed';  id: string; score: number; rating: StabilityRating; reason: string; suggestions?: LocatorSuggestion[]; fixes?: string[] }
  | { type: 'error';            message: string }
  | { type: 'info';             message: string };

