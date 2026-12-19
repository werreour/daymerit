import { sql } from 'drizzle-orm';
import { customType } from 'drizzle-orm/sqlite-core';
// The public calendar and profile contracts use UTC text. Keep the physical
// type numeric and format only when materializing those rows.
const utcText = customType<{ data: string; driverData: number }>({
  dataType() {
    return 'integer';
  },
  fromDriver(ms) {
    return new Date(ms)
      .toISOString()
      .replace('T', ' ')
      .replace(/(?:\.000)?Z$/, '');
  },
  toDriver(value) {
    return Date.parse(`${value.replace(' ', 'T').replace(/Z$/, '')}Z`);
  },
});
export const databaseNow = sql<number>`CAST(round(unixepoch('subsec')*1000) AS INTEGER)`;
export const createdAt = () => utcText().notNull().default(databaseNow);
