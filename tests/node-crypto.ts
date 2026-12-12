import { timingSafeEqual } from 'node:crypto';

// Node test processes do not expose the Workers Web Crypto extension.
if (!('timingSafeEqual' in crypto.subtle)) {
  Object.defineProperty(crypto.subtle, 'timingSafeEqual', { value: timingSafeEqual });
}
