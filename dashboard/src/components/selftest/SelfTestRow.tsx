import { Link } from 'react-router-dom';
import { Play, Square } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RunStatusBadge } from '@/components/common/StatusBadge';
import { isActive, summarize } from '@/lib/runs';
import { formatDuration, formatRelative } from '@/lib/utils';
import type { SelfTestTarget } from '@/types/api';
import type { TestRun } from '@/types';

interface SelfTestRowProps {
  target: SelfTestTarget;
  /** Latest self-test record for this target, if any */
  last?: TestRun;
  canStart: boolean;
  onStart: (targetId: string) => void;
  onCancel: (runId: string) => void;
}

/** One allow-listed self-test target with its latest run and a Run / Cancel button */
export function SelfTestRow({ target: t, last, canStart, onStart, onCancel }: SelfTestRowProps) {
  const active = last ? isActive(last) : false;
  const s = last ? summarize(last) : null;
  return (
    <div className="flex flex-col gap-2 p-3 lg:flex-row lg:items-center lg:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{t.label}</span>
          <Badge variant="outline">{t.kind === 'playwright' ? 'Playwright fixture' : 'Mock process'}</Badge>
          <span className="text-xs text-muted-foreground">Expected: {t.expected}</span>
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {t.description} Timeout {Math.round(t.timeoutMs / 1000)}s.
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {last && (
          <Link to={`/runs/${last.id}`} className="flex items-center gap-2 text-xs hover:underline">
            <span className="font-mono text-muted-foreground">{last.id}</span>
            <RunStatusBadge status={last.status} />
            {!active && (
              <span className="text-muted-foreground">
                {s && last.reportComplete ? `${s.passed}P/${s.failed}F/${s.skipped}S · ` : ''}
                exit {last.exitCode ?? '—'} · {last.durationMs != null ? formatDuration(last.durationMs) : '—'} ·{' '}
                {formatRelative(last.createdAt)}
              </span>
            )}
          </Link>
        )}
        {active && last ? (
          <Button
            variant="outline"
            size="sm"
            className="text-red-600"
            onClick={() => onCancel(last.id)}
            disabled={last.cancelRequested}
          >
            <Square className="h-3 w-3" />
            {last.cancelRequested ? 'Cancelling…' : 'Cancel'}
          </Button>
        ) : (
          <Button size="sm" variant="outline" onClick={() => onStart(t.id)} disabled={!canStart}>
            <Play />
            Run
          </Button>
        )}
      </div>
    </div>
  );
}
