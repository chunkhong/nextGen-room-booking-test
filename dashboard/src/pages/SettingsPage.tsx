import { RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState } from '@/components/common/PageStates';
import { SelfTestPanel } from '@/components/selftest/SelfTestPanel';
import { useDashboard } from '@/context/DashboardContext';
import { ENVIRONMENTS } from '@/types';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-b py-3 text-sm last:border-0 sm:grid-cols-[200px_1fr] sm:gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** Status page: data source, backend, environments, execution policy, module source and self-tests.
 *  It contains no switch that could enable real execution. */
export default function SettingsPage() {
  const { mode, health, scan, error, refresh, loading } = useDashboard();
  const exec = health?.execution;

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Data source</CardTitle>
          <CardDescription>Where the Dashboard gets its data</CardDescription>
        </CardHeader>
        <CardContent>
          <dl>
            <Row label="Mode">
              {mode === 'mock' ? (
                <Badge variant="warning">Mock / Demo Mode (VITE_API_MODE=mock)</Badge>
              ) : (
                <Badge variant="info">API (dashboard/server)</Badge>
              )}
            </Row>
            <Row label="Backend">
              {mode === 'mock' ? (
                'Not connected'
              ) : error ? (
                <span className="text-red-700">Unavailable: {error}</span>
              ) : health ? (
                <span className="text-emerald-700">Connected · 127.0.0.1:4000 (this machine only)</span>
              ) : (
                'Checking…'
              )}
            </Row>
            <Row label="Real execution">
              <Badge variant={exec?.realExecutionEnabled ? 'success' : 'muted'}>
                {exec ? (exec.realExecutionEnabled ? 'Enabled' : 'Disabled') : 'Unknown'}
              </Badge>
              {exec && exec.realExecutionBlockers.length > 0 && (
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                  {exec.realExecutionBlockers.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              )}
              <p className="mt-1 text-xs text-muted-foreground">
                This is controlled by the backend code and cannot be changed from the Dashboard.
              </p>
            </Row>
            <Row label="Execution queue">
              {exec ? (
                <span className="text-xs">
                  Running: <span className="font-mono">{exec.queue.running ?? 'none'}</span> · Queued:{' '}
                  {exec.queue.queued.length} · Max concurrent: {exec.queue.maxConcurrent}
                </span>
              ) : (
                '—'
              )}
            </Row>
            <Row label="Run history file">{health ? <span className="font-mono text-xs">dashboard/{health.runStore}</span> : '—'}</Row>
          </dl>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void refresh()} disabled={loading}>
            <RefreshCw className={loading ? 'animate-spin' : undefined} />
            Reload status
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Environments</CardTitle>
          <CardDescription>Only QA is supported. No credentials or URLs are read by the Dashboard.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl>
            {ENVIRONMENTS.map((env) => {
              const s = health?.environments.find((e) => e.name === env);
              return (
                <Row key={env} label={env}>
                  {s ? (
                    <>
                      <div className="flex flex-wrap gap-1.5">
                        <Badge variant={s.supported ? 'info' : 'muted'}>{s.supported ? 'Supported' : 'Not supported'}</Badge>
                        {s.supported && (
                          <Badge variant={s.configured ? 'success' : 'warning'}>
                            {s.configured ? 'Configured' : 'Not configured'}
                          </Badge>
                        )}
                      </div>
                      {s.reason && <p className="mt-1 text-xs text-muted-foreground">{s.reason}</p>}
                    </>
                  ) : (
                    '—'
                  )}
                </Row>
              );
            })}
          </dl>
        </CardContent>
      </Card>

      <SelfTestPanel />

      <Card className="xl:col-span-2">
        <CardHeader>
          <CardTitle>Module source</CardTitle>
          <CardDescription>
            Modules are the files listed in dashboard/server/moduleRegistry.ts that exist and contain test() declarations
          </CardDescription>
        </CardHeader>
        <CardContent>
          {error && mode === 'api' ? (
            <ErrorState message={error} onRetry={() => void refresh()} />
          ) : !scan ? (
            <p className="text-sm text-muted-foreground">{mode === 'mock' ? 'Modules are not loaded in Mock mode.' : 'Loading…'}</p>
          ) : (
            <dl>
              <Row label="Playwright config">
                <span className="font-mono text-xs">{scan.configFile}</span>
              </Row>
              <Row label="Projects in config">
                <div className="flex flex-wrap gap-1">
                  {scan.configProjects.map((p) => (
                    <Badge key={p} variant="secondary" className="font-mono">
                      {p}
                    </Badge>
                  ))}
                </div>
              </Row>
              <Row label="Registered but hidden">
                {scan.hiddenRegistered.length === 0
                  ? 'None'
                  : scan.hiddenRegistered.map((h) => (
                      <p key={h.file} className="text-xs">
                        <span className="font-mono">{h.file}</span> — {h.reason}
                      </p>
                    ))}
              </Row>
              <Row label="Not shown as modules">
                {scan.unregistered.length === 0
                  ? 'None'
                  : scan.unregistered.map((u) => (
                      <p key={u.file} className="text-xs">
                        <span className="font-mono">{u.file}</span> ({u.testCount}) — {u.reason}
                      </p>
                    ))}
              </Row>
            </dl>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
