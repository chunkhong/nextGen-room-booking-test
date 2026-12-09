import { useState } from 'react';
import { Outlet } from 'react-router-dom';
import { Info } from 'lucide-react';
import { useDashboard } from '@/context/DashboardContext';
import { Sidebar } from './Sidebar';
import { Header } from './Header';

export function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { mode } = useDashboard();

  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header onOpenSidebar={() => setSidebarOpen(true)} />
        {mode === 'mock' ? (
          <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs text-amber-800 sm:px-6">
            <Info className="h-3.5 w-3.5 shrink-0" />
            <span>
              <strong>Mock / Demo Mode:</strong> not connected to the backend. No data is shown (VITE_API_MODE=mock).
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2 border-b border-sky-200 bg-sky-50 px-4 py-1.5 text-xs text-sky-800 sm:px-6">
            <Info className="h-3.5 w-3.5 shrink-0" />
            <span>
              <strong>Real execution is disabled.</strong> Modules come from the real test files. Module runs are
              dry-runs only (no process, no QA / Preprod access). Self-tests run local fixtures only. No real test
              results exist yet.
            </span>
          </div>
        )}
        <main className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1400px] space-y-6 p-4 sm:p-6">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}

