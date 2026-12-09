import {
  AlertOctagon,
  Ban,
  CheckCircle2,
  Circle,
  Clock,
  FileCheck2,
  Loader2,
  MinusCircle,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import type { BadgeProps } from '@/components/ui/badge';
import type { CaseStatus, LogLevel, RunStatus } from '@/types';

type Variant = NonNullable<BadgeProps['variant']>;

interface StatusMeta {
  label: string;
  variant: Variant;
  icon: LucideIcon;
  spin?: boolean;
}

export const RUN_STATUS: Record<RunStatus, StatusMeta> = {
  queued: { label: 'Queued', variant: 'warning', icon: Clock },
  running: { label: 'Running', variant: 'info', icon: Loader2, spin: true },
  passed: { label: 'Passed', variant: 'success', icon: CheckCircle2 },
  failed: { label: 'Failed', variant: 'danger', icon: XCircle },
  cancelled: { label: 'Cancelled', variant: 'muted', icon: Ban },
  skipped: { label: 'Skipped', variant: 'muted', icon: MinusCircle },
  error: { label: 'Error', variant: 'danger', icon: AlertOctagon },
  dry_run: { label: 'Dry-run', variant: 'muted', icon: FileCheck2 },
};

export const CASE_STATUS: Record<CaseStatus, StatusMeta> = {
  pending: { label: 'Pending', variant: 'muted', icon: Circle },
  running: { label: 'Running', variant: 'info', icon: Loader2, spin: true },
  passed: { label: 'Passed', variant: 'success', icon: CheckCircle2 },
  failed: { label: 'Failed', variant: 'danger', icon: XCircle },
  skipped: { label: 'Skipped', variant: 'muted', icon: MinusCircle },
};

export const RUN_STATUSES: RunStatus[] = ['dry_run', 'queued', 'running', 'passed', 'failed', 'skipped', 'cancelled', 'error'];

export const LOG_LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error'];

export const LOG_LEVEL_STYLE: Record<LogLevel, string> = {
  debug: 'text-slate-400',
  info: 'text-sky-300',
  warn: 'text-amber-300',
  error: 'text-red-300',
};
