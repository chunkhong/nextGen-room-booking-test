import { FlaskConical, Radio, Server, TestTubeDiagonal } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { DataSource } from '@/types';

const META: Record<DataSource, { label: string; title: string; variant: 'warning' | 'info' | 'success' | 'muted'; icon: typeof Server }> = {
  mock: { label: 'Mock', title: 'Browser-only demo mode. No data.', variant: 'warning', icon: FlaskConical },
  'dry-run': {
    label: 'Dry-run',
    title: 'Validation only. No process was started and no tests were executed.',
    variant: 'info',
    icon: Server,
  },
  'self-test': {
    label: 'Self-test',
    title: 'A local Dashboard fixture or mock process was executed. Not an Amway test.',
    variant: 'muted',
    icon: TestTubeDiagonal,
  },
  real: { label: 'Real run', title: 'An Amway Playwright test process was executed.', variant: 'success', icon: Radio },
};

/** Marks where a record comes from, so dry-run / self-test data is never mistaken for real results */
export function SourceBadge({ source, className }: { source: DataSource; className?: string }) {
  const m = META[source];
  const Icon = m.icon;
  return (
    <Badge variant={m.variant} className={cn('uppercase tracking-wide', className)} title={m.title}>
      <Icon className="h-3 w-3" />
      {m.label}
    </Badge>
  );
}
