// Media queries need static values. Share these between Linaria and matchMedia.
export const MOBILE_WIDTH = 760;
export const MOBILE_MEDIA = `(max-width: ${MOBILE_WIDTH}px)`;
export const DESKTOP_MEDIA = `(min-width: ${MOBILE_WIDTH + 1}px)`;
export const NARROW_MEDIA = '(max-width: 420px)';
export const COMPACT_MEDIA = '(max-width: 380px)';
export const TABLET_MEDIA = '(max-width: 980px)';
