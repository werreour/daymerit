import { iconLibrary } from './controls.styles.js';

export function IconLibrary() {
  return (
    <svg class={iconLibrary} xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <symbol id="icon-prev" viewBox="0 0 24 24">
        <path d="m15 6-6 6 6 6" />
      </symbol>
      <symbol id="icon-next" viewBox="0 0 24 24">
        <path d="m9 6 6 6-6 6" />
      </symbol>
      <symbol id="icon-settings" viewBox="0 0 24 24">
        <path d="M9.7 3h4.6l.5 2.2 1.5.9 2.2-.7 2.3 4-1.6 1.5v1.8l1.6 1.5-2.3 4-2.2-.7-1.5.9-.5 2.2H9.7l-.5-2.2-1.5-.9-2.2.7-2.3-4 1.6-1.5v-1.8L3.2 9.4l2.3-4 2.2.7 1.5-.9L9.7 3Z" />
        <circle cx="12" cy="12" r="3" />
      </symbol>
      <symbol id="icon-down" viewBox="0 0 24 24">
        <path d="m6 9 6 6 6-6" />
      </symbol>
    </svg>
  );
}
