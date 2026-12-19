import { initializeTheme, previewTheme } from '../browser/theme/theme.js';

initializeTheme();

// Keep the theme handed off from the app on static notice pages, without
// changing the visitor's stored preference or carrying any other parameters.
if (location.pathname === '/terms' || location.pathname === '/privacy') {
  const theme = previewTheme();
  if (theme) {
    document.addEventListener('DOMContentLoaded', () => {
      for (const link of document.links) {
        if (link.origin === location.origin || link.matches('.brand, .back-link')) {
          const url = new URL(link.href);
          url.searchParams.set('theme', theme);
          link.href = url.href;
        }
      }
    });
  }
}
