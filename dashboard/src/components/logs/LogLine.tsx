import { cn, formatLogTime } from '@/lib/utils';
import { LOG_LEVEL_STYLE } from '@/lib/status';
import type { LogEntry } from '@/types';

function highlight(text: string, q: string) {
  if (!q) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded-sm bg-yellow-300/80 px-0.5 text-slate-900">{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  );
}

interface LogLineProps {
  entry: LogEntry;
  query: string;
  showRunId: boolean;
}

/** One log line: timestamp / level / (runId) / content; error lines are highlighted */
export function LogLine({ entry: l, query, showRunId }: LogLineProps) {
  return (
    <div
      className={cn(
        'flex gap-3 whitespace-pre-wrap border-l-2 border-transparent px-4 hover:bg-white/5',
        l.level === 'error' && 'border-red-500 bg-red-500/10',
        l.level === 'warn' && 'border-amber-400/70',
      )}
    >
      <span className="shrink-0 select-none text-slate-500">{formatLogTime(l.timestamp)}</span>
      <span className={cn('w-12 shrink-0 font-semibold uppercase', LOG_LEVEL_STYLE[l.level])}>{l.level}</span>
      {showRunId && <span className="shrink-0 text-slate-500">{l.runId}</span>}
      <span className={cn('min-w-0 break-words', l.level === 'error' ? 'text-red-200' : 'text-slate-200')}>
        {highlight(l.message, query)}
      </span>
    </div>
  );
}
