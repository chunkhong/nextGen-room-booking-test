import { Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SafetyBadge } from '@/components/modules/SafetyBadge';
import type { Environment, TestModule } from '@/types';

interface RunConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  modules: TestModule[];
  environment: Environment;
  mode: 'selected' | 'all';
  onConfirm: () => void;
}

export function RunConfirmDialog({ open, onOpenChange, modules, environment, mode, onConfirm }: RunConfirmDialogProps) {
  const totalTests = modules.reduce((n, m) => n + m.testCases.length, 0);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{mode === 'all' ? 'Dry-run all modules?' : 'Dry-run selected modules?'}</DialogTitle>
          <DialogDescription>
            {modules.length} module{modules.length === 1 ? '' : 's'} · {totalTests} test declarations (static analysis) · environment{' '}
            <strong className="text-foreground">{environment}</strong>
          </DialogDescription>
        </DialogHeader>

        <ul className="max-h-64 divide-y overflow-y-auto rounded-md border text-sm">
          {modules.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="min-w-0">
                <span className="block truncate font-medium">{m.name}</span>
                <span className="block truncate font-mono text-xs text-muted-foreground">
                  {m.file} · --project={m.projects.map((p) => p.name).join(', ')}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <SafetyBadge level={m.safety.level} />
                <span className="text-xs text-muted-foreground">{m.testCases.length} tests</span>
              </span>
            </li>
          ))}
        </ul>

        <p className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800">
          <strong>Dry-run:</strong> the backend only validates the modules and builds the launch plan. It does not start
          Playwright, does not access {environment}, and does not create, change or delete any data.
        </p>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={onConfirm} disabled={modules.length === 0}>
            <Play />
            Create {modules.length} dry-run{modules.length === 1 ? '' : 's'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
