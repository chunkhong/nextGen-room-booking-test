/**
 * Data mode (decided by VITE_API_MODE at build / start time, never switched while running):
 *   - api  (default): only calls the real dashboard/server API; when the backend is unavailable an error is shown, never a fallback to mock.
 *   - mock: pure UI demo, no backend connection. All data is empty and the page is clearly marked "Mock / Demo Mode".
 *           It contains no invented modules, runs, results or logs.
 */
export type ApiMode = 'api' | 'mock';

export const API_MODE: ApiMode = import.meta.env.VITE_API_MODE === 'mock' ? 'mock' : 'api';
