import '../styles/theme/index.js';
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
void revealApp();
