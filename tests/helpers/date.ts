/**
 * Date helpers used by EVN-292 (all in the local time zone, same as the page).
 */

/** "YYYY-MM-DD" -> Date in the local time zone (avoids new Date('YYYY-MM-DD') being read as UTC) */
export function parseYmd(value: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) throw new Error(`Invalid date "${value}", expected YYYY-MM-DD`);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** Date -> "YYYY-MM-DD" (same format as the URL parameter dateTime) */
export function formatYmd(date: Date): string {
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${mm}-${dd}`;
}

/** Accessible name of a day button in the date picker, e.g. "27 10月 2026" (confirmed) */
export function pickerDayLabel(date: Date): string {
  return `${date.getDate()} ${date.getMonth() + 1}月 ${date.getFullYear()}`;
}

/**
 * Regex source for a long date in either format of the ABO pages: "2027年2月22日月曜日" (QA since 2026-12-23) or
 * "Monday, February 22, 2027" (before).
 */
export function longDateSource(date: Date): string {
  const en = date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const ja = `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日${'日月火水木金土'[date.getDay()]}曜日`;
  return `(?:${ja}|${en})`;
}

/** Text of the trigger after choosing a date, e.g. "Tue, Oct 27" (confirmed, English abbreviations) */
export function triggerLabel(date: Date): string {
  const weekday = date.toLocaleDateString('en-US', { weekday: 'short' });
  const month = date.toLocaleDateString('en-US', { month: 'short' });
  return `${weekday}, ${month} ${date.getDate()}`;
}
