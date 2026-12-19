import type { CalendarFormat, WeekStart } from '../../../shared/calendar-format.js';

type Help = { messengerName: 'Telegram' | 'WhatsApp' | 'Discord' };
type Messenger = { continuingThread: boolean };
type System = Help &
  Messenger & {
    language: string;
    preferredLanguage: string;
    messenger: boolean;
    showHelp: boolean;
    discord: boolean;
    whatsapp: boolean;
    hasGuide: boolean;
    guide: string;
    guideVersion: number;
    target: string;
    timeZone: string | null;
    localNow: string;
    calendarFormat: CalendarFormat | undefined;
    weekStart: WeekStart;
    memory: string | null;
  };

export declare const prompts: {
  system: (args: System) => string;
  help: (args: Help) => string;
  messenger: (args: Messenger) => string;
  eventScoring: () => string;
  routing: () => string;
  summary: () => string;
  opening: () => string;
  confirmation: () => string;
  transcript: () => string;
  recap: () => string;
  missingReceipt: () => string;
  missingLookup: () => string;
};
