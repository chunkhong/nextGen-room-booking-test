import { useLocation, useNavigate } from 'react-router-dom';
import { LogOut, Menu, RefreshCw, Settings, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SourceBadge } from '@/components/common/SourceBadge';
import { useDashboard } from '@/context/DashboardContext';
import { ENVIRONMENTS, SUPPORTED_ENVIRONMENT, type Environment } from '@/types';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { findNavItem } from './nav';

const ENV_DOT: Record<Environment, string> = {
  QA: 'bg-sky-500',
  Preprod: 'bg-violet-500',
};

export function Header({ onOpenSidebar }: { onOpenSidebar: () => void }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { environment, setEnvironment, refresh, loading, mode, health, live } = useDashboard();
  const nav = findNavItem(pathname);
  const envStatus = health?.environments.find((e) => e.name === environment);
  const envLabel = mode === 'mock' ? 'Demo' : !health ? 'Unknown' : envStatus?.configured ? 'Configured' : 'Not configured';
  const realEnabled = health?.execution.realExecutionEnabled === true;

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b bg-white/95 px-4 backdrop-blur sm:px-6">
      <Button variant="ghost" size="icon" className="lg:hidden" onClick={onOpenSidebar} aria-label="Open navigation">
        <Menu />
      </Button>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h1 className="truncate text-lg font-semibold tracking-tight">{nav.label}</h1>
          {mode === 'mock' ? (
            <SourceBadge source="mock" className="hidden sm:inline-flex" />
          ) : (
            <span
              className={cn(
                'hidden rounded-md border px-2 py-0.5 text-xs font-medium sm:inline-flex',
                realEnabled ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-100 text-slate-600',
              )}
              title={health?.execution.realExecutionBlockers.join('\n')}
            >
              Real execution: {realEnabled ? 'enabled' : 'disabled'}
            </span>
          )}
          {live && (
            <span className="hidden items-center gap-1.5 text-xs font-medium text-sky-700 sm:inline-flex">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-sky-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-sky-500" />
              </span>
              Auto-refreshing
            </span>
          )}
        </div>
        <p className="hidden truncate text-xs text-muted-foreground md:block">{nav.description}</p>
      </div>

      <div className="flex items-center gap-2">
        <Select value={environment} onValueChange={(v) => setEnvironment(v as Environment)}>
          <SelectTrigger
            className="h-9 w-[200px]"
            aria-label="Test environment"
            title={envStatus?.reason ?? undefined}
          >
            <span className="flex items-center gap-2">
              <span className={cn('h-2 w-2 rounded-full', ENV_DOT[environment])} />
              <SelectValue />
              <span
                className={cn(
                  'rounded px-1.5 text-[11px] font-medium',
                  envStatus?.configured ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700',
                )}
              >
                {envLabel}
              </span>
            </span>
          </SelectTrigger>
          <SelectContent align="end">
            {ENVIRONMENTS.map((env) => {
              const supported = env === SUPPORTED_ENVIRONMENT;
              return (
                <SelectItem key={env} value={env} disabled={!supported}>
                  {env}
                  {!supported && <span className="ml-2 text-xs text-muted-foreground">Not supported</span>}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>

        <Button
          variant="outline"
          size="icon"
          onClick={() => void refresh()}
          disabled={loading}
          aria-label="Refresh"
          title="Refresh"
        >
          <RefreshCw className={cn(loading && 'animate-spin')} />
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              className="flex h-9 items-center gap-2 rounded-md px-1.5 hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="User menu"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-800 text-xs font-semibold text-white">
                QA
              </span>
              <span className="hidden text-sm font-medium xl:inline">qa.user</span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuLabel>
              <p>qa.user</p>
              <p className="text-xs font-normal text-muted-foreground">QA Engineer (demo account)</p>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => toast.info('Profile is not available in the UI prototype')}>
              <User /> Profile
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => navigate('/settings')}>
              <Settings /> Settings
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => toast.info('Sign out is not available in the UI prototype')}>
              <LogOut /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
