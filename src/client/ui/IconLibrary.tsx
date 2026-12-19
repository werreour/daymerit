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
      <symbol id="icon-telegram" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="11.5" fill="#229ed9" />
        <path
          fill="white"
          d="M5 11.6 18 6.5q1-.4.8.8l-2.1 10q-.2 1.2-1.3.6l-4.2-3.1q-.8-.6.1-1.4l4.4-4q.4-.5-.3-.2l-6.2 4.1q-.6.4-1.3.2L5 12.6q-1.3-.5 0-1Z"
        />
      </symbol>
      <symbol id="icon-whatsapp" viewBox="0 0 24 24">
        <path fill="#18ae60" d="M2 17a11 11 0 1 1 4.6 4.5L.5 23.3Z" />
        <path
          fill="white"
          d="M8.2 6.2h1q.5 0 .7.6l1.1 2.6q.2.5-.2 1l-.9 1q1.2 2.4 3.9 3.5l1.2-1.4q.3-.4.9-.1l2.4 1.1q.6.3.4 1.2c-.3 2-2.3 2.8-4.3 2.2-4.3-1.3-8-5.8-8-8.6 0-1.4 1-3.1 1.8-3.1Z"
        />
      </symbol>
      <symbol id="icon-discord" viewBox="0 0 24 24">
        <path
          fill="#5865f2"
          d="M5.2 4.7Q7.1 3.8 9 3.5l.6 1.3q2.4-.3 4.8 0l.6-1.3q2.1.3 4 1.3c3.1 4.6 4.3 8.5 4 12.6q-2.6 2-5.7 2.8l-1.2-1.9 1.9-1-.5-.4q-5.5 2.5-11 0l-.5.4 1.9 1-1.2 1.9Q3.5 19.4 1 17.4C.8 13 2 9.1 5.2 4.7Z"
        />
        <ellipse fill="white" cx="8.3" cy="12.2" rx="1.9" ry="2.2" />
        <ellipse fill="white" cx="15.7" cy="12.2" rx="1.9" ry="2.2" />
      </symbol>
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
