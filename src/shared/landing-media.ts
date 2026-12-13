// Transparent loops and matching fallback frames from the Daymerit scenes.
export const landingMedia = {
  chair: {
    poster: '/landing-media/chair-a9d22c14dc9a1a74.webp',
    source: '/landing-media/chair-ee625d770bb99908.webm',
    width: 800,
    height: 864,
  },
  phone: {
    poster: '/landing-media/phone-b0929dca7ef6536a.webp',
    source: '/landing-media/phone-d2be2ce5be70d804.webm',
    width: 800,
    height: 800,
  },
  study: {
    poster: '/landing-media/study-a8528b1d3dbb3471.webp',
    source: '/landing-media/study-4c97ca0d71b34d4c.webm',
    width: 800,
    height: 800,
  },
  job: {
    poster: '/landing-media/job-044058f9d40c2a44.webp',
    source: '/landing-media/job-853ee0b5035a2863.webm',
    width: 800,
    height: 800,
  },
  family: {
    poster: '/landing-media/family-27ca4a52a9890160.webp',
    source: '/landing-media/family-aa66e1aea800a2be.webm',
    width: 800,
    height: 800,
  },
  hoop: {
    poster: '/landing-media/hoop-0a10aa031c05475b.webp',
    source: '/landing-media/hoop-ef8d0e5fed8f1246.webm',
    width: 720,
    height: 720,
  },
  mug: {
    poster: '/landing-media/mug-4beffce359449d13.webp',
    source: '/landing-media/mug-4aca8fd3a609fc9a.webm',
    width: 640,
    height: 640,
  },
  peek: {
    poster: '/landing-media/peek-e05b91aaa655c6d1.webp',
    source: '/landing-media/peek-a38c4e29ae1060eb.webm',
    width: 640,
    height: 640,
  },
} as const;

export const LANDING_IMAGES = Object.values(landingMedia).map((scene) => scene.poster);
