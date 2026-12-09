import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, FileText, ListChecks, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SourceBadge } from '@/components/common/SourceBadge';
import { RunStatusBadge } from '@/components/common/StatusBadge';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/common/PageStates';
import { ResultSummaryCards } from '@/components/results/ResultSummaryCards';
import { CaseResultsTable } from '@/components/results/CaseResultsTable';
import { LogViewer } from '@/components/logs/LogViewer';
import { RunOverviewCard } from '@/components/runs/RunOverviewCard';
import { useDashboard } from '@/context/DashboardContext';
import { isActive, summarize } from '@/lib/runs';
import { cn } from '@/lib/utils';

type Tab = 'results' | 'logs';

const TABS = [
  { key: 'results', label: 'Test Results', icon: ListChecks },
  { key: 'logs', label: 'Execution Logs', icon: FileText },
] as const;

export default function RunDetailPage() {
  const { runId } = useParams<{ runId: string }>();
  const { runs, loading, error, refresh, cancelRun } = useDashboard();
  const [tab, setTab] = useState<Tab>('results');
  const run = runs.find((r) => r.id === runId);

  if (error) return <ErrorState message={error} onRetry={() => void refresh()} />;
  if (loading) return <TableSkeleton rows={8} />;
  if (!run) {
    return (
      <Card>
        <EmptyState
          title={`Run ${runId} not found`}
          description="The backend has no record with this ID."
          action={
            <Button variant="outline" size="sm" asChild>
              <Link to="/runs">Back to Test Runs</Link>
            </Button>
          }
        />
      </Card>
    );
  }

  const summary = summarize(run);
  const executed = run.source === 'real' || run.source === 'self-test';
  const active = isActive(run);
  const canCancel = executed && active;
  const logLabel =
    run.source === 'real'
      ? 'Playwright output (real run)'
      : run.source === 'self-test'
        ? 'Process output (local self-test, not an Amway test)'
        : 'Dry-run validation log (not test output)';

  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <Button variant="ghost" size="sm" className="-ml-2 mb-2 text-muted-foreground" asChild>
            <Link to="/runs">
              <ArrowLeft />
              Test Runs
            </Link>
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-mono text-xl font-semibold">{run.id}</h2>
            <RunStatusBadge status={run.status} />
            <SourceBadge source={run.source} />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {run.ticketId && <span className="font-mono">{run.ticketId} · </span>}
            {run.moduleName} · <span className="font-mono">{run.file}</span> · {run.batchId}
          </p>
        </div>
        {canCancel && (
          <Button variant="destructive" onClick={() => void cancelRun(run.id)} disabled={run.cancelRequested}>
            <Square className="h-3.5 w-3.5" />
            {run.cancelRequested ? 'Cancelling…' : 'Cancel run'}
          </Button>
        )}
      </div>

      {run.source === 'dry-run' && (
        <p className="rounded-md border border-sky-200 bg-sky-50 px-4 py-2 text-sm text-sky-800">
          This is a dry-run record: the module was validated and the launch plan was built, but no test was executed.
          The list below shows the planned tests from the test file. There are no passed / failed results.
        </p>
      )}
      {run.source === 'self-test' && (
        <p className="rounded-md border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-700">
          This is a self-test record: a local Dashboard fixture or mock process was executed to verify the execution
          engine. It is not an Amway test and did not access QA, Preprod or any remote service.
        </p>
      )}

      <RunOverviewCard run={run} />
      {executed && run.reportComplete && <ResultSummaryCards summary={summary} />}

      <div className="flex gap-1 border-b" role="tablist">
        {TABS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              '-mb-px flex items-center gap-2 border-b-2 px-4 py-2 text-sm font-medium',
              tab === key ? 'border-slate-900 text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            <Icon className="h-4 w-4" />
            {key === 'results' && run.source === 'dry-run' ? `Planned Tests (${summary.total})` : label}
            {key === 'results' && executed && summary.failed > 0 && (
              <span className="rounded bg-red-100 px-1.5 text-xs font-semibold text-red-700">{summary.failed}</span>
            )}
          </button>
        ))}
      </div>

      {tab === 'results' ? (
        <Card>
          {executed && run.cases.length === 0 ? (
            <EmptyState
              title={active ? 'Waiting for results…' : 'No test results'}
              description={
                active
                  ? 'Results appear when the process reports them.'
                  : run.errorDetails ?? 'This run produced no structured test results.'
              }
            />
          ) : (
            <CaseResultsTable run={run} />
          )}
        </Card>
      ) : (
        <LogViewer logs={run.logs} live={active} sourceLabel={logLabel} />
      )}
    </>
  );
}
