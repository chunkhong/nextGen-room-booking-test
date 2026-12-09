import { existsSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import type { RunArtifact } from '../../src/types/index';

/**
 * Test artifacts (screenshots, videos, traces, error-context files) of an executed run.
 *
 * Safety rules:
 *  - Only files Playwright reported as attachments are listed; the folder is never browsed.
 *  - A file is accepted only if its real path (symlinks resolved) is inside
 *    dashboard/data/runs/<run-id>/, has an allow-listed extension and is a regular file.
 *  - The HTTP layer serves artifacts by run ID + artifact ID only; no path is ever read from a
 *    request. The stored relative path is display-only and is re-validated on every read.
 *  - Text artifacts are redacted before they are served. Images and videos cannot be redacted;
 *    they may show whatever was on the page (see the note in the UI).
 */

export const MAX_ARTIFACT_BYTES = 200 * 1024 * 1024;
const MAX_ARTIFACTS_PER_CASE = 20;

const TYPES: Record<string, { kind: RunArtifact['kind']; contentType: string }> = {
  '.png': { kind: 'image', contentType: 'image/png' },
  '.jpg': { kind: 'image', contentType: 'image/jpeg' },
  '.jpeg': { kind: 'image', contentType: 'image/jpeg' },
  '.webm': { kind: 'video', contentType: 'video/webm' },
  '.zip': { kind: 'trace', contentType: 'application/zip' },
  '.md': { kind: 'text', contentType: 'text/plain; charset=utf-8' },
  '.txt': { kind: 'text', contentType: 'text/plain; charset=utf-8' },
  '.log': { kind: 'text', contentType: 'text/plain; charset=utf-8' },
};

export interface ReportedAttachment {
  name: string;
  contentType: string;
  path: string;
}

/** Real path of `file` if it is a regular file strictly inside `root`, otherwise null */
export function resolveInside(root: string, file: string): string | null {
  try {
    if (!existsSync(root) || !existsSync(file)) return null;
    const r = realpathSync(root);
    const f = realpathSync(file);
    const rel = path.relative(r, f);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return statSync(f).isFile() ? f : null;
  } catch {
    return null;
  }
}

export function typeOf(file: string) {
  return TYPES[path.extname(file).toLowerCase()] ?? null;
}

/** Validates the attachments of one test case and returns the accepted artifacts. */
export function collectArtifacts(runDir: string, caseIndex: number, reported: ReportedAttachment[] | undefined): RunArtifact[] {
  const out: RunArtifact[] = [];
  for (const [i, a] of (reported ?? []).slice(0, MAX_ARTIFACTS_PER_CASE).entries()) {
    if (!a || typeof a.path !== 'string' || typeof a.name !== 'string') continue;
    const real = resolveInside(runDir, path.resolve(runDir, a.path));
    const type = real ? typeOf(real) : null;
    if (!real || !type) continue;
    const size = statSync(real).size;
    if (size > MAX_ARTIFACT_BYTES) continue;
    out.push({
      id: `${caseIndex}-${i + 1}`,
      name: a.name.slice(0, 80),
      kind: type.kind,
      contentType: type.contentType,
      file: path.relative(realpathSync(runDir), real).split(path.sep).join('/'),
      size,
    });
  }
  return out;
}

/**
 * Locates a stored artifact for serving. Returns null unless the file still exists inside the
 * run folder and still has an allow-listed type.
 */
export function locateArtifact(runDir: string, artifact: RunArtifact): { file: string; contentType: string; size: number } | null {
  if (!/^[A-Za-z0-9._/ -]+$/.test(artifact.file) || artifact.file.includes('..')) return null;
  const real = resolveInside(runDir, path.join(runDir, ...artifact.file.split('/')));
  const type = real ? typeOf(real) : null;
  if (!real || !type) return null;
  const size = statSync(real).size;
  if (size > MAX_ARTIFACT_BYTES) return null;
  return { file: real, contentType: type.contentType, size };
}
