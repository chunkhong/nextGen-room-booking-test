import { FileText, FlaskConical, LayoutDashboard, ListChecks, PlayCircle, Settings, type LucideIcon } from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  description: string;
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard Overview', icon: LayoutDashboard, description: 'Test health at a glance' },
  { to: '/modules', label: 'Test Modules', icon: FlaskConical, description: 'Select and run Playwright spec files' },
  { to: '/runs', label: 'Test Runs', icon: PlayCircle, description: 'Queued, running and finished runs' },
  { to: '/results', label: 'Test Results', icon: ListChecks, description: 'Per-test-case results of a run' },
  { to: '/logs', label: 'Execution Logs', icon: FileText, description: 'Live log output for troubleshooting' },
  { to: '/settings', label: 'Settings', icon: Settings, description: 'Backend, environment and data-source status' },
];

/** 根据路径找到当前页面标题,/runs/RUN-1001 也匹配 /runs */
export function findNavItem(pathname: string): NavItem {
  if (pathname === '/') return NAV_ITEMS[0];
  return NAV_ITEMS.find((n) => n.to !== '/' && pathname.startsWith(n.to)) ?? NAV_ITEMS[0];
}
