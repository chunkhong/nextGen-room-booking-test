import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { RUN_STATUS } from '@/lib/status';
import type { TestRun } from '@/types';

interface RunPickerProps {
  runs: TestRun[];
  value: string | undefined;
  onChange: (runId: string) => void;
  /** 额外的选项,例如 Logs 页面的 "All active runs" */
  extraOptions?: Array<{ value: string; label: string }>;
  className?: string;
}

export function RunPicker({ runs, value, onChange, extraOptions = [], className }: RunPickerProps) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={className ?? 'w-full sm:w-[420px]'} aria-label="Select run">
        <SelectValue placeholder="Select a run" />
      </SelectTrigger>
      <SelectContent className="max-h-80">
        {extraOptions.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
        {runs.map((r) => (
          <SelectItem key={r.id} value={r.id}>
            {r.id} · {r.moduleName} · {RUN_STATUS[r.status].label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
