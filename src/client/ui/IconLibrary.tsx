import { MessengerSymbols } from '../../browser/ui/MessengerSymbols.js';
import { icon, Sprite } from './controls.styles.js';

export function IconLibrary() {
  return (
    <Sprite xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <symbol id="icon-prev" viewBox="0 0 24 24">
        <path d="m15 6-6 6 6 6" />
      </symbol>
      <symbol id="icon-next" viewBox="0 0 24 24">
        <path d="m9 6 6 6-6 6" />
      </symbol>
      <symbol id="icon-settings-calendar" viewBox="0 0 24 24">
        <rect x="3" y="5" width="18" height="16" rx="3" />
        <path d="M7 3v4m10-4v4M3 10h18" />
      </symbol>
      <symbol id="icon-settings-target" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="5" />
        <circle cx="12" cy="12" r="1" />
      </symbol>
      <symbol id="icon-replay" viewBox="0 0 24 24">
        <path d="M3.5 8a9 9 0 1 1 0 8M3.5 3v5h5" />
        <path d="M10 8.5 16 12l-6 3.5z" fill="currentColor" stroke="none" />
      </symbol>
      <symbol id="icon-connections" viewBox="0 0 24 24">
        <path d="M12 22v-5" />
        <path d="M9 8V2" />
        <path d="M15 8V2" />
        <path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
      </symbol>
      <symbol id="icon-settings" viewBox="0 0 24 24">
        <path d="M9.7 3h4.6l.5 2.2 1.5.9 2.2-.7 2.3 4-1.6 1.5v1.8l1.6 1.5-2.3 4-2.2-.7-1.5.9-.5 2.2H9.7l-.5-2.2-1.5-.9-2.2.7-2.3-4 1.6-1.5v-1.8L3.2 9.4l2.3-4 2.2.7 1.5-.9L9.7 3Z" />
        <circle cx="12" cy="12" r="3" />
      </symbol>
      <symbol id="icon-globe" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z" />
      </symbol>
      <MessengerSymbols />
      <symbol id="icon-github" viewBox="0 0 24 24">
        <path d="M9 19c-4 1-4-2-6-2m12 4v-3.4a3 3 0 0 0-.8-2.3c2.7-.3 5.5-1.3 5.5-6A4.7 4.7 0 0 0 18.4 6a4.3 4.3 0 0 0-.1-3s-1-.3-3.4 1.3a11.8 11.8 0 0 0-6.2 0C6.3 2.7 5.3 3 5.3 3a4.3 4.3 0 0 0-.1 3A4.7 4.7 0 0 0 4 9.3c0 4.7 2.8 5.7 5.5 6A3 3 0 0 0 8.7 18V21" />
      </symbol>
      <symbol id="icon-down" viewBox="0 0 24 24">
        <path d="m6 9 6 6 6-6" />
      </symbol>
    </Sprite>
  );
}

type IconName =
  | 'prev'
  | 'next'
  | 'settings-calendar'
  | 'settings-target'
  | 'replay'
  | 'connections'
  | 'settings'
  | 'globe'
  | 'telegram'
  | 'whatsapp'
  | 'discord'
  | 'github'
  | 'down';

export function Icon({ name }: { name: IconName }) {
  return (
    <svg class={icon} aria-hidden="true">
      <use href={`#icon-${name}`} />
    </svg>
  );
}
