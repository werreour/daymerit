import './styles/theme/index.js';
import { render } from 'preact';
import { AppShell } from './AppShell.js';
import { setupAppInteractions } from '../browser/ui/interactions.js';

setupAppInteractions();
const root = document.getElementById('app');
if (root) {
  render(<AppShell />, root);
}
