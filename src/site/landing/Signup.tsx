import { signupIllustration } from '../../shared/landing-media.js';
import { appLink } from './app-link.js';
import { text } from './copy.js';
import { SignupSection, Channel } from './Signup.styles.js';
import { MarkedText, Swoosh } from './Typography.styles.js';

const methods = ['whatsapp', 'telegram', 'discord', 'email'] as const;

export function Signup() {
  const labels = {
    whatsapp: text('Open WhatsApp'),
    telegram: 'Telegram',
    discord: 'Discord',
    email: text('Email'),
  };
  return (
    <SignupSection id="signup" aria-labelledby="signup-title" tabIndex={-1}>
      <div class="wrap signup-layout">
        <img
          src={signupIllustration}
          width="1254"
          height="1254"
          alt=""
          loading="lazy"
          decoding="async"
        />
        <div class="signup-copy">
          <h2 id="signup-title">
            <MarkedText>
              {text('Signup title')}
              <Swoosh viewBox="0 0 350 22" preserveAspectRatio="none" aria-hidden="true">
                <path d="M1 14Q120 -5 297 5Q351 8 349 14Q343 17 310 15Q183 9 10 21Q-1 22 1 14Z" />
              </Swoosh>
            </MarkedText>
          </h2>
          <p>
            {text('Signup lead')} <span>{text('Signup note')}</span>
          </p>
          <div class="methods">
            {methods.map((method) => (
              <Channel
                key={method}
                data-signup={method}
                referrerPolicy="origin"
                href={`${appLink('/')}#signup=${method}`}
              >
                {method === 'email' ? (
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="2" y="4.5" width="20" height="15" rx="3" />
                    <path d="M3 6l9 7 9-7" />
                  </svg>
                ) : (
                  <svg class="brand-mark" aria-hidden="true">
                    <use href={`#icon-${method}`} />
                  </svg>
                )}
                {labels[method]}
                <svg class="arrow" aria-hidden="true">
                  <use href="#right" />
                </svg>
              </Channel>
            ))}
          </div>
        </div>
      </div>
    </SignupSection>
  );
}
