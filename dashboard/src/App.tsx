import { Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { DashboardProvider } from '@/context/DashboardContext';
import { AppLayout } from '@/components/layout/AppLayout';
import OverviewPage from '@/pages/OverviewPage';
import ModulesPage from '@/pages/ModulesPage';
import RunsPage from '@/pages/RunsPage';
import RunDetailPage from '@/pages/RunDetailPage';
import ResultsPage from '@/pages/ResultsPage';
import LogsPage from '@/pages/LogsPage';
import SettingsPage from '@/pages/SettingsPage';
import NotFoundPage from '@/pages/NotFoundPage';

export default function App() {
  return (
    <DashboardProvider>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<OverviewPage />} />
          <Route path="modules" element={<ModulesPage />} />
          <Route path="runs" element={<RunsPage />} />
          <Route path="runs/:runId" element={<RunDetailPage />} />
          <Route path="results" element={<ResultsPage />} />
          <Route path="logs" element={<LogsPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
      <Toaster position="bottom-right" richColors closeButton />
    </DashboardProvider>
  );
}
