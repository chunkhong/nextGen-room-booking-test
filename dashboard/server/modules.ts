import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { ExcludedTestFile, ModulesResponse } from '../src/types/api';
import type { TestModule } from '../src/types/index';
import { parsePlaywrightConfig, type ParsedConfig } from './configParser';
import { MODULE_REGISTRY, type RegisteredModule } from './moduleRegistry';
import { CONFIG_FILE, PROJECT_ROOT, TESTS_DIR, assertProjectLayout, isInsideTestsDir, toProjectRelative } from './paths';
import { resolveProjects } from './projectMatcher';
import { parseSpec, type SpecInfo } from './specParser';

/**
 * Module loading.
 *  - candidate list = server/moduleRegistry.ts (allowlist); it does not grow with tests/;
 *  - only entries with "the file exists + is inside tests/ + has at least one test() declaration" are shown as modules;
 *  - name / Ticket ID / test cases / project are all read statically from the real files and playwright.config.ts, no code is executed;
 *  - test files in tests/ that are not registered are only listed in unregistered, they never become modules.
 */

const MAX_FILE_BYTES = 2 * 1024 * 1024;
/** Files that may contain test declarations (setup files included); other .ts files (data / helpers / pages) are checked too */
const TS_FILE_RE = /\.(c|m)?tsx?$/;

type Loaded =
  | { ok: true; module: TestModule }
  | { ok: false; hidden: ExcludedTestFile };

function readSpec(abs: string): { info: SpecInfo | null; error: string | null; size: number; mtime: Date } {
  const stat = statSync(abs);
  if (stat.size > MAX_FILE_BYTES) return { info: null, error: 'File is larger than 2 MB; not parsed', size: stat.size, mtime: stat.mtime };
  try {
    return { info: parseSpec(path.basename(abs), readFileSync(abs, 'utf8')), error: null, size: stat.size, mtime: stat.mtime };
  } catch (e) {
    return { info: null, error: `Parse failed: ${e instanceof Error ? e.message : String(e)}`, size: stat.size, mtime: stat.mtime };
  }
}

function buildModule(reg: RegisteredModule, cfg: ParsedConfig): Loaded {
  const abs = path.resolve(PROJECT_ROOT, reg.file);
  if (!existsSync(abs) || !statSync(abs).isFile()) {
    return { ok: false, hidden: { file: reg.file, reason: 'File not found', testCount: 0 } };
  }
  if (!isInsideTestsDir(abs)) {
    return { ok: false, hidden: { file: reg.file, reason: 'File is outside the tests/ directory; rejected', testCount: 0 } };
  }

  const { info, error, mtime } = readSpec(abs);
  if (!info) return { ok: false, hidden: { file: reg.file, reason: error ?? 'Could not be parsed', testCount: 0 } };
  if (info.testCases.length === 0) {
    return { ok: false, hidden: { file: reg.file, reason: 'The file contains no test() declarations', testCount: 0 } };
  }

  const fileName = path.basename(abs);
  const ticket = info.ticketCandidates[0] ?? null;
  const res = resolveProjects(cfg, abs);

  const m: TestModule = {
    id: reg.id,
    name: info.topLevelDescribe ?? fileName,
    nameSource: info.topLevelDescribe
      ? `Top-level test.describe title (line ${info.topLevelDescribeLine})`
      : 'File name (the file has no static top-level test.describe title)',
    fileName,
    file: reg.file,
    fileExists: true,
    ticketId: ticket?.value ?? null,
    ticketIdSource: ticket?.source ?? null,
    ticketCandidates: info.ticketCandidates,
    description: info.description,
    descriptionSource: info.descriptionLine ? `File header comment (line ${info.descriptionLine}), English part only` : null,
    topLevelDescribe: info.topLevelDescribe,
    projectResolution: res.resolution,
    projects: res.projects,
    projectNotes: [...res.notes, ...info.notes],
    testCases: info.testCases,
    safety: reg.safety,
    runnable: false,
    notRunnableReason: null,
    lastModified: mtime.toISOString(),
    parseError: null,
  };
  if (m.projectResolution !== 'resolved') m.notRunnableReason = 'The Playwright project for this file cannot be confirmed statically from playwright.config.ts';
  else if (m.projects.length === 0) m.notRunnableReason = 'No project in playwright.config.ts matches this file';
  m.runnable = m.notRunnableReason === null;
  return { ok: true, module: m };
}

function listTsFiles(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && !entry.name.startsWith('.')) listTsFiles(abs, out);
    } else if (entry.isFile() && TS_FILE_RE.test(entry.name)) {
      out.push(abs);
    }
  }
}

/** Files in tests/ that are not registered but contain test() / setup() declarations; only listed, not modules */
function findUnregistered(): ExcludedTestFile[] {
  const registered = new Set(MODULE_REGISTRY.map((r) => path.resolve(PROJECT_ROOT, r.file)));
  const files: string[] = [];
  listTsFiles(TESTS_DIR, files);
  const out: ExcludedTestFile[] = [];
  for (const abs of files.sort()) {
    if (registered.has(abs)) continue;
    const { info } = readSpec(abs);
    const count = info?.testCases.length ?? 0;
    if (count === 0) continue; // data / helpers / pages: no test declarations
    const isSetup = /\.setup\.(c|m)?tsx?$/.test(abs);
    out.push({
      file: toProjectRelative(abs),
      testCount: count,
      reason: isSetup
        ? 'Setup file (login preparation run by a setup project in playwright.config.ts); not a test module'
        : 'Not registered in the Dashboard allowlist; it is only added on explicit request',
    });
  }
  return out;
}

export function loadModules(): ModulesResponse {
  assertProjectLayout();
  const cfg = parsePlaywrightConfig(CONFIG_FILE);
  const warnings = cfg.unresolved.map((u) => `playwright.config.ts: ${u}`);
  const modules: TestModule[] = [];
  const hiddenRegistered: ExcludedTestFile[] = [];
  for (const reg of MODULE_REGISTRY) {
    const r = buildModule(reg, cfg);
    if (r.ok) modules.push(r.module);
    else {
      hiddenRegistered.push(r.hidden);
      warnings.push(`Registered file ${r.hidden.file} is not shown: ${r.hidden.reason}`);
    }
  }
  return {
    modules,
    hiddenRegistered,
    unregistered: findUnregistered(),
    scannedAt: new Date().toISOString(),
    testsDir: toProjectRelative(TESTS_DIR),
    configFile: toProjectRelative(CONFIG_FILE),
    configProjects: (cfg.projects ?? []).map((p) => p.name ?? `projects[${p.index}]`),
    warnings,
    source: 'real',
  };
}
