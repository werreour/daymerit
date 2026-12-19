import '../../browser/styles/theme/sizes.css';
import '../../browser/styles/theme/scrollbars.css';
import { initializeAppLinks } from './app-link.js';
import './landing.css';
import { hydrate } from 'preact';
import { revealDocument } from '../../browser/ui/reveal.js';
import { setupAppInteractions } from '../../browser/ui/interactions.js';
import { initializeLandingLanguage } from './copy.js';
import { LandingPage } from './LandingPage.js';

setupAppInteractions();
const root = document.getElementById('landing-root');
if (root) {
  hydrate(<LandingPage />, root);
}
initializeLandingLanguage();
initializeAppLinks();
void revealDocument();
