import { useState } from 'preact/hooks';
import type { CampaignStep } from '../../shared/campaign.js';
import type { ServiceStats } from '../../shared/stats.js';
import { DataList, Heading } from './controls.styles.js';
import { EngagementPanel, Groups } from './Engagement.styles.js';
import { Basis, Rank, ShareValue } from './Share.styles.js';
import { Meter, share } from './Share.js';

const groups = [
  [
    'Page activity',
    [
      ['engaged', 'Scrolled or clicked'],
      ['scroll', 'Any scroll'],
      ['depth25', 'Reached 25%'],
      ['depth50', 'Reached 50%'],
      ['depth75', 'Reached 75%'],
      ['depth90', 'Reached 90%'],
      ['click', 'Any link or button'],
    ],
  ],
  [
    'Landing controls',
    [
      ['hero', 'Try it out · top'],
      ['how', 'How it works'],
      ['nav', 'Section navigation'],
      ['demo', 'Interactive demo'],
      ['faq', 'FAQ question'],
      ['signIn', 'Sign in'],
      ['bottom', 'Get started · bottom'],
    ],
  ],
  [
    'Registration',
    [
      ['openApp', 'App link clicked'],
      ['auth', 'Sign-in form shown'],
      ['started', 'Sign-in or signup started'],
      ['contacted', 'Chat response received'],
      ['approved', 'Sign-in approved in chat'],
      ['agreement', 'Terms shown after chat'],
      ['signup', 'New account'],
    ],
  ],
] as const satisfies readonly [string, readonly [CampaignStep, string][]][];

type Props = Pick<ServiceStats, 'campaigns'>;
export function Engagement({ campaigns }: Props) {
  const [choice, setChoice] = useState('');
  const measured = campaigns.filter((row) => row.steps?.landing);
  const current = measured.find((row) => row.tag === choice) ?? measured[0];
  const steps = current?.steps;
  if (!current || !steps?.landing) {
    return null;
  }
  const total = steps.landing;
  return (
    <EngagementPanel>
      <Heading>
        <h2>Landing engagement</h2>
        <select
          aria-label="Campaign for engagement"
          value={current.tag}
          onChange={(event) => setChoice(event.currentTarget.value)}
        >
          {measured.map((row) => (
            <option key={row.tag} value={row.tag}>
              {row.tag}
            </option>
          ))}
        </select>
      </Heading>
      <Basis>
        {total} measured {total === 1 ? 'visit' : 'visits'} · {total - (steps.engaged ?? 0)} without
        a recorded scroll or click · {steps.visible10 ?? 0} visible for 10s
      </Basis>
      <Groups>
        {groups.map(([label, rows]) => (
          <div key={label}>
            <h3>{label}</h3>
            <DataList>
              {rows.map(([key, name]) => {
                const value = steps[key] ?? 0;
                return (
                  <Rank key={key}>
                    <dt>{name}</dt>
                    <dd>
                      {value}
                      <ShareValue>{share(value, total)}</ShareValue>
                    </dd>
                    <Meter value={value} total={total} />
                  </Rank>
                );
              })}
            </DataList>
          </div>
        ))}
      </Groups>
      <h3>Sign-in and signup methods</h3>
      <Basis>
        WhatsApp · {steps.whatsappClick ?? 0} clicked · {steps.whatsapp ?? 0} started ·{' '}
        {steps.whatsappContact ?? 0} sent the message · {steps.whatsappApproval ?? 0} approved ·{' '}
        {steps.whatsappError ?? 0} {steps.whatsappError === 1 ? 'setup error' : 'setup errors'}
      </Basis>
      <Basis>
        Telegram · {steps.telegram ?? 0} started &nbsp; Discord · {steps.discord ?? 0} started
        &nbsp; Email · {steps.registerForm ?? 0} opened registration · {steps.email ?? 0} requested
        verification
      </Basis>
      <Basis>
        Each action counts once per measured landing visit, including repeat visitors. Percentages
        use these visits, excluding older unmeasured views. Scroll depth includes navigation jumps.
        Methods can overlap. Only new accounts count as signups.
      </Basis>
    </EngagementPanel>
  );
}
