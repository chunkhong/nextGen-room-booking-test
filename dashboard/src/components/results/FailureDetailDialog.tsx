import { FileArchive, FileImage, FileText, FileVideo, type LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { CaseStatusBadge } from '@/components/common/StatusBadge';
import { SourceBadge } from '@/components/common/SourceBadge';
import { formatDuration } from '@/lib/utils';
import type { TestCaseResult, TestRun } from '@/types';

interface FailureDetailDialogProps {
  run: TestRun;
  testCase: TestCaseResult | null;
  onOpenChange: (open: boolean) => void;
}

const ATTACHMENT_ICON: Record<string, LucideIcon> = { screenshot: FileImage, video: FileVideo, trace: FileArchive };

export function FailureDetailDialog({ run, testCase, onOpenChange }: FailureDetailDialogProps) {
  return (
    <Dialog open={testCase !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        {testCase && (
          <>
            <DialogHeader>
              <div className="flex flex-wrap items-center gap-2 pr-6">
                <CaseStatusBadge status={testCase.status} flaky={testCase.flaky} />
                <SourceBadge source={run.source} />
              </div>
              <DialogTitle className="pt-1 leading-snug">{testCase.title}</DialogTitle>
              <DialogDescription className="font-mono text-xs">
                {run.id} · {run.file} · --project={run.projects.join(', ')} · {run.environment}
              </DialogDescription>
            </DialogHeader>

            <dl className="grid grid-cols-3 gap-3 rounded-md border bg-muted/40 p-3 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Duration</dt>
                <dd className="font-medium">{formatDuration(testCase.durationMs)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Retries</dt>
                <dd className="font-medium">{testCase.retry}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Module</dt>
                <dd className="truncate font-medium">{run.moduleName}</dd>
              </div>
            </dl>

            {testCase.error ? (
              <>
                <div>
                  <p className="mb-1.5 text-sm font-semibold">Error</p>
                  <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md border border-red-200 bg-red-50 p-3 font-mono text-xs leading-relaxed text-red-800">
                    {testCase.error.message}
                  </pre>
                </div>
                {testCase.error.stack && (
                  <div>
                    <p className="mb-1.5 text-sm font-semibold">Stack trace</p>
                    <pre className="max-h-40 overflow-auto rounded-md bg-slate-900 p-3 font-mono text-xs leading-relaxed text-slate-200">
                      {testCase.error.stack}
                    </pre>
                  </div>
                )}
                <div>
                  <p className="mb-1.5 text-sm font-semibold">Attachments</p>
                  {testCase.error.attachments.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No attachments were reported for this test.</p>
                  ) : (
                    <>
                      <div className="flex flex-wrap gap-2">
                        {testCase.error.attachments.map((a, i) => {
                          const Icon = ATTACHMENT_ICON[a] ?? FileText;
                          return (
                            <Badge key={`${a}-${i}`} variant="outline" className="gap-1.5 py-1">
                              <Icon className="h-3.5 w-3.5" />
                              {a}
                            </Badge>
                          );
                        })}
                      </div>
                      <p className="mt-1.5 text-xs text-muted-foreground">
                        Attachment names as reported by Playwright. Files are stored under dashboard/data/runs/{run.id}/
                        and cannot be opened from the Dashboard yet.
                      </p>
                    </>
                  )}
                </div>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">This test case has no error details.</p>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
