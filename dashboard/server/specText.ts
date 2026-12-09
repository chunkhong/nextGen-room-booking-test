import ts from 'typescript';
import type { TicketCandidate } from '../src/types/index';

/** spec 解析的辅助函数: 文件头部 JSDoc 与 Ticket 编号识别 */

/**
 * 类似 Jira key 的格式: 前缀 + '-' + (可选单个字母) + 数字, 例如 EVN-141 / EVN-T205。
 * 前面不能紧跟字母 / 数字 / '-', 避免把 "ADM-FACILITYMGMT-610" 截成 "FACILITYMGMT-610"。
 */
const TICKET_PATTERN = /(?<![A-Za-z0-9-])([A-Z][A-Z0-9]+-[A-Z]?\d+)(?![A-Za-z0-9-])/g;
/** 符合格式但明显不是 Ticket 的常见写法 */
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
/** A ( ... ) / （ ... ） group that contains CJK, e.g. "(18 个测试用例)" */
const CJK_PAREN = /\s*[(（][^()（）]*[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef][^()（）]*[)）]/g;
/** A leading label that contains CJK and ends with a colon, e.g. "测试目标: " */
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

/** 第一个语句之前的 JSDoc (/** ... *\/) 的第一段文字 */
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
    // 只看第一个表达式语句 (通常是 test.describe / test 调用) 之前的注释
    if (ts.isExpressionStatement(st)) break;
  }
  return null;
}
