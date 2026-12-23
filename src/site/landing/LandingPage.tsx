import { CallToAction, IconButton, SkipLink } from './Navigation.styles.js';
import { Eyebrow, MarkedText, Swoosh } from './Typography.styles.js';
import { HeroSection } from './Hero.styles.js';
import { InvitationSection } from './Invitation.styles.js';
import { FooterSection } from './Footer.styles.js';
import { RebalanceSection } from './Rebalance.styles.js';
import { Signup } from './Signup.js';
import { noticeLink } from './app-link.js';
import { useLayoutEffect, useState } from 'preact/hooks';
import { DOCS_SITE_URL, SUPPORT_EMAIL } from '../../browser/site.js';
import { SOURCE_URL } from '../../shared/config.js';
import { textLanguageTag } from '../../shared/i18n/languages.js';
import { currentLanguage, text } from './copy.js';
import { Actor, MotionContext, useLandingMotion } from './Actor.js';
import { Brand, Header } from './Header.js';
import { Symbols } from './Symbols.js';
import { Log, type ReadingAward } from './Log.js';
import { Life } from './Life.js';
import { Guide } from './Guide.js';
import { Priorities } from './Priorities.js';
import { Scale } from './Scale.js';
import { Week } from './Week.js';
import { Faq } from './Faq.js';
import { useSlidingChoices } from './useSlidingChoices.js';

function Hero() {
  const [first, second] = text('Hero title').split('\n');
  return (
    <HeroSection class="wrap" aria-labelledby="headline">
      <div class="intro">
        <Eyebrow>
          <svg aria-hidden="true">
            <use href="#clock" />
          </svg>
          {text('Hero time')}
        </Eyebrow>
        <h1 id="headline">
          {first}
          {'\n'}
          <br />
          <MarkedText>
            {second}
            <Swoosh viewBox="0 0 350 22" preserveAspectRatio="none" aria-hidden="true">
              <path d="M1 14Q120 -5 297 5Q351 8 349 14Q343 17 310 15Q183 9 10 21Q-1 22 1 14Z" />
            </Swoosh>
          </MarkedText>
        </h1>
        <p>{text('Hero description')}</p>
        <div class="actions">
          <CallToAction data-action="hero" href="#signup">
            {text('Start using Daymerit')}{' '}
            <svg aria-hidden="true">
              <use href="#down" />
            </svg>
          </CallToAction>
          <a class="more" href="#start">
            {text('How it works')}{' '}
            <svg aria-hidden="true">
              <use href="#down" />
            </svg>
          </a>
        </div>
      </div>
      <div class="portrait">
        <Actor name="chair" class="chair" label={text('Chair')} />
        <div class="caption ink">
          {text('Meet')}
          <svg viewBox="0 0 123 61" aria-hidden="true">
            <path d="M121 2C113 36 52 65 4 44m18-8L3 44l15 15" />
          </svg>
        </div>
      </div>
    </HeroSection>
  );
}

function Rebalance() {
  return (
    <RebalanceSection>
      <div class="wrap">
        <div>
          <div class="ink">{text('Mug note')}</div>
          <h2>{text('Mug title')}</h2>
          <p>{text('Mug story')}</p>
          <p>{text('Mug advice')}</p>
        </div>
        <div class="mug" aria-hidden="true">
          <Actor name="mug" />
          <svg viewBox="0 0 200 200">
            <path d="M134 6Q134 33 115 34Q135 34 134 61Q135 35 154 34Q135 33 134 6Z" />
            <path d="M160 4Q160 15 152 16Q160 16 160 27Q161 16 168 16Q161 15 160 4Z" />
            <path d="M20 111Q20 127 8 128Q20 128 20 145Q21 128 34 128Q21 127 20 111Z" />
          </svg>
          <div class="ink">+5</div>
        </div>
      </div>
    </RebalanceSection>
  );
}

function Invitation() {
  return (
    <InvitationSection aria-labelledby="finish-title">
      <div class="wrap split">
        <div>
          <h2 id="finish-title">{text('Final title')}</h2>
          <CallToAction data-action="bottom" href="#signup">
            {text('Get started')}{' '}
            <svg aria-hidden="true">
              <use href="#right" />
            </svg>
          </CallToAction>
          <p>{text('Sign in note')}</p>
        </div>
        <Actor name="peek" class="peek" label={text('Peek')} />
      </div>
    </InvitationSection>
  );
}

function Footer() {
  return (
    <FooterSection>
      <div class="wrap">
        <Brand />
        <div class="links">
          <a href={DOCS_SITE_URL}>{text('Documentation')}</a>
          <a href={SOURCE_URL}>{text('GitHub')}</a>
          <a href={`mailto:${SUPPORT_EMAIL}`}>{text('Support')}</a>
          <span class="legal-links">
            <a href={noticeLink('/privacy')}>{text('Read privacy')}</a>
            <a href={noticeLink('/terms')}>{text('Terms')}</a>
          </span>
        </div>
        <IconButton as="a" href="#top" aria-label={text('Top')}>
          <svg aria-hidden="true">
            <use href="#down" />
          </svg>
        </IconButton>
      </div>
    </FooterSection>
  );
}

export function LandingPage() {
  const language = currentLanguage.value;
  const [award, setAward] = useState<ReadingAward>(null);
  const [running, toggle] = useLandingMotion();
  useLayoutEffect(() => {
    document.title = text('Page title');
    document.documentElement.lang = textLanguageTag(language);
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute('content', text('Page description'));
  }, [language]);
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('paused', !running);
  }, [running]);
  useSlidingChoices();
  return (
    <MotionContext.Provider value={running}>
      <Symbols />
      <SkipLink href="#main">{text('Skip')}</SkipLink>
      <Header running={running} toggle={toggle} />
      <main id="main">
        <Hero />
        <Signup />
        <Log award={award?.points ?? null} onAward={(points) => setAward({ points })} />
        <Life />
        <Guide award={award} />
        <Priorities award={award} />
        <Scale />
        <Week />
        <Rebalance />
        <Faq />
        <Invitation />
      </main>
      <Footer />
    </MotionContext.Provider>
  );
}
