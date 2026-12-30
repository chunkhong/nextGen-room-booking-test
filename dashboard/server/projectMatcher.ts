import path from 'node:path';
import type { ModuleProject } from '../src/types/index';
import type { ParsedConfig, Pattern } from './configParser';
import { PROJECT_ROOT } from './paths';

/**
 * Decide which projects a spec file belongs to, from the statically parsed playwright.config.ts.
 * The rules follow the Playwright behaviour:
 *   testDir    = project.testDir ?? config.testDir ?? directory of the config file
 *   testMatch  = project.testMatch ?? config.testMatch ?? default (*.spec / *.test files)
 *   testIgnore = project.testIgnore ?? config.testIgnore ?? []
 *   regexes are matched against the absolute path of the file.
 * Glob strings are not matched yet: they are marked "cannot be confirmed statically", no guessing.
 */

const DEFAULT_TEST_MATCH = /\.(spec|test)\.(c|m)?[jt]sx?$/;

export interface ProjectResolution {
  resolution: 'resolved' | 'unresolved';
  projects: ModuleProject[];
  notes: string[];
}

type MatchResult = { matched: boolean; by: string } | { unresolved: string };

function matchPatterns(patterns: Pattern[], absFile: string, label: string): MatchResult {
  for (const p of patterns) {
    if (p.kind === 'glob') return { unresolved: `${label} contains the glob string "${p.text}", which is not supported for static matching` };
    let re: RegExp;
    try {
      re = new RegExp(p.source, p.flags.replace('g', ''));
    } catch {
      return { unresolved: `${label} regular expression cannot be parsed: ${p.text}` };
    }
    if (re.test(absFile)) return { matched: true, by: `${label} ${p.text}` };
  }
  return { matched: false, by: '' };
}

function isInside(dir: string, file: string): boolean {
  const rel = path.relative(dir, file);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function resolveProjects(cfg: ParsedConfig, absFile: string): ProjectResolution {
  const notes: string[] = [];
  if (cfg.unresolved.length > 0) {
    return { resolution: 'unresolved', projects: [], notes: cfg.unresolved.map((u) => `playwright.config.ts: ${u}`) };
  }
  if (cfg.projects === null) {
    return {
      resolution: 'unresolved',
      projects: [],
      notes: ['playwright.config.ts has no projects array; without --project Playwright uses its default project'],
    };
  }

  const projects: ModuleProject[] = [];
  for (const p of cfg.projects) {
    const label = p.name ? `project "${p.name}"` : `projects[${p.index}]`;
    if (p.unresolved.length > 0 || !p.name) {
      return {
        resolution: 'unresolved',
        projects: [],
        notes: [`${label}: ${p.unresolved.join('; ') || 'missing name'}`],
      };
    }

    const testDirRaw = p.testDir ?? cfg.testDir;
    const testDir = testDirRaw ? path.resolve(PROJECT_ROOT, testDirRaw) : PROJECT_ROOT;
    if (!isInside(testDir, absFile)) continue;

    const ignore = p.testIgnore ?? cfg.testIgnore ?? [];
    const ig = matchPatterns(ignore, absFile, 'testIgnore');
    if ('unresolved' in ig) return { resolution: 'unresolved', projects: [], notes: [`${label}: ${ig.unresolved}`] };
    if (ig.matched) continue;

    const match = p.testMatch ?? cfg.testMatch;
    let by: string;
    if (match) {
      const m = matchPatterns(match, absFile, p.testMatch ? 'testMatch' : 'top-level testMatch');
      if ('unresolved' in m) return { resolution: 'unresolved', projects: [], notes: [`${label}: ${m.unresolved}`] };
      if (!m.matched) continue;
      by = m.by;
    } else {
      if (!DEFAULT_TEST_MATCH.test(absFile)) continue;
      by = 'default testMatch (no testMatch set)' + (ignore.length ? ', not excluded by testIgnore' : '');
    }

    if (p.hasGrep) notes.push(`${label} sets grep / grepInvert; fewer tests than declared in the file may actually run`);
    projects.push({ name: p.name, dependencies: p.dependencies, matchedBy: by });
  }

  if (projects.length === 0) notes.push('No project matches this file; Playwright would not run it');
  return { resolution: 'resolved', projects, notes };
}
