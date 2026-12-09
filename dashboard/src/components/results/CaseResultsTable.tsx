import { useMemo, useState } from 'react';
import { AlertCircle, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CaseStatusBadge } from '@/components/common/StatusBadge';
import { EmptyState } from '@/components/common/PageStates';
import { cn, formatDuration } from '@/lib/utils';
import type { CaseStatus, TestCaseResult, TestRun } from '@/types';
import { FailureDetailDialog } from './FailureDetailDialog';

type CaseFilter = 'all' | CaseStatus;

const FILTERS: Array<{ value: CaseFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'passed', label: 'Passed' },
  { value: 'failed', label: 'Failed' },
  { value: 'skipped', label: 'Skipped' },
  { value: 'pending', label: 'Not run' },
];

export function CaseResultsTable({ run }: { run: TestRun }) {
  const [filter, setFilter] = useState<CaseFilter>('all');
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState<TestCaseResult | null>(null);

  const cases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return run.cases.filter((c) => {
      if (filter === 'pending' ? c.status !== 'pending' && c.status !== 'running' : filter !== 'all' && c.status !== filter)
        return false;
      return !q || c.title.toLowerCase().includes(q) || (c.error?.message.toLowerCase().includes(q) ?? false);
    });
  }, [run.cases, filter, search]);

  return (
    <>
      <div className="flex flex-col gap-2 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1">
          {FILTERS.map((f) => {
            const count =
              f.value === 'all'
                ? run.cases.length
                : f.value === 'pending'
                  ? run.cases.filter((c) => c.status === 'pending' || c.status === 'running').length
                  : run.cases.filter((c) => c.status === f.value).length;
            return (
              <button
                key={f.value}
                onClick={() => setFilter(f.value)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-sm font-medium',
                  filter === f.value ? 'bg-slate-900 text-white' : 'text-muted-foreground hover:bg-accent',
                )}
              >
                {f.label} <span className="text-xs opacity-70">{count}</span>
              </button>
            );
          })}
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search test title or error…"
            className="pl-9 sm:w-64"
            aria-label="Search test cases"
          />
        </div>
      </div>

      {cases.length === 0 ? (
        <EmptyState title="No test cases match" description="Change the filter or search keyword." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-10">#</TableHead>
              <TableHead>Test Case</TableHead>
              <TableHead className="w-36">Status</TableHead>
              <TableHead className="w-24">Duration</TableHead>
              <TableHead className="w-28 text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {cases.map((c) => {
              const index = run.cases.indexOf(c) + 1;
              return (
                <TableRow key={c.id} className={cn(c.status === 'failed' && 'bg-red-50/40 hover:bg-red-50/70')}>
                  <TableCell className="align-top text-xs text-muted-foreground tabular-nums">{index}</TableCell>
                  <TableCell className="align-top">
                    <p className="font-medium">{c.title}</p>
                    {c.error && (
                      <p className="mt-1 flex items-start gap-1.5 font-mono text-xs text-red-700">
                        <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />
                        <span className="line-clamp-2">{c.error.message.split('\n')[0]}</span>
                      </p>
                    )}
                  </TableCell>
                  <TableCell className="align-top">
                    <CaseStatusBadge status={c.status} flaky={c.flaky} />
                  </TableCell>
                  <TableCell className="align-top tabular-nums">{formatDuration(c.durationMs)}</TableCell>
                  <TableCell className="text-right align-top">
                    {c.status === 'failed' && (
                      <Button variant="outline" size="sm" onClick={() => setDetail(c)}>
                        View failure
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      <FailureDetailDialog run={run} testCase={detail} onOpenChange={(o) => !o && setDetail(null)} />
    </>
  );
}
