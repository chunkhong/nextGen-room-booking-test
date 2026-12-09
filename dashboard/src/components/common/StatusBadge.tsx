import { Badge } from '@/components/ui/badge';
import { CASE_STATUS, RUN_STATUS } from '@/lib/status';
import { cn } from '@/lib/utils';
import type { CaseStatus, RunStatus } from '@/types';

export function RunStatusBadge({ status, className }: { status: RunStatus; className?: string }) {
  const meta = RUN_STATUS[status];
  const Icon = meta.icon;
  return (
    <Badge variant={meta.variant} className={className}>
      <Icon className={cn('h-3 w-3', meta.spin && 'animate-spin')} />
      {meta.label}
    </Badge>
  );
}

export function CaseStatusBadge({ status, flaky }: { status: CaseStatus; flaky?: boolean }) {
  const meta = CASE_STATUS[status];
  const Icon = meta.icon;
  return (
    <span className="inline-flex items-center gap-1.5">
      <Badge variant={meta.variant}>
        <Icon className={cn('h-3 w-3', meta.spin && 'animate-spin')} />
        {meta.label}
      </Badge>
      {flaky && (
        <Badge variant="warning" title="Failed first attempt, passed on retry">
          Flaky
        </Badge>
      )}
    </span>
  );
}
