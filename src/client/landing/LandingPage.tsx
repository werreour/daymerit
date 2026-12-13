import { DOCS_SITE_URL, SUPPORT_EMAIL } from '../site.js';
import { useLayoutEffect, useState } from 'preact/hooks';
import { SOURCE_URL } from '../../shared/config.js';
import { brandMark, wordmark } from '../ui/controls.styles.js';
import { currentLanguage, text, type LandingKey } from './copy.js';
import { LanguagePicker } from './LanguagePicker.js';
import { ClipPlayer } from './ClipPlayer.js';
import { landingMedia } from '../../shared/landing-media.js';
import * as styles from './LandingPage.styles.js';

function Brand() {
  return (
    <a class={wordmark} href="/" aria-label="Daymerit">
      <img class={brandMark} src="/favicon.svg" width="23" height="23" alt="" aria-hidden="true" />
      Daymerit
    </a>
  );
}
function Arrow() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      aria-hidden="true"
    >
      <path d="M5 12h14m-5-5 5 5-5 5" />
    </svg>
  );
}
function GitHubMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      stroke-width="1.65"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M9 19c-4 1-4-2-6-2m12 4v-3.4a3 3 0 0 0-.8-2.3c2.7-.3 5.5-1.3 5.5-6A4.7 4.7 0 0 0 18.4 6a4.3 4.3 0 0 0-.1-3s-1-.3-3.4 1.3a11.8 11.8 0 0 0-6.2 0C6.3 2.7 5.3 3 5.3 3a4.3 4.3 0 0 0-.1 3A4.7 4.7 0 0 0 4 9.3c0 4.7 2.8 5.7 5.5 6A3 3 0 0 0 8.7 18V21" />
    </svg>
  );
}
function Header() {
  return (
    <header class={styles.header} id="top">
      <Brand />
      <div class={styles.headerControls}>
        <nav class={styles.sectionNavigation} aria-label={text('Page navigation')}>
          <a class={styles.desktopLink} href="#how-it-works">
            {text('How it works')}
          </a>
          <a class={styles.desktopLink} href="#use-cases">
            {text('Why use it')}
          </a>
        </nav>
        <a
          id="landing-source-link"
          class={styles.headerSourceLink}
          href={SOURCE_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={text('Source code')}
          title={text('Source code')}
        >
          <GitHubMark />
        </a>
        <LanguagePicker />
        <a class={styles.headerAction} href="/">
          {text('Open app')}
          <Arrow />
        </a>
      </div>
    </header>
  );
}
function Hero() {
  return (
    <section class={styles.hero} aria-labelledby="landing-title">
      <h1 id="landing-title">{text('Hero title')}</h1>
      <p class={styles.heroDescription}>{text('Hero description')}</p>
      <div class={styles.actions}>
        <a class={styles.primaryAction} href="/">
          {text('Start using Daymerit')}
          <Arrow />
        </a>
        <a class={styles.textAction} href="#how-it-works">
          {text('See how it works')}
          <span aria-hidden="true">{'\u00a0\u00a0↓'}</span>
        </a>
      </div>
      <p class={styles.signInNote}>{text('Sign-in note')}</p>
      <figure class={styles.productPreview}>
        <picture>
          <source
            media="(max-width: 600px)"
            srcSet={landingMedia.calendarMobile}
            width="410"
            height="720"
          />
          <img
            src={landingMedia.calendar}
            width="1180"
            height="690"
            alt={text('Calendar screenshot')}
            fetchPriority="high"
          />
        </picture>
        <figcaption>
          <span>{text('Preview label')}</span>
          {text('Preview caption')}
        </figcaption>
      </figure>
    </section>
  );
}
const steps: { title: LandingKey; description: LandingKey; example?: LandingKey }[] = [
  { title: 'Rules title', description: 'Rules description', example: 'Rule example' },
  { title: 'Log title', description: 'Log description', example: 'Message example' },
  { title: 'Review title', description: 'Review description' },
];
function Workflow() {
  return (
    <section class={styles.section} id="how-it-works" aria-labelledby="workflow-title">
      <h2 id="workflow-title">{text('Workflow title')}</h2>
      <p class={styles.workflowIntroduction}>{text('Workflow introduction')}</p>
      <ol class={styles.steps}>
        {steps.map((step, index) => (
          <li key={step.title}>
            <span class={styles.stepNumber} aria-hidden="true">
              {String(index + 1).padStart(2, '0')}
            </span>
            <div>
              <h3>{text(step.title)}</h3>
              <p>{text(step.description)}</p>
              {step.example && <blockquote>{text(step.example)}</blockquote>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
function StepPreview() {
  const [selected, select] = useState<'week' | 'detail'>('week');
  return (
    <section class={styles.demoSection} aria-labelledby="demo-title">
      <div>
        <p class={styles.eyebrow}>{text('Step demo label')}</p>
        <h2 id="demo-title">{text('Demo title')}</h2>
        <p>{text('Demo description')}</p>
        <div class={styles.demoChoices} role="group" aria-label={text('Step demo label')}>
          {(['week', 'detail'] as const).map((choice) => (
            <button
              key={choice}
              type="button"
              aria-pressed={selected === choice}
              onClick={() => {
                select(choice);
              }}
            >
              {text(choice === 'week' ? 'Try week' : 'Try detail')}
            </button>
          ))}
        </div>
        <p class={styles.demoNote}>
          <span>{text('Demo note')}</span>
          {currentLanguage.value !== 'en' && <span>{text('Demo language note')}</span>}
        </p>
      </div>
      <ClipPlayer
        key={selected}
        source={selected === 'week' ? landingMedia.week : landingMedia.detail}
        poster={selected === 'week' ? landingMedia.weekPoster : landingMedia.detailPoster}
        label={text(selected === 'week' ? 'Try week' : 'Try detail')}
      />
    </section>
  );
}
function UseCases() {
  const cases: { title: LandingKey; description: LandingKey }[] = [
    { title: 'Habits title', description: 'Habits description' },
    { title: 'Projects title', description: 'Projects description' },
    { title: 'Reflection title', description: 'Reflection description' },
  ];
  return (
    <section class={styles.section} id="use-cases" aria-labelledby="use-cases-title">
      <h2 id="use-cases-title">{text('Use cases title')}</h2>
      <div class={styles.useCases}>
        {cases.map((item) => (
          <article key={item.title}>
            <h3>{text(item.title)}</h3>
            <p>{text(item.description)}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
function Ownership() {
  return (
    <section class={styles.ownership}>
      <article class={styles.target}>
        <h2>{text('Target title')}</h2>
        <p>{text('Target description')}</p>
        <p class={styles.targetNote}>{text('Target note')}</p>
      </article>
      <article class={styles.control}>
        <h2>{text('Control title')}</h2>
        <p>{text('Control description')}</p>
        <p class={styles.targetNote}>{text('Control note')}</p>
        <a class={styles.textAction} href="/privacy">
          {text('Read privacy')}
          <span data-inline-arrow aria-hidden="true">
            {'\u00a0\u00a0→'}
          </span>
        </a>
      </article>
    </section>
  );
}
function FinalAction() {
  return (
    <section class={styles.final}>
      <h2>{text('Final title')}</h2>
      <p>{text('Final description')}</p>
      <a class={styles.primaryAction} href="/">
        {text('Get started')}
        <Arrow />
      </a>
    </section>
  );
}
function Footer() {
  return (
    <footer class={styles.footer}>
      <Brand />
      <nav aria-label={text('Footer navigation')}>
        <a href={SOURCE_URL}>{text('GitHub')}</a>
        <a href={DOCS_SITE_URL}>{text('Documentation')}</a>
        <a href="/privacy">{text('Privacy')}</a>
        <a href="/terms">{text('Terms')}</a>
        <a href={`mailto:${SUPPORT_EMAIL}`}>{text('Support')}</a>
      </nav>
      <a class={styles.backToTop} href="#top" aria-label={text('Back to top')}>
        ↑
      </a>
    </footer>
  );
}
export function LandingPage() {
  const language = currentLanguage.value;
  useLayoutEffect(() => {
    document.title = text('Page title');
    document.documentElement.lang = language;
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute('content', text('Page description'));
  }, [language]);
  return (
    <div class={styles.page}>
      <Header />
      <main>
        <Hero />
        <Workflow />
        <StepPreview />
        <UseCases />
        <Ownership />
        <FinalAction />
      </main>
      <Footer />
    </div>
  );
}
