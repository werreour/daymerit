import { useEffect, useRef, useState } from 'preact/hooks';
import { useTheme } from '../theme/useTheme.js';
import { SOURCE_URL } from '../../shared/config.js';
import { text } from './copy.js';
import { LanguagePicker } from './LanguagePicker.js';
import { GitHubMark } from './Symbols.js';

export function Brand() {
  return (
    <a class="brand" href="/">
      <img src="/favicon.svg" width="44" height="44" alt="" />
      Daymerit
    </a>
  );
}

function Navigation({ open, close }: { open: boolean; close: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open) {
      ref.current?.querySelector('a')?.focus({ preventScroll: true });
    }
  }, [open]);
  return (
    <nav
      id="nav"
      ref={ref}
      class={open ? 'expanded' : ''}
      aria-label={text('Page navigation')}
      onClick={close}
    >
      <a href="#start">{text('Nav log')}</a>
      <a href="#life">{text('Nav score')}</a>
      <a href="#rules">{text('Nav rules')}</a>
      <a href="#week">{text('Nav week')}</a>
      <a href="#faq">{text('Nav faq')}</a>
      <a class="compact-login" href="/">
        {text('Sign in')}
      </a>
    </nav>
  );
}

function MotionControl({ running, toggle }: { running: boolean; toggle: () => void }) {
  const label = text(running ? 'Pause' : 'Play');
  return (
    <button class="icon" id="animation" aria-label={label} title={label} onClick={toggle}>
      <svg class="pause" aria-hidden="true" viewBox="0 0 24 24">
        <path d="M8 5v14m8-14v14" stroke-width="3" />
      </svg>
      <svg class="play" aria-hidden="true" viewBox="0 0 24 24">
        <path d="M7 4L20 12 7 20Z" />
      </svg>
    </button>
  );
}

function ThemeControl() {
  const { dark, choose } = useTheme('landing');
  return (
    <button
      class="icon"
      id="theme"
      aria-pressed={dark}
      aria-label={text('Dark mode')}
      title={text('Dark mode')}
      onClick={() => choose(dark ? 'light' : 'dark')}
    >
      <svg class="night" aria-hidden="true">
        <use href="#moon" />
      </svg>
      <svg class="day" aria-hidden="true">
        <use href="#sun" />
      </svg>
    </button>
  );
}

export function Header({ running, toggle }: { running: boolean; toggle: () => void }) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) {
      return;
    }
    const close = (e: Event) => {
      if (e.target instanceof Element && !e.target.closest('#nav, #menu')) {
        setOpen(false);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        menu.current?.focus();
      }
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return (
    <header class="wrap" id="top">
      <Brand />
      <Navigation open={open} close={() => setOpen(false)} />
      <div class="tools">
        <a
          id="landing-source-link"
          class="icon"
          href={SOURCE_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={text('Source code')}
          title={text('Source code')}
        >
          <GitHubMark />
        </a>
        <LanguagePicker />
        <MotionControl running={running} toggle={toggle} />
        <ThemeControl />
        <a class="login" href="/">
          {text('Sign in')}{' '}
          <svg aria-hidden="true">
            <use href="#right" />
          </svg>
        </a>
        <button
          ref={menu}
          class="icon"
          id="menu"
          aria-label={text('Menu')}
          aria-controls="nav"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 8h18M3 16h18" />
          </svg>
        </button>
      </div>
    </header>
  );
}
