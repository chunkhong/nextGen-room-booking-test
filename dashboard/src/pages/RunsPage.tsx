import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FlaskConical, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/common/PageStates';
import { RunsTable } from '@/components/runs/RunsTable';
import { useDashboard } from '@/context/DashboardContext';
import { RUN_STATUS, RUN_STATUSES } from '@/lib/status';
import { cn } from '@/lib/utils';
import type { RunStatus } from '@/types';

/** The environment is fixed to QA (the only supported environment) */
export default function RunsPage() {
  const { runs, loading, error, refresh, environment, cancelRun } = useDashboard();
  const [status, setStatus] = useState<'all' | RunStatus>('all');
  const [search, setSearch] = useState('');

  const counts = useMemo(() => {
    const scoped = runs.filter((r) => r.environment === environment);
    const c: Record<'all' | RunStatus, number> = {
      all: scoped.length,
      dry_run: 0,
      queued: 0,
      running: 0,
      passed: 0,
      failed: 0,
      skipped: 0,
      cancelled: 0,
      error: 0,
    };
    scoped.forEach((r) => (c[r.status] += 1));
    return c;
  }, [runs, environment]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return runs.filter((r) => {
      if (r.environment !== environment) return false;
      if (status !== 'all' && r.status !== status) return false;
      if (!q) return true;
      return (
        r.id.toLowerCase().includes(q) ||
        r.moduleName.toLowerCase().includes(q) ||
        r.file.toLowerCase().includes(q) ||
        (r.ticketId ?? '').toLowerCase().includes(q)
      );
    });
  }, [runs, environment, status, search]);

  if (error) return <ErrorState message={error} onRetry={() => void refresh()} />;

  const tabs: Array<'all' | RunStatus> = ['all', ...RUN_STATUSES];

  return (
    <Card>
      <div className="flex flex-col gap-3 border-b p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Filter by status">
          {tabs.map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={status === t}
              onClick={() => setStatus(t)}
              className={cn(
                'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                status === t ? 'bg-slate-900 text-white' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              {t === 'all' ? 'All' : RUN_STATUS[t].label}
              <span className={cn('ml-1.5 text-xs', status === t ? 'text-slate-300' : 'text-muted-foreground')}>
                {counts[t]}
              </span>
            </button>
          ))}
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search run ID or module…"
            className="pl-9 sm:w-64"
            aria-label="Search runs"
          />
        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={8} cols={6} />
      ) : runs.length === 0 ? (
        <EmptyState
          title="No test runs yet"
          description="Runs appear here after you create a dry-run in Test Modules or start a self-test in Settings."
          action={
            <Button size="sm" asChild>
              <Link to="/modules">
                <FlaskConical />
                Go to Test Modules
              </Link>
            </Button>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState title="No runs match your filters" description={`Change the status tab or search keyword. Showing ${environment} runs only.`} />
      ) : (
        <RunsTable runs={filtered} onCancel={(id) => void cancelRun(id)} />
      )}
    </Card>
  );
}
