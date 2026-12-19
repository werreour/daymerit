import * as z from 'zod';

export const calendarFormatSchema = z.strictObject({
  date: z.enum(['dmy', 'mdy', 'ymd']),
  time: z.enum(['12h', '24h']),
  weekStart: z.enum(['monday', 'sunday']),
});

export type CalendarFormat = z.infer<typeof calendarFormatSchema>;
export type WeekStart = CalendarFormat['weekStart'];

export const europeanFormat: CalendarFormat = { date: 'dmy', time: '24h', weekStart: 'monday' };

export function clockTime(value: string, format: CalendarFormat['time']) {
  if (format === '24h') {
    return value;
  }
  const hour = Number(value.slice(0, 2));
  return `${hour % 12 || 12}:${value.slice(3, 5)} ${hour < 12 ? 'AM' : 'PM'}`;
}
