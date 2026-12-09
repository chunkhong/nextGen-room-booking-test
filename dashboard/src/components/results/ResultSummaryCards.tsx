import { CheckCircle2, ListChecks, MinusCircle, XCircle } from 'lucide-react';
import { StatCard } from '@/components/common/StatCard';
import { passRate } from '@/lib/runs';
import type { RunSummary } from '@/types';

export function ResultSummaryCards({ summary }: { summary: RunSummary }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard
        label="Total Tests"
        value={summary.total}
        icon={ListChecks}
        hint={summary.pending ? `${summary.pending} not executed yet` : 'All tests executed'}
      />
      <StatCard
        label="Passed"
        value={summary.passed}
        icon={CheckCircle2}
        tone="success"
        hint={`Pass rate ${passRate(summary).toFixed(1)}%${summary.flaky ? ` · ${summary.flaky} flaky` : ''}`}
      />
      <StatCard label="Failed" value={summary.failed} icon={XCircle} tone="danger" />
      <StatCard label="Skipped" value={summary.skipped} icon={MinusCircle} tone="muted" />
    </div>
  );
}
