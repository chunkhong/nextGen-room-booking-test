import { Terminal } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { useNow } from '@/hooks/useNow';
import { durationOf, isActive } from '@/lib/runs';
import { formatDateTime, formatDuration } from '@/lib/utils';
import type { TestRun } from '@/types';

/** Top of the run detail page: metadata + launch command (all from the backend record) */
export function RunOverviewCard({ run }: { run: TestRun }) {
  const now = useNow(1000, isActive(run));
  const executed = run.source === 'self-test' || run.source === 'real';
  const duration = run.durationMs ?? durationOf(run, now);
  const meta: Array<[string, string]> = [
    ['Environment', run.environment],
    ['Project', run.projects.join(', ') || '—'],
    ['Triggered by', run.triggeredBy],
    ['Created at', formatDateTime(run.createdAt)],
    ['Started at', run.startedAt ? formatDateTime(run.startedAt) : 'Not started'],
    ['Finished at', run.finishedAt ? formatDateTime(run.finishedAt) : '—'],
  ];
  if (executed) {
    meta.push(
      ['Duration', duration != null ? formatDuration(duration) : '—'],
      ['Exit code', run.exitCode != null ? String(run.exitCode) : '—'],
      ['Timed out', run.timedOut ? 'Yes' : 'No'],
      ['Report', run.reportComplete ? 'Complete' : isActive(run) ? 'Pending' : 'Not available'],
    );
  }

  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
          {meta.map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="mt-0.5 truncate text-sm font-medium" title={v}>
                {v}
              </dd>
            </div>
          ))}
        </dl>
        {run.errorDetails && (
          <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            <strong>Runner error:</strong> {run.errorDetails}
          </p>
        )}
        {run.command && (
          <div className="flex items-start gap-2 rounded-md bg-slate-900 px-3 py-2 font-mono text-xs text-slate-200">
            <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="break-all">
              {run.command}
              {run.source === 'dry-run' && <span className="text-slate-500">{'  '}# not executed (dry-run)</span>}
            </span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

