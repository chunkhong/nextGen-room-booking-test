import { Play, RefreshCw, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { formatDateTime } from '@/lib/utils';

interface ModuleToolbarProps {
  search: string;
  onSearch: (v: string) => void;
  loadedAt: string | null;
  loading: boolean;
  onReload: () => void;
  allState: boolean | 'indeterminate';
  onToggleAll: () => void;
  selectableCount: number;
  selectedCount: number;
  visibleCount: number;
  totalCount: number;
  canRun: boolean;
  runnableCount: number;
  onRunAll: () => void;
  onRunSelected: () => void;
}

export function ModuleToolbar(p: ModuleToolbarProps) {
  return (
    <div className="space-y-3 rounded-lg border bg-card p-4 shadow-sm">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={p.search}
            onChange={(e) => p.onSearch(e.target.value)}
            placeholder="Search by module name, file, ticket ID or test title…"
            className="pl-9 pr-9"
            aria-label="Search modules"
          />
          {p.search && (
            <button
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-accent"
              onClick={() => p.onSearch('')}
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          {p.loadedAt && <span>Loaded {formatDateTime(p.loadedAt)}</span>}
          <Button variant="outline" size="sm" onClick={p.onReload} disabled={p.loading}>
            <RefreshCw className={p.loading ? 'animate-spin' : undefined} />
            Reload
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-3 border-t pt-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <label className="flex cursor-pointer items-center gap-2 font-medium">
            <Checkbox
              checked={p.allState}
              onCheckedChange={p.onToggleAll}
              disabled={p.selectableCount === 0}
              aria-label="Select all visible modules"
            />
            {p.allState === true ? 'Deselect all' : 'Select all'}
          </label>
          <span className="text-muted-foreground">
            <strong className="text-foreground">{p.selectedCount}</strong> selected · showing {p.visibleCount} of{' '}
            {p.totalCount} modules
          </span>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={p.onRunAll} disabled={!p.canRun || p.runnableCount === 0}>
            <Play />
            Dry-run All
          </Button>
          <Button onClick={p.onRunSelected} disabled={!p.canRun || p.selectedCount === 0}>
            <Play />
            Dry-run Selected{p.selectedCount > 0 ? ` (${p.selectedCount})` : ''}
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Only modules registered in the Dashboard (dashboard/server/moduleRegistry.ts) are shown; other files in
        tests/ are never added automatically. Real execution is disabled: module runs are dry-runs only (no process
        is started and no environment is accessed).
      </p>
    </div>
  );
}
