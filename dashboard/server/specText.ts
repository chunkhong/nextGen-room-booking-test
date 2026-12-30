import ts from 'typescript';
import type { TicketCandidate } from '../src/types/index';

/** Helpers of the spec parsing: file header JSDoc and Ticket number detection */

/**
 * Jira-key-like format: prefix + '-' + (optional single letter) + digits, e.g. EVN-141 / EVN-T205.
 * Must not directly follow a letter / digit / '-', so "ADM-FACILITYMGMT-610" is not cut to "FACILITYMGMT-610".
 */
const TICKET_PATTERN = /(?<![A-Za-z0-9-])([A-Z][A-Z0-9]+-[A-Z]?\d+)(?![A-Za-z0-9-])/g;
/** Common texts that match the format but are clearly not Tickets */
const NOT_TICKETS = new Set(['UTF-8', 'UTF-16', 'ISO-8601', 'SHA-1', 'SHA-256']);

export function findTickets(text: string, source: string, out: TicketCandidate[]): void {
  for (const m of text.matchAll(TICKET_PATTERN)) {
    const v = m[1];
    if (NOT_TICKETS.has(v) || out.some((c) => c.value === v)) continue;
    out.push({ value: v, source });
  }
}

/** CJK ideographs, kana, CJK punctuation and full-width forms */
const CJK = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/;
const CJK_RUN = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]+/g;
/** A ( ... ) / （ ... ） group that contains CJK, e.g. a Chinese "(18 test cases)" note */
const CJK_PAREN = /\s*[(（][^()（）]*[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef][^()（）]*[)）]/g;
/** A leading label that contains CJK and ends with a colon, e.g. a Chinese "Target: " label */
const CJK_LABEL = /^[^:：]*[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef][^:：]*[:：]\s*/;

/** English text left in one header line after removing the CJK parts; '' if nothing usable remains */
function englishPart(line: string): string {
  let s = line.replace(CJK_PAREN, '').replace(CJK_LABEL, '').replace(CJK_RUN, ' ');
  s = s.replace(/\s+/g, ' ');
  for (let i = 0; i < 3; i++) {
    s = s
      .replace(/\(\s*\)/g, '')
      .replace(/\s+-\s+(?=\()/g, ' ')
      .replace(/(\s*-\s*){2,}/g, ' - ')
      .replace(/^[\s\-:/,;>]+|[\s\-:/,;>]+$/g, '')
      .replace(/\s+/g, ' ');
  }
  // Must still read as English: at least two Latin words separated by whitespace
  const words = s.match(/[A-Za-z]{2,}/g) ?? [];
  return /\s/.test(s) && words.length >= 2 ? s : '';
}

/**
 * Description shown in the Dashboard: only the English part of the existing file header comment.
 * - No CJK in the comment: the comment is used unchanged.
 * - Otherwise: the first header line that still contains English text after removing the CJK parts.
 * - No English text: null (the UI then hides the description). Nothing is invented.
 */
export function englishDescription(doc: { text: string; lines: string[] }): string | null {
  if (!CJK.test(doc.text)) return doc.text;
  for (const l of doc.lines) {
    const e = englishPart(l);
    if (e) return e.slice(0, 300);
  }
  return null;
}

/** First paragraph of the JSDoc (/** ... *\/) before the first statement */
export function leadingJsDoc(sf: ts.SourceFile, text: string): { text: string; lines: string[]; line: number } | null {
  for (const st of sf.statements) {
    const ranges = ts.getLeadingCommentRanges(text, st.getFullStart()) ?? [];
    for (const r of ranges) {
      const raw = text.slice(r.pos, r.end);
      if (!raw.startsWith('/**')) continue;
      const lines = raw
        .replace(/^\/\*\*/, '')
        .replace(/\*\/$/, '')
        .split(/\r?\n/)
        .map((l) => l.replace(/^\s*\*\s?/, '').trim());
      const para: string[] = [];
      for (const l of lines) {
        if (l === '') {
          if (para.length) break;
          continue;
        }
        para.push(l);
      }
      if (para.length) {
        return { text: para.join(' ').slice(0, 300), lines: para, line: sf.getLineAndCharacterOfPosition(r.pos).line + 1 };
      }
    }
    // only the comments before the first expression statement (usually the test.describe / test call) are used
    if (ts.isExpressionStatement(st)) break;
  }
  return null;
}
