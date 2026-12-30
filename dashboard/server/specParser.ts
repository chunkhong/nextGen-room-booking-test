import ts from 'typescript';
import type { SpecTestCase, TicketCandidate } from '../src/types/index';
import { englishDescription, findTickets, leadingJsDoc } from './specText';

/**
 * Static parser of spec files: only reads the source AST, the test files are never executed.
 * Can confirm: test() / test.describe() titles given as string literals, line numbers, modifiers, the file header JSDoc.
 * Cannot confirm (marked explicitly): dynamic titles, tests declared in loops, test imported from other fixture files.
 */

export interface SpecInfo {
  testCases: SpecTestCase[];
  topLevelDescribe: string | null;
  topLevelDescribeLine: number | null;
  description: string | null;
  descriptionLine: number | null;
  ticketCandidates: TicketCandidate[];
  notes: string[];
}

const TEST_MODIFIERS = new Set(['only', 'skip', 'fixme', 'fail', 'slow']);
const DESCRIBE_MODIFIERS = new Set(['only', 'skip', 'fixme', 'serial', 'parallel']);

type Call = { kind: 'test'; modifier: SpecTestCase['modifier'] } | { kind: 'describe' } | null;

/** test identifiers imported from @playwright/test, and local tests derived with test.extend(...) */
function collectTestIdentifiers(sf: ts.SourceFile): Set<string> {
  const ids = new Set<string>();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    if (st.moduleSpecifier.text !== '@playwright/test') continue;
    const nb = st.importClause?.namedBindings;
    if (nb && ts.isNamedImports(nb)) {
      for (const el of nb.elements) if ((el.propertyName ?? el.name).text === 'test') ids.add(el.name.text);
    }
  }
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st)) continue;
    for (const d of st.declarationList.declarations) {
      const init = d.initializer;
      if (
        ts.isIdentifier(d.name) &&
        init &&
        ts.isCallExpression(init) &&
        ts.isPropertyAccessExpression(init.expression) &&
        init.expression.name.text === 'extend' &&
        ts.isIdentifier(init.expression.expression) &&
        ids.has(init.expression.expression.text)
      ) {
        ids.add(d.name.text);
      }
    }
  }
  return ids;
}

function classify(callee: ts.Expression, ids: Set<string>): Call {
  const parts: string[] = [];
  let e: ts.Expression = callee;
  while (ts.isPropertyAccessExpression(e)) {
    parts.unshift(e.name.text);
    e = e.expression;
  }
  if (!ts.isIdentifier(e) || !ids.has(e.text)) return null;
  if (parts.length === 0) return { kind: 'test', modifier: null };
  if (parts[0] === 'describe') {
    return parts.slice(1).every((m) => DESCRIBE_MODIFIERS.has(m)) ? { kind: 'describe' } : null;
  }
  if (parts.length === 1 && TEST_MODIFIERS.has(parts[0])) {
    return { kind: 'test', modifier: parts[0] as SpecTestCase['modifier'] };
  }
  return null;
}

function isFunctionArg(e: ts.Expression | undefined): e is ts.ArrowFunction | ts.FunctionExpression {
  return !!e && (ts.isArrowFunction(e) || ts.isFunctionExpression(e));
}

function titleOf(e: ts.Expression): { title: string; dynamic: boolean } {
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return { title: e.text, dynamic: false };
  return { title: e.getText().slice(0, 200), dynamic: true };
}

function isLoopNode(node: ts.Node): boolean {
  if (
    ts.isForStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isWhileStatement(node) ||
    ts.isDoStatement(node)
  )
    return true;
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ['forEach', 'map', 'flatMap'].includes(node.expression.name.text)
  );
}

export function parseSpec(fileName: string, text: string): SpecInfo {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const ids = collectTestIdentifiers(sf);
  const info: SpecInfo = {
    testCases: [],
    topLevelDescribe: null,
    topLevelDescribeLine: null,
    description: null,
    descriptionLine: null,
    ticketCandidates: [],
    notes: [],
  };
  if (ids.size === 0) {
    info.notes.push('The file does not import test from @playwright/test; test cases cannot be detected statically (a custom fixture file may be used)');
  }

  const visit = (node: ts.Node, describes: string[], inLoop: boolean, depth: number): void => {
    if (ts.isCallExpression(node)) {
      const c = classify(node.expression, ids);
      const args = node.arguments;
      const body = args[args.length - 1];
      if (c && isFunctionArg(body)) {
        const hasTitle = args.length >= 2;
        const t = hasTitle ? titleOf(args[0]) : { title: '', dynamic: false };
        const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        if (c.kind === 'describe') {
          if (depth === 0 && info.topLevelDescribe === null && hasTitle && !t.dynamic) {
            info.topLevelDescribe = t.title;
            info.topLevelDescribeLine = line;
          }
          // Tickets are only taken from top-level describe titles
          if (depth === 0 && hasTitle && !t.dynamic) findTickets(t.title, `Top-level test.describe title (line ${line})`, info.ticketCandidates);
          const next = hasTitle ? [...describes, t.dynamic ? `‹${t.title}›` : t.title] : describes;
          ts.forEachChild(body, (ch) => visit(ch, next, inLoop, depth + 1));
          return;
        }
        if (hasTitle) {
          info.testCases.push({ title: t.title, describePath: describes, line, modifier: c.modifier, dynamicTitle: t.dynamic, inLoop });
          return; // do not descend into the test body (test.step etc. are not test declarations)
        }
      }
    }
    const loop = inLoop || isLoopNode(node);
    ts.forEachChild(node, (ch) => visit(ch, describes, loop, depth));
  };
  ts.forEachChild(sf, (ch) => visit(ch, [], false, 0));

  const doc = leadingJsDoc(sf, text);
  if (doc) {
    // Display text: English part only (null if none). Ticket detection still uses the original comment.
    info.description = englishDescription(doc);
    info.descriptionLine = info.description ? doc.line : null;
    findTickets(doc.text, `File header comment (line ${doc.line})`, info.ticketCandidates);
  }
  if (info.testCases.some((t) => t.inLoop)) info.notes.push('Some tests are declared in loops; the actual number of tests cannot be confirmed statically');
  if (info.testCases.some((t) => t.dynamicTitle)) info.notes.push('Some test titles are not plain strings (they contain variables); the source snippet is shown');
  return info;
}
