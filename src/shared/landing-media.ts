// Sanitized fictional demo captures. Content hashes make the media immutable.
export const landingMedia = {
  calendar: '/landing-media/calendar-756e9a3cc85c419c.png',
  calendarMobile: '/landing-media/calendar-mobile-5a3b7f9b3d847af8.png',
  week: '/landing-media/week-6ac1f5e26e6612be.mp4',
  weekPoster: '/landing-media/week-1df65eff0d0067cd.png',
  detail: '/landing-media/detail-4341adbd0a54f0bc.mp4',
  detailPoster: '/landing-media/detail-045da9efe4572804.png',
} as const;

export const LANDING_IMAGES = [
  landingMedia.calendar,
  landingMedia.calendarMobile,
  landingMedia.weekPoster,
  landingMedia.detailPoster,
];
