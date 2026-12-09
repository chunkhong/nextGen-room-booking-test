import { FileCode2, Info } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { RunStatusBadge } from '@/components/common/StatusBadge';
import { SafetyBadge } from '@/components/modules/SafetyBadge';
import { cn, formatDateTime, formatRelative } from '@/lib/utils';
import type { TestModule, TestRun } from '@/types';

interface ModuleCardProps {
  module: TestModule;
  /** Most recent record for this module in the current environment */
  lastRun?: TestRun;
  selected: boolean;
  onToggle: (id: string) => void;
  onShowDetails: (module: TestModule) => void;
}

const NOT_PROVIDED = <span className="italic text-muted-foreground">Not provided</span>;

/** One registered spec file; every field comes from the backend's static analysis */
export function ModuleCard({ module: m, lastRun, selected, onToggle, onShowDetails }: ModuleCardProps) {
  const checkboxId = `module-${m.id}`;
  const loopCount = m.testCases.filter((t) => t.inLoop).length;
  return (
    <div
      className={cn(
        'flex flex-col rounded-lg border bg-card p-4 shadow-sm transition-colors',
        selected ? 'border-slate-900 ring-1 ring-slate-900' : 'hover:border-slate-300',
        !m.runnable && 'opacity-80',
      )}
    >
      <div className="flex items-start gap-3">
        <Checkbox
          id={checkboxId}
          checked={selected}
          disabled={!m.runnable}
          onCheckedChange={() => onToggle(m.id)}
          className="mt-1"
          aria-label={`Select ${m.fileName}`}
        />
        <div className="min-w-0 flex-1">
          <label htmlFor={checkboxId} className="block cursor-pointer break-words font-semibold leading-snug">
            {m.name}
          </label>
          <p className="mt-1 flex items-center gap-1.5 break-all font-mono text-xs text-muted-foreground">
            <FileCode2 className="h-3.5 w-3.5 shrink-0" />
            {m.file}
            {!m.fileExists && <Badge variant="danger">File not found</Badge>}
          </p>
        </div>
      </div>

      <dl className="mt-3 grid grid-cols-[96px_1fr] gap-x-2 gap-y-1.5 border-t pt-3 text-xs">
        <dt className="text-muted-foreground">Ticket ID</dt>
        <dd>
          {m.ticketId ? (
            <Badge variant="outline" className="font-mono" title={`Source: ${m.ticketIdSource}`}>
              {m.ticketId}
            </Badge>
          ) : (
            NOT_PROVIDED
          )}
        </dd>
        <dt className="text-muted-foreground">Project</dt>
        <dd className="flex flex-wrap gap-1">
          {m.projectResolution === 'unresolved' ? (
            <span className="text-amber-700">Cannot be confirmed</span>
          ) : m.projects.length === 0 ? (
            <span className="text-red-700">No matching project</span>
          ) : (
            m.projects.map((p) => (
              <Badge key={p.name} variant="secondary" className="font-mono" title={`Matched by: ${p.matchedBy}`}>
                {p.name}
              </Badge>
            ))
          )}
        </dd>
        <dt className="text-muted-foreground">Test cases</dt>
        <dd>
          {m.testCases.length}
          {loopCount > 0 && (
            <span className="text-amber-700"> ({loopCount} declared in loops; actual count not confirmed)</span>
          )}
        </dd>
        {m.description && (
          <>
            <dt className="text-muted-foreground">Description</dt>
            <dd className="line-clamp-2" title={m.description}>
              {m.description}
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">Safety</dt>
        <dd>
          <SafetyBadge level={m.safety.level} />
        </dd>
        <dt className="text-muted-foreground">Modified</dt>
        <dd>{m.lastModified ? formatDateTime(m.lastModified) : NOT_PROVIDED}</dd>
      </dl>

      <div className="mt-auto flex items-center justify-between gap-2 pt-3">
        {!m.runnable ? (
          <span className="text-xs text-red-700">Dry-run unavailable: {m.notRunnableReason}</span>
        ) : lastRun ? (
          <Link
            to={`/runs/${lastRun.id}`}
            className="flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground hover:underline"
            title={formatDateTime(lastRun.createdAt)}
          >
            <RunStatusBadge status={lastRun.status} />
            {formatRelative(lastRun.createdAt)}
          </Link>
        ) : (
          <span className="text-xs text-muted-foreground">No runs yet · Real execution disabled</span>
        )}
        <button
          className="flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground hover:underline"
          onClick={() => onShowDetails(m)}
        >
          <Info className="h-3.5 w-3.5" />
          Details
        </button>
      </div>
    </div>
  );
}
