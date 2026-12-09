import { Link, useNavigate } from 'react-router-dom';
import { ChevronRight, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { RunStatusBadge } from '@/components/common/StatusBadge';
import { SourceBadge } from '@/components/common/SourceBadge';
import { useNow } from '@/hooks/useNow';
import { durationOf, isActive, summarize } from '@/lib/runs';
import { formatDateTime, formatDuration } from '@/lib/utils';
import type { TestRun } from '@/types';

interface RunsTableProps {
  runs: TestRun[];
  /** Compact mode: recent runs on the Overview page */
  compact?: boolean;
  /** When set, queued / running executed runs show a Cancel button */
  onCancel?: (runId: string) => void;
}

/** Run history table. Dry-run records never show invented passed / failed numbers. */
export function RunsTable({ runs, compact = false, onCancel }: RunsTableProps) {
  const navigate = useNavigate();
  const now = useNow(1000, runs.some(isActive));

  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Run ID</TableHead>
          <TableHead>Module</TableHead>
          {!compact && <TableHead>Environment</TableHead>}
          <TableHead>Created</TableHead>
          {!compact && <TableHead>Start / End</TableHead>}
          {!compact && <TableHead>Duration</TableHead>}
          {!compact && <TableHead>Exit</TableHead>}
          <TableHead>Results</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="text-right">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {runs.map((run) => {
          const s = summarize(run);
          const executed = run.source === 'real' || run.source === 'self-test';
          const active = isActive(run);
          const hasResults = executed && (run.reportComplete || s.passed + s.failed + s.skipped > 0);
          const duration = run.durationMs ?? (executed ? durationOf(run, now) : null);
          return (
            <TableRow key={run.id} className="cursor-pointer" onClick={() => navigate(`/runs/${run.id}`)}>
              <TableCell className="whitespace-nowrap">
                <div className="font-mono text-xs font-medium">{run.id}</div>
                <SourceBadge source={run.source} className="mt-1" />
              </TableCell>
              <TableCell className="max-w-[240px]">
                <div className="truncate font-medium" title={run.moduleName}>
                  {run.moduleName}
                </div>
                <div className="truncate font-mono text-xs text-muted-foreground" title={run.file}>
                  {run.file}
                </div>
              </TableCell>
              {!compact && <TableCell className="text-xs">{run.environment}</TableCell>}
              <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(run.createdAt)}</TableCell>
              {!compact && (
                <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                  {run.startedAt ? formatDateTime(run.startedAt) : 'Not started'}
                  <br />
                  {run.finishedAt ? formatDateTime(run.finishedAt) : '—'}
                </TableCell>
              )}
              {!compact && (
                <TableCell className="whitespace-nowrap text-xs tabular-nums">
                  {duration != null ? formatDuration(duration) : '—'}
                </TableCell>
              )}
              {!compact && (
                <TableCell className="whitespace-nowrap font-mono text-xs" title={run.timedOut ? 'Timed out' : undefined}>
                  {run.exitCode != null ? run.exitCode : '—'}
                  {run.timedOut && <span className="ml-1 text-red-600">timeout</span>}
                </TableCell>
              )}
              {/* Stacked on separate lines so the column stays narrow and fully visible */}
              <TableCell className="whitespace-nowrap text-xs leading-5">
                {hasResults ? (
                  <div className="flex flex-col">
                    <span className="text-emerald-600">{s.passed} passed</span>
                    <span className="text-red-600">{s.failed} failed</span>
                    <span className="text-muted-foreground">{s.skipped} skipped</span>
                  </div>
                ) : executed ? (
                  <span className="text-muted-foreground">{active ? 'Waiting for results…' : 'No test results'}</span>
                ) : (
                  <div className="flex flex-col text-muted-foreground">
                    <span>Not executed</span>
                    <span>{s.total} planned</span>
                  </div>
                )}
              </TableCell>
              <TableCell>
                <RunStatusBadge status={run.status} />
              </TableCell>
              <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-end gap-1">
                  {onCancel && active && run.source !== 'dry-run' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-red-600 hover:text-red-700"
                      onClick={() => onCancel(run.id)}
                      disabled={run.cancelRequested}
                    >
                      <Square className="h-3 w-3" />
                      {run.cancelRequested ? 'Cancelling…' : 'Cancel'}
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" asChild>
                    <Link to={`/runs/${run.id}`}>
                      Details
                      <ChevronRight />
                    </Link>
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
