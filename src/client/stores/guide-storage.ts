export const DISMISSED_STORAGE_KEY = 'ritm-first-day-dismissed';
export const TOUR_SEEN_STORAGE_KEY = 'ritm-first-day-tour-seen';

export function clearGuideStorage() {
  try {
    localStorage.removeItem(DISMISSED_STORAGE_KEY);
    localStorage.removeItem(TOUR_SEEN_STORAGE_KEY);
  } catch {
    // Local storage may be unavailable.
  }
}
