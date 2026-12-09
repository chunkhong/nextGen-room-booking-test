import { useMemo, useState } from 'react';
import { SearchX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/common/PageStates';
import { ModuleCard } from '@/components/modules/ModuleCard';
import { ModuleDetailDialog } from '@/components/modules/ModuleDetailDialog';
import { ModuleToolbar } from '@/components/modules/ModuleToolbar';
import { RunConfirmDialog } from '@/components/modules/RunConfirmDialog';
import { useDashboard } from '@/context/DashboardContext';
import { latestRunByModule, runsForEnv } from '@/lib/runs';
import type { TestModule } from '@/types';

function matches(m: TestModule, q: string): boolean {
  if (!q) return true;
  return (
    m.name.toLowerCase().includes(q) ||
    m.file.toLowerCase().includes(q) ||
    (m.ticketId ?? '').toLowerCase().includes(q) ||
    m.testCases.some((t) => t.title.toLowerCase().includes(q))
  );
}

export default function ModulesPage() {
  const { modules, scan, runs, loading, error, refresh, environment, startRuns, mode } = useDashboard();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<'selected' | 'all' | null>(null);
  const [detail, setDetail] = useState<TestModule | null>(null);
  const [starting, setStarting] = useState(false);

  const lastRuns = useMemo(() => latestRunByModule(runsForEnv(runs, environment)), [runs, environment]);
  const runnable = useMemo(() => modules.filter((m) => m.runnable), [modules]);
  const validSelected = useMemo(
    () => new Set(runnable.filter((m) => selected.has(m.id)).map((m) => m.id)),
    [runnable, selected],
  );
  const visible = useMemo(() => modules.filter((m) => matches(m, search.trim().toLowerCase())), [modules, search]);
  const visibleRunnable = visible.filter((m) => m.runnable);
  const visibleSelected = visibleRunnable.filter((m) => validSelected.has(m.id)).length;
  const allState: boolean | 'indeterminate' =
    visibleRunnable.length > 0 && visibleSelected === visibleRunnable.length
      ? true
      : visibleSelected > 0
        ? 'indeterminate'
        : false;

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAll = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      visibleRunnable.forEach((m) => (allState === true ? next.delete(m.id) : next.add(m.id)));
      return next;
    });

  const confirmModules = confirm === 'all' ? runnable : runnable.filter((m) => validSelected.has(m.id));

  const handleStart = async () => {
    const ids = confirmModules.map((m) => m.id);
    setConfirm(null);
    setStarting(true);
    const created = await startRuns(ids);
    setStarting(false);
    if (created.length) setSelected(new Set());
  };

  if (error) return <ErrorState message={`Could not load modules: ${error}`} onRetry={() => void refresh()} />;

  return (
    <>
      <ModuleToolbar
        search={search}
        onSearch={setSearch}
        loadedAt={scan?.scannedAt ?? null}
        loading={loading}
        onReload={() => void refresh()}
        allState={allState}
        onToggleAll={toggleAll}
        selectableCount={visibleRunnable.length}
        selectedCount={validSelected.size}
        visibleCount={visible.length}
        totalCount={modules.length}
        canRun={mode === 'api' && !starting && !loading}
        runnableCount={runnable.length}
        onRunAll={() => setConfirm('all')}
        onRunSelected={() => setConfirm('selected')}
      />

      {scan && scan.warnings.length > 0 && (
        <ul className="list-disc rounded-lg border border-amber-200 bg-amber-50 py-2 pl-8 pr-4 text-xs text-amber-800">
          {scan.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-[280px] rounded-lg" />
          ))}
        </div>
      ) : modules.length === 0 ? (
        <div className="rounded-lg border bg-card">
          <EmptyState
            title={mode === 'mock' ? 'Mock / Demo Mode: no module data' : 'No registered modules'}
            description={mode === 'mock' ? 'Demo mode does not connect to the backend and shows no invented modules.' : 'The backend returned no modules.'}
          />
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-lg border bg-card">
          <EmptyState
            icon={<SearchX className="h-5 w-5" />}
            title="No modules match your search"
            action={
              <Button variant="outline" size="sm" onClick={() => setSearch('')}>
                Clear search
              </Button>
            }
          />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {visible.map((m) => (
            <ModuleCard
              key={m.id}
              module={m}
              lastRun={lastRuns.get(m.id)}
              selected={validSelected.has(m.id)}
              onToggle={toggle}
              onShowDetails={setDetail}
            />
          ))}
        </div>
      )}

      <RunConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        modules={confirmModules}
        environment={environment}
        mode={confirm ?? 'selected'}
        onConfirm={() => void handleStart()}
      />
      <ModuleDetailDialog module={detail} onOpenChange={(o) => !o && setDetail(null)} />
    </>
  );
}
