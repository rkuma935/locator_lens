import * as https from 'https';
import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { LocatorEntry } from '../types';

// ─── Team locator library service (Phase 4A) ─────────────────────────────────
// Shared cloud-synced library where the entire QA team saves, searches,
// and reuses locators.

const API_HOST = 'api.locatorlens.dev';
const API_BASE = '/v1/library';

// ─── Public API ──────────────────────────────────────────────────────────────

/** Upload a locator to the team cloud library */
export async function publishLocator(
  entry: LocatorEntry,
  workspaceId: string,
  apiKey: string
): Promise<void> {
  await apiPost(
    `${API_BASE}/locators`,
    { locator: entry, workspaceId },
    apiKey
  );
}

/** Fetch all locators saved by the team */
export async function fetchLibrary(
  workspaceId: string,
  apiKey: string
): Promise<LocatorEntry[]> {
  const raw = await apiGet(
    `${API_BASE}/locators?workspaceId=${encodeURIComponent(workspaceId)}`,
    apiKey
  );
  const data = JSON.parse(raw);
  return data.locators ?? [];
}

/** Search by label, URL domain, or tag */
export async function searchLibrary(
  query: string,
  workspaceId: string,
  apiKey: string
): Promise<LocatorEntry[]> {
  const raw = await apiGet(
    `${API_BASE}/locators?workspaceId=${encodeURIComponent(workspaceId)}&q=${encodeURIComponent(query)}`,
    apiKey
  );
  const data = JSON.parse(raw);
  return data.locators ?? [];
}

/** Remove a locator from the team library */
export async function deleteFromLibrary(
  id: string,
  workspaceId: string,
  apiKey: string
): Promise<void> {
  await apiDelete(
    `${API_BASE}/locators/${encodeURIComponent(id)}?workspaceId=${encodeURIComponent(workspaceId)}`,
    apiKey
  );
}

// ─── Local caching ───────────────────────────────────────────────────────────

/** Get the local cache file path */
function getCachePath(context: vscode.ExtensionContext): string {
  return path.join(context.globalStorageUri.fsPath, 'library-cache.json');
}

/** Read cached library from disk */
export function readCache(context: vscode.ExtensionContext): {
  locators: LocatorEntry[];
  timestamp: number;
} | null {
  try {
    const cachePath = getCachePath(context);
    if (!fs.existsSync(cachePath)) { return null; }
    const raw = fs.readFileSync(cachePath, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Write library to local cache */
export async function writeCache(
  context: vscode.ExtensionContext,
  locators: LocatorEntry[]
): Promise<void> {
  const cachePath = getCachePath(context);
  const dir = path.dirname(cachePath);

  // Ensure directory exists
  const dirUri = vscode.Uri.file(dir);
  try {
    await vscode.workspace.fs.stat(dirUri);
  } catch {
    await vscode.workspace.fs.createDirectory(dirUri);
  }

  const data = JSON.stringify({ locators, timestamp: Date.now() }, null, 2);
  fs.writeFileSync(cachePath, data, 'utf-8');
}

// ─── HTTP helpers ────────────────────────────────────────────────────────────

function apiGet(urlPath: string, apiKey: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: API_HOST,
        path: urlPath,
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk: Buffer) => (data += chunk.toString()));
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            resolve(data);
          } else {
            reject(new Error(`Library API returned ${res.statusCode}: ${data.slice(0, 200)}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

function apiPost(urlPath: string, body: object, apiKey: string): Promise<string> {
  const bodyStr = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: API_HOST,
        path: urlPath,
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(bodyStr),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk: Buffer) => (data += chunk.toString()));
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            resolve(data);
          } else {
            reject(new Error(`Library API returned ${res.statusCode}: ${data.slice(0, 200)}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.write(bodyStr);
    req.end();
  });
}

function apiDelete(urlPath: string, apiKey: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: API_HOST,
        path: urlPath,
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk: Buffer) => (data += chunk.toString()));
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            resolve(data);
          } else {
            reject(new Error(`Library API returned ${res.statusCode}: ${data.slice(0, 200)}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}
