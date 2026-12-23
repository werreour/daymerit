export function MessengerSymbols({ monochrome = false }: { monochrome?: boolean }) {
  return (
    <>
      <symbol id="icon-telegram" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="11.5" fill={monochrome ? 'currentColor' : '#229ed9'} />
        <path
          fill={monochrome ? 'var(--icon-cutout)' : 'white'}
          d="M5 11.6 18 6.5q1-.4.8.8l-2.1 10q-.2 1.2-1.3.6l-4.2-3.1q-.8-.6.1-1.4l4.4-4q.4-.5-.3-.2l-6.2 4.1q-.6.4-1.3.2L5 12.6q-1.3-.5 0-1Z"
        />
      </symbol>
      <symbol id="icon-whatsapp" viewBox="0 0 24 24">
        <path
          fill={monochrome ? 'currentColor' : '#18ae60'}
          d="M2 17a11 11 0 1 1 4.6 4.5L.5 23.3Z"
        />
        <path
          fill={monochrome ? 'var(--icon-cutout)' : 'white'}
          d="M8.2 6.2h1q.5 0 .7.6l1.1 2.6q.2.5-.2 1l-.9 1q1.2 2.4 3.9 3.5l1.2-1.4q.3-.4.9-.1l2.4 1.1q.6.3.4 1.2c-.3 2-2.3 2.8-4.3 2.2-4.3-1.3-8-5.8-8-8.6 0-1.4 1-3.1 1.8-3.1Z"
        />
      </symbol>
      <symbol id="icon-discord" viewBox="0 0 24 24">
        <path
          fill={monochrome ? 'currentColor' : '#5865f2'}
          d="M5.2 4.7Q7.1 3.8 9 3.5l.6 1.3q2.4-.3 4.8 0l.6-1.3q2.1.3 4 1.3c3.1 4.6 4.3 8.5 4 12.6q-2.6 2-5.7 2.8l-1.2-1.9 1.9-1-.5-.4q-5.5 2.5-11 0l-.5.4 1.9 1-1.2 1.9Q3.5 19.4 1 17.4C.8 13 2 9.1 5.2 4.7Z"
        />
        <ellipse
          fill={monochrome ? 'var(--icon-cutout)' : 'white'}
          cx="8.3"
          cy="12.2"
          rx="1.9"
          ry="2.2"
        />
        <ellipse
          fill={monochrome ? 'var(--icon-cutout)' : 'white'}
          cx="15.7"
          cy="12.2"
          rx="1.9"
          ry="2.2"
        />
      </symbol>
    </>
  );
}
