import '../styles/theme/scrollbars.css';
import { landingVisit } from '../campaign.js';
import './landing.css';
import { hydrate } from 'preact';
import { revealApp } from '../boot.js';
import { setupAppInteractions } from '../ui/interactions.js';
import { initializeLandingLanguage } from './copy.js';
import { LandingPage } from './LandingPage.js';

setupAppInteractions();
const root = document.getElementById('landing-root');
if (root) {
  hydrate(<LandingPage />, root);
}
initializeLandingLanguage();
landingVisit();
// Show the fallback font if the first visit is on a slow connection.
const fontDeadline = new Promise<void>((resolve) => setTimeout(resolve, 300));
void revealApp(Promise.race([document.fonts.ready, fontDeadline]));
