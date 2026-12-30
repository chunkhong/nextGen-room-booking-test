import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, Copy, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { EmptyState } from '@/components/common/PageStates';
import { LOG_LEVELS } from '@/lib/status';
import { cn } from '@/lib/utils';
import type { LogEntry, LogLevel } from '@/types';
import { LogLine } from './LogLine';

interface LogViewerProps {
  logs: LogEntry[];
  live?: boolean;
  /** When several runs are shown together, show the runId on each line */
  showRunId?: boolean;
  heightClass?: string;
  /** Log source note shown in the footer */
  sourceLabel?: string;
}

export function LogViewer({
  logs,
  live = false,
  showRunId = false,
  heightClass = 'h-[560px]',
  sourceLabel = 'Dry-run validation log (not test output)',
}: LogViewerProps) {
  const [search, setSearch] = useState('');
  const [levels, setLevels] = useState<Set<LogLevel>>(new Set(LOG_LEVELS));
  const [follow, setFollow] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const query = search.trim();

  const filtered = useMemo(() => {
    const q = query.toLowerCase();
    return logs.filter((l) => levels.has(l.level) && (!q || l.message.toLowerCase().includes(q)));
  }, [logs, levels, query]);

  const errorCount = useMemo(() => logs.filter((l) => l.level === 'error').length, [logs]);

  useEffect(() => {
    if (follow && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [filtered.length, follow]);

  const toggleLevel = (lvl: LogLevel) =>
    setLevels((prev) => {
      const next = new Set(prev);
      if (next.has(lvl)) next.delete(lvl);
      else next.add(lvl);
      return next;
    });

  const copy = async () => {
    const text = filtered.map((l) => `${l.timestamp} [${l.level.toUpperCase()}] ${l.runId} ${l.message}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`Copied ${filtered.length} log lines`);
    } catch {
      toast.error('Clipboard is not available');
    }
  };

  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex flex-col gap-3 border-b bg-card p-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          {LOG_LEVELS.map((lvl) => (
            <label key={lvl} className="flex cursor-pointer items-center gap-1.5 capitalize">
              <Checkbox checked={levels.has(lvl)} onCheckedChange={() => toggleLevel(lvl)} />
              {lvl}
              {lvl === 'error' && errorCount > 0 && (
                <span className="rounded bg-red-100 px-1.5 text-xs font-semibold text-red-700">{errorCount}</span>
              )}
            </label>
          ))}
          {live && (
            <span className="flex items-center gap-1.5 text-xs font-medium text-sky-700">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-sky-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-sky-500" />
              </span>
              Live
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search logs…"
              className="h-8 pl-9 sm:w-56"
              aria-label="Search logs"
            />
          </div>
          <Button variant={follow ? 'secondary' : 'outline'} size="sm" onClick={() => setFollow((f) => !f)}>
            <ArrowDownToLine />
            {follow ? 'Following' : 'Follow'}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void copy()} disabled={filtered.length === 0}>
            <Copy />
            Copy
          </Button>
        </div>
      </div>

      <div ref={scrollRef} className={cn('overflow-auto bg-slate-950 py-2 font-mono text-xs leading-5', heightClass)}>
        {filtered.length === 0 ? (
          <EmptyState
            className="text-slate-400"
            title={logs.length === 0 ? 'No log output yet' : 'No log lines match the filters'}
            description={logs.length === 0 ? 'Logs stream here once a run starts.' : 'Adjust the level filters or search keyword.'}
          />
        ) : (
          filtered.map((l) => <LogLine key={l.id} entry={l} query={query} showRunId={showRunId} />)
        )}
      </div>
      <div className="flex justify-between border-t bg-card px-3 py-1.5 text-xs text-muted-foreground">
        <span>
          {filtered.length} / {logs.length} lines
        </span>
        <span>{sourceLabel}</span>
      </div>
    </div>
  );
}
