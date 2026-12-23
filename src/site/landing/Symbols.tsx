import { MessengerSymbols } from '../../browser/ui/MessengerSymbols.js';
import { SymbolLibrary } from './Typography.styles.js';
export function Symbols() {
  return (
    <SymbolLibrary aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
      <MessengerSymbols monochrome />
      <symbol id="right" viewBox="0 0 24 24">
        <path d="M4 12h16m-7-7 7 7-7 7" />
      </symbol>
      <symbol id="clock" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="9.5" />
        <path d="M12 6v6l4 2" />
      </symbol>
      <symbol id="tick" viewBox="0 0 24 24">
        <path d="m4 12 5 5L20 6" />
      </symbol>
      <symbol id="book" viewBox="0 0 24 24">
        <path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14" />
      </symbol>
      <symbol id="bag" viewBox="0 0 24 24">
        <rect x="2" y="7" width="20" height="14" rx="3" />
        <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M2 12q10 4 20 0M12 13v3" />
      </symbol>
      <symbol id="moon" viewBox="0 0 24 24">
        <path d="M21 13.2A9.1 9.1 0 0 1 10.8 3 9.1 9.1 0 1 0 21 13.2Z" />
      </symbol>
      <symbol id="sun" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="4.3" />
        <path d="M12 1v2m0 18v2M1 12h2m18 0h2M4.2 4.2l1.5 1.5m12.6 12.6 1.5 1.5M4.2 19.8l1.5-1.5M18.3 5.7l1.5-1.5" />
      </symbol>
      <symbol id="cal" viewBox="0 0 24 24">
        <rect x="3" y="5" width="18" height="16" rx="3" />
        <path d="M3 10h18M8 3v4m8-4v4M8 14h.1m3.9 0h.1m3.9 0h.1M8 17h.1m3.9 0h.1" />
      </symbol>
      <symbol id="down" viewBox="0 0 24 24">
        <path d="M12 4v16m-7-7 7 7 7-7" />
      </symbol>
      <symbol id="chat" viewBox="0 0 24 24">
        <path d="M12 3a9 8.5 0 0 0-8.2 12l-1.3 5.7 5.8-1.5A9 8.5 0 1 0 12 3Z" />
        <path d="M8 11h.1m3.9 0h.1m3.9 0h.1" stroke-width="2.6" />
      </symbol>
    </SymbolLibrary>
  );
}
export function GitHubMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      stroke-width="1.65"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M9 19c-4 1-4-2-6-2m12 4v-3.4a3 3 0 0 0-.8-2.3c2.7-.3 5.5-1.3 5.5-6A4.7 4.7 0 0 0 18.4 6a4.3 4.3 0 0 0-.1-3s-1-.3-3.4 1.3a11.8 11.8 0 0 0-6.2 0C6.3 2.7 5.3 3 5.3 3a4.3 4.3 0 0 0-.1 3A4.7 4.7 0 0 0 4 9.3c0 4.7 2.8 5.7 5.5 6A3 3 0 0 0 8.7 18V21" />
    </svg>
  );
}
