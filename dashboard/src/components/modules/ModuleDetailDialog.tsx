import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SafetyBadge } from '@/components/modules/SafetyBadge';
import type { TestModule } from '@/types';

interface ModuleDetailDialogProps {
  module: TestModule | null;
  onOpenChange: (open: boolean) => void;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_1fr] gap-2 border-b py-2 text-sm last:border-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

const NA = <span className="italic text-muted-foreground">Not provided</span>;

/** Shows each field together with where it was read from */
export function ModuleDetailDialog({ module: m, onOpenChange }: ModuleDetailDialogProps) {
  return (
    <Dialog open={m !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        {m && (
          <>
            <DialogHeader>
              <DialogTitle className="break-words pr-6">{m.name}</DialogTitle>
              <DialogDescription className="break-all font-mono text-xs">{m.file}</DialogDescription>
            </DialogHeader>

            <dl>
              <Field label="Module ID">
                <span className="font-mono text-xs">{m.id}</span>
              </Field>
              <Field label="Ticket ID">
                {m.ticketId ? (
                  <>
                    <span className="font-mono">{m.ticketId}</span>
                    <span className="ml-2 text-xs text-muted-foreground">Source: {m.ticketIdSource}</span>
                  </>
                ) : (
                  <>
                    {NA}
                    <span className="ml-2 text-xs text-muted-foreground">
                      (no ticket number in the top-level describe title or file header)
                    </span>
                  </>
                )}
              </Field>
              <Field label="Safety">
                <SafetyBadge level={m.safety.level} />
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                  {m.safety.evidence.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </Field>
              {m.ticketCandidates.length > 0 && (
                <Field label="Ticket references">
                  <ul className="space-y-0.5 text-xs">
                    {m.ticketCandidates.map((c) => (
                      <li key={c.value}>
                        <span className="font-mono">{c.value}</span>
                        <span className="text-muted-foreground"> — {c.source}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-xs text-muted-foreground">All ticket numbers found in the file, with their source.</p>
                </Field>
              )}
              <Field label="Playwright project">
                {m.projectResolution === 'unresolved' ? (
                  <span className="text-amber-700">Cannot be confirmed statically from playwright.config.ts</span>
                ) : m.projects.length === 0 ? (
                  <span className="text-red-700">No project matches this file</span>
                ) : (
                  <ul className="space-y-1 text-xs">
                    {m.projects.map((p) => (
                      <li key={p.name}>
                        <Badge variant="secondary" className="font-mono">
                          {p.name}
                        </Badge>
                        <span className="ml-2 text-muted-foreground">Matched by: {p.matchedBy}</span>
                        {p.dependencies.length > 0 && (
                          <span className="ml-2 text-muted-foreground">Depends on: {p.dependencies.join(', ')}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Field>
              <Field label="test.describe">{m.topLevelDescribe ?? NA}</Field>
              {m.description && (
                <Field label="Description">
                  {m.description}
                  {m.descriptionSource && <p className="mt-0.5 text-xs text-muted-foreground">Source: {m.descriptionSource}</p>}
                </Field>
              )}
              {m.projectNotes.length > 0 && (
                <Field label="Notes">
                  <ul className="list-disc space-y-0.5 pl-4 text-xs text-amber-800">
                    {m.projectNotes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </Field>
              )}
            </dl>

            <div>
              <p className="mb-1.5 text-sm font-semibold">
                Test cases ({m.testCases.length}) — found by static analysis, not executed
              </p>
              {m.testCases.length === 0 ? (
                <p className="text-sm text-muted-foreground">No test() declarations were found.</p>
              ) : (
                <ol className="max-h-72 divide-y overflow-y-auto rounded-md border text-sm">
                  {m.testCases.map((t) => (
                    <li key={`${t.line}-${t.title}`} className="flex items-start gap-3 px-3 py-1.5">
                      <span className="w-12 shrink-0 font-mono text-xs text-muted-foreground">L{t.line}</span>
                      <span className="min-w-0 flex-1">
                        <span className={t.dynamicTitle ? 'font-mono text-xs' : undefined}>{t.title}</span>
                        {t.modifier && <Badge variant="warning" className="ml-2">{t.modifier}</Badge>}
                        {t.dynamicTitle && <Badge variant="muted" className="ml-2">Dynamic title</Badge>}
                        {t.inLoop && <Badge variant="muted" className="ml-2">Declared in a loop</Badge>}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
