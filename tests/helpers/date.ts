/**
 * EVN-292 用到的日期工具(均按本地时区处理,与页面显示一致)。
 */

/** "YYYY-MM-DD" -> 本地时区的 Date(避免 new Date('YYYY-MM-DD') 被当成 UTC) */
export function parseYmd(value: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) throw new Error(`Invalid date "${value}", expected YYYY-MM-DD`);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** Date -> "YYYY-MM-DD"(与 URL 参数 dateTime 格式一致) */
export function formatYmd(date: Date): string {
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${mm}-${dd}`;
}

/** 日期选择器中日期按钮的无障碍名称,如 "27 10月 2026"(已确认) */
export function pickerDayLabel(date: Date): string {
  return `${date.getDate()} ${date.getMonth() + 1}月 ${date.getFullYear()}`;
}

/** 选择日期后触发器显示的文字,如 "Tue, Oct 27"(已确认,英文缩写) */
export function triggerLabel(date: Date): string {
  const weekday = date.toLocaleDateString('en-US', { weekday: 'short' });
  const month = date.toLocaleDateString('en-US', { month: 'short' });
  return `${weekday}, ${month} ${date.getDate()}`;
}
