import { readFileSync } from 'node:fs';
import ts from 'typescript';

/**
 * Static parser of playwright.config.ts.
 *
 * Only reads the source and analyses the TypeScript AST; the config file is never imported / executed
 * (executing it would load .env and import utils/, which is avoided on purpose).
 * Only literals (strings / regexes / arrays) can be confirmed; anything else is marked "cannot be confirmed statically".
 */

export type Pattern =
  | { kind: 'regex'; text: string; source: string; flags: string }
  | { kind: 'glob'; text: string };

export interface ParsedProject {
  index: number;
  name: string | null;
  /** Raw literal, null = not set */
  testDir: string | null;
  /** null = not set (inherits the top level or uses the Playwright default) */
  testMatch: Pattern[] | null;
  testIgnore: Pattern[] | null;
  dependencies: string[];
  hasGrep: boolean;
  /** Reasons that cannot be confirmed statically; when not empty, the match result of this project is not reliable */
  unresolved: string[];
}

export interface ParsedConfig {
  testDir: string | null;
  testMatch: Pattern[] | null;
  testIgnore: Pattern[] | null;
  /** null = the config has no projects array */
  projects: ParsedProject[] | null;
  unresolved: string[];
}

function propName(p: ts.ObjectLiteralElementLike): string | null {
  if (!ts.isPropertyAssignment(p)) return null;
  const n = p.name;
  if (ts.isIdentifier(n) || ts.isStringLiteral(n)) return n.text;
  return null;
}

function stringLiteral(e: ts.Expression): string | null {
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
  return null;
}

function parsePattern(e: ts.Expression): Pattern | null {
  if (e.kind === ts.SyntaxKind.RegularExpressionLiteral) {
    const text = e.getText();
    const end = text.lastIndexOf('/');
    return { kind: 'regex', text, source: text.slice(1, end), flags: text.slice(end + 1) };
  }
  const s = stringLiteral(e);
  return s === null ? null : { kind: 'glob', text: s };
}

function parsePatterns(e: ts.Expression, label: string, unresolved: string[]): Pattern[] | null {
  const items = ts.isArrayLiteralExpression(e) ? [...e.elements] : [e];
  const out: Pattern[] = [];
  for (const item of items) {
    const p = parsePattern(item as ts.Expression);
    if (!p) {
      unresolved.push(`${label} is not a string or regex literal: ${item.getText().slice(0, 80)}`);
      return null;
    }
    out.push(p);
  }
  return out;
}

function findConfigObject(sf: ts.SourceFile): ts.ObjectLiteralExpression | null {
  for (const st of sf.statements) {
    if (!ts.isExportAssignment(st)) continue;
    let e: ts.Expression = st.expression;
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    if (ts.isObjectLiteralExpression(e)) return e;
    if (ts.isCallExpression(e) && e.arguments[0] && ts.isObjectLiteralExpression(e.arguments[0])) {
      return e.arguments[0];
    }
  }
  return null;
}

function parseProject(obj: ts.ObjectLiteralExpression, index: number): ParsedProject {
  const p: ParsedProject = {
    index,
    name: null,
    testDir: null,
    testMatch: null,
    testIgnore: null,
    dependencies: [],
    hasGrep: false,
    unresolved: [],
  };
  for (const prop of obj.properties) {
    if (ts.isSpreadAssignment(prop)) {
      p.unresolved.push(`project contains a spread expression: ${prop.getText().slice(0, 80)}`);
      continue;
    }
    const key = propName(prop);
    if (!key || !ts.isPropertyAssignment(prop)) continue;
    const v = prop.initializer;
    switch (key) {
      case 'name':
        p.name = stringLiteral(v);
        if (p.name === null) p.unresolved.push('name is not a string literal');
        break;
      case 'testDir':
        p.testDir = stringLiteral(v);
        if (p.testDir === null) p.unresolved.push('testDir is not a string literal');
        break;
      case 'testMatch':
        p.testMatch = parsePatterns(v, 'testMatch', p.unresolved);
        break;
      case 'testIgnore':
        p.testIgnore = parsePatterns(v, 'testIgnore', p.unresolved);
        break;
      case 'dependencies':
        if (ts.isArrayLiteralExpression(v)) {
          for (const d of v.elements) {
            const s = stringLiteral(d as ts.Expression);
            if (s === null) p.unresolved.push('dependencies contains a non-string literal');
            else p.dependencies.push(s);
          }
        } else p.unresolved.push('dependencies is not an array literal');
        break;
      case 'grep':
      case 'grepInvert':
        p.hasGrep = true;
        break;
    }
  }
  return p;
}

export function parsePlaywrightConfig(file: string): ParsedConfig {
  const text = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const cfg: ParsedConfig = { testDir: null, testMatch: null, testIgnore: null, projects: null, unresolved: [] };

  const obj = findConfigObject(sf);
  if (!obj) {
    cfg.unresolved.push('Cannot find an export default defineConfig({...}) object literal');
    return cfg;
  }

  for (const prop of obj.properties) {
    if (ts.isSpreadAssignment(prop)) {
      cfg.unresolved.push(`Top-level config contains a spread expression: ${prop.getText().slice(0, 80)}`);
      continue;
    }
    const key = propName(prop);
    if (!key || !ts.isPropertyAssignment(prop)) continue;
    const v = prop.initializer;
    if (key === 'testDir') {
      cfg.testDir = stringLiteral(v);
      if (cfg.testDir === null) cfg.unresolved.push('Top-level testDir is not a string literal');
    } else if (key === 'testMatch') {
      cfg.testMatch = parsePatterns(v, 'top-level testMatch', cfg.unresolved);
    } else if (key === 'testIgnore') {
      cfg.testIgnore = parsePatterns(v, 'top-level testIgnore', cfg.unresolved);
    } else if (key === 'projects') {
      if (!ts.isArrayLiteralExpression(v)) {
        cfg.unresolved.push('projects is not an array literal');
        continue;
      }
      cfg.projects = v.elements.map((el, i) => {
        if (ts.isObjectLiteralExpression(el)) return parseProject(el, i);
        return {
          index: i,
          name: null,
          testDir: null,
          testMatch: null,
          testIgnore: null,
          dependencies: [],
          hasGrep: false,
          unresolved: [`projects[${i}] is not an object literal`],
        };
      });
    }
  }
  return cfg;
}
