import * as https from 'https';
import { LocatorEntry, AIAnalysisResult } from '../types';

// ─── AI-powered locator analysis (Phase 3A) ──────────────────────────────────

const AI_PROMPT_TEMPLATE = `Analyse this web element locator for test automation stability.

Element details:
- Playwright locator: {playwright}
- CSS selector: {css}
- XPath: {xpath}
- Page URL: {pageUrl}
- Captured label: {label}

Score this locator from 0 to 100 where:
- 90–100: Extremely stable (uses data-testid, getByRole with stable name, getByLabel)
- 70–89: Good (uses meaningful class names, stable attributes)
- 40–69: Fragile (uses auto-generated IDs, positional selectors, unstable classes)
- 0–39: Will break (nth-child, dynamic IDs, bare tags, deeply nested)

Return ONLY a JSON object with this exact shape:
{
  "score": number,
  "rating": "stable" | "fragile" | "critical",
  "reason": "One sentence explanation",
  "suggestions": [
    { "playwright": "...", "css": "...", "score": number, "reason": "..." }
  ],
  "fixes": ["Actionable recommendation 1", "Actionable recommendation 2"]
}`;

/**
 * Analyse a single locator using the AI backend (Anthropic Claude).
 * In production this should call the LocatorLens Pro backend which proxies the AI calls.
 */
export async function analyseLocator(
  entry: LocatorEntry,
  apiKey: string
): Promise<AIAnalysisResult> {
  const prompt = AI_PROMPT_TEMPLATE
    .replace('{playwright}', entry.playwright)
    .replace('{css}', entry.css)
    .replace('{xpath}', entry.xpath)
    .replace('{pageUrl}', entry.pageUrl)
    .replace('{label}', entry.label);

  const body = JSON.stringify({
    model: 'claude-sonnet-4-20250514',
    max_tokens: 1024,
    messages: [
      { role: 'user', content: prompt },
    ],
  });

  const raw = await httpPost(
    'api.anthropic.com',
    '/v1/messages',
    {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body
  );

  const response = JSON.parse(raw);

  // Extract the text content from the Claude response
  const text: string = response.content?.[0]?.text ?? '';

  // Parse the JSON from the response (handle markdown code blocks)
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error('AI response did not contain valid JSON.');
  }

  const result: AIAnalysisResult = JSON.parse(jsonMatch[0]);

  // Validate the shape
  if (typeof result.score !== 'number' || !result.rating || !result.reason) {
    throw new Error('AI response has unexpected shape.');
  }

  return result;
}

/**
 * Analyse all locators extracted from a test file.
 * Uses AI for each locator; batches the results.
 */
export async function auditFile(
  locators: LocatorEntry[],
  apiKey: string
): Promise<AIAnalysisResult[]> {
  const results: AIAnalysisResult[] = [];
  for (const entry of locators) {
    try {
      const result = await analyseLocator(entry, apiKey);
      results.push(result);
    } catch {
      results.push({
        score: -1,
        rating: 'critical',
        reason: 'AI analysis failed for this locator.',
        suggestions: [],
        fixes: [],
      });
    }
  }
  return results;
}

// ─── HTTP helper ──────────────────────────────────────────────────────────────

function httpPost(
  hostname: string,
  path: string,
  headers: Record<string, string>,
  body: string
): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname,
        path,
        method: 'POST',
        headers: {
          ...headers,
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk: Buffer) => (data += chunk.toString()));
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            resolve(data);
          } else {
            reject(new Error(`API returned ${res.statusCode}: ${data.slice(0, 200)}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}
