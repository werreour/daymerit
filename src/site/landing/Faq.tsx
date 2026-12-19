import { FaqSection } from './Faq.styles.js';
import { appLink, noticeLink } from './app-link.js';
import { useContext, useLayoutEffect, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { SOURCE_URL } from '../../shared/config.js';
import { DOCS_SITE_URL } from '../../browser/site.js';
import { text, type LandingKey } from './copy.js';
import { MotionContext } from './Actor.js';

// Only the words inside brackets are linked. The destination always comes from code.
function Paragraph({ id, href }: { id: LandingKey; href?: string }) {
  const copy = text(id);
  const start = copy.indexOf('[');
  const end = copy.indexOf(']', start + 1);
  if (start < 0 || end < 0) {
    return <p>{copy}</p>;
  }
  const label = copy.slice(start + 1, end);
  return (
    <p>
      {copy.slice(0, start)}
      {href ? <a href={href}>{label}</a> : <strong>{label}</strong>}
      {copy.slice(end + 1)}
    </p>
  );
}

// Preserve native disclosure behavior without JS. Reverse in place on a second click.
function Question({ title, children }: { title: LandingKey; children: ComponentChildren }) {
  const running = useContext(MotionContext);
  const panel = useRef<HTMLDivElement>(null);
  const transition = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    if (!running) {
      transition.current?.finish();
    }
  }, [running]);
  return (
    <details>
      <summary
        onClick={(event) => {
          const answer = panel.current;
          const item = event.currentTarget.closest('details');
          if (!running || !answer?.animate || !item || event.defaultPrevented) {
            return;
          }
          event.preventDefault();
          const active = transition.current;
          if (active) {
            item.classList.toggle('closing');
            active.reverse();
            return;
          }
          const opening = !item.open;
          item.open = true;
          item.classList.toggle('closing', !opening);
          item.classList.add('moving');
          const full = {
            height: `${answer.getBoundingClientRect().height}px`,
            opacity: 1,
            transform: 'translateY(0)',
          };
          const folded = { height: '0px', opacity: 0, transform: 'translateY(-5px)' };
          const motion = answer.animate(opening ? [folded, full] : [full, folded], {
            duration: opening ? 325 : 250,
            easing: 'cubic-bezier(.27,.75,.22,1)',
            fill: 'both',
          });
          transition.current = motion;
          motion.onfinish = () => {
            item.open = !item.classList.contains('closing');
            item.classList.remove('moving', 'closing');
            transition.current = null;
            motion.cancel();
          };
        }}
      >
        {text(title)}
      </summary>
      <div class="faq-answer" ref={panel}>
        {children}
      </div>
    </details>
  );
}

export function Faq() {
  const guide = new URL('self-hosting/quickstart/', DOCS_SITE_URL).href;
  return (
    <FaqSection class="wrap section split" id="faq" aria-labelledby="faq-title">
      <h2 id="faq-title">{text('FAQ')}</h2>
      <div>
        <Question title="Install question">
          <Paragraph id="Install answer" href={appLink('/connections')} />
        </Question>
        <Question title="New question">
          <Paragraph id="New answer" href={appLink('/rubric')} />
        </Question>
        <Question title="Range question">
          <Paragraph id="Range answer" />
        </Question>
        <Question title="Month question">
          <Paragraph id="Month answer" />
        </Question>
        <Question title="Yesterday question">
          <Paragraph id="Yesterday answer" />
        </Question>
        <Question title="Safety question">
          <Paragraph id="Safety hosting" />
          <Paragraph id="Safety records" />
          <Paragraph id="Safety stats" href={noticeLink('/privacy')} />
        </Question>
        <Question title="Inspect question">
          <Paragraph id="Inspect code" href={SOURCE_URL} />
          <Paragraph id="Inspect host" href={guide} />
        </Question>
        <Question title="Export question">
          <Paragraph id="Export answer" href={appLink('/connections')} />
        </Question>
      </div>
    </FaqSection>
  );
}
