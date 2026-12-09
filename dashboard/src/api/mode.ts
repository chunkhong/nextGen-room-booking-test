/**
 * 数据模式 (构建 / 启动时由 VITE_API_MODE 决定, 运行中不会切换):
 *   - api  (默认): 只调用 dashboard/server 的真实接口; 后端不可用时显示错误, 绝不回退到 mock。
 *   - mock: 纯 UI 演示, 不连接后端。所有数据为空, 页面会明显标记 "Mock / Demo Mode"。
 *           不包含任何虚构的模块、运行记录、结果或日志。
 */
export type ApiMode = 'api' | 'mock';

export const API_MODE: ApiMode = import.meta.env.VITE_API_MODE === 'mock' ? 'mock' : 'api';
