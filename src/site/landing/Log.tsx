import { ChoiceGroup } from './ChoiceGroup.styles.js';
import { LogSection } from './Log.styles.js';
import { useState } from 'preact/hooks';
import { Actor } from './Actor.js';
import { text } from './copy.js';

// Selecting the same score again also restores a rule removed in the editor.
export type ReadingAward = Readonly<{ points: number }> | null;

interface LogProps {
  award: number | null;
  onAward: (points: number) => void;
}

const channels = {
  chat: { name: 'Log chat', help: 'Log chat help' },
  voice: { name: 'Log Siri', help: 'Log Siri help' },
  agent: { name: 'Log agent', help: 'Log agent help' },
} as const;

const replies = [
  [1, 'Log one'],
  [3, 'Log three'],
  [5, 'Log five'],
] as const;

function Invocation({ step }: { step: number }) {
  return (
    <div class="invocation">
      <span>{step}</span>
      {text('Log Siri command')}
    </div>
  );
}

function Conversation({ channel, award, onAward }: LogProps & { channel: keyof typeof channels }) {
  const spoken = channel === 'voice';
  const confirmation = award === null ? null : text('Log saved', { points: award });
  return (
    <div class={spoken ? 'messages voice pop' : 'messages pop'}>
      {spoken && <Invocation step={1} />}
      <div class="sent" id="entry">
        {text(channel === 'agent' ? 'Log agent entry' : 'Log entry')}
      </div>
      <div class="reply pop" id="receipt" aria-live="polite">
        {!spoken && confirmation ? confirmation : text('Log question')}
      </div>
      {spoken && <Invocation step={2} />}
      <div class="rewards" role="group" aria-label={text('Log reading points')}>
        {replies.map(([points, label]) => (
          <button
            type="button"
            key={points}
            data-award={points}
            aria-pressed={award === points}
            onClick={() => onAward(points)}
          >
            {spoken ? text(label) : `+${points}`}
          </button>
        ))}
        <span id="prompt" class="ink" hidden={spoken && !confirmation}>
          {confirmation ? <a href="#rules">{text('Log rules')}</a> : text('Log prompt')}
        </span>
      </div>
      {spoken && (
        <div id="voice-confirm" class="reply pop" aria-live="polite" hidden={!confirmation}>
          {confirmation}
        </div>
      )}
    </div>
  );
}

export function Log(props: LogProps) {
  const [channel, setChannel] = useState<keyof typeof channels>('chat');
  return (
    <LogSection id="start" aria-labelledby="start-title">
      <div class="wrap split">
        <div class="phone-scene">
          <Actor name="phone" label={text('Log phone')} />
          <svg class="doodle" viewBox="0 0 60 60" aria-hidden="true">
            <path d="m6 22 5-18m9 26 23-19M27 39l26-1" />
          </svg>
        </div>
        <div class="log">
          <h2 id="start-title">{text('Log title')}</h2>
          <p class="lead">{text('Log lead')}</p>
          <ChoiceGroup
            data-sliding-choice
            class="channels"
            role="group"
            aria-label={text('Log method')}
          >
            {(['chat', 'voice', 'agent'] as const).map((method) => (
              <button
                type="button"
                key={method}
                data-channel={method}
                aria-pressed={channel === method}
                onClick={() => setChannel(method)}
              >
                {text(channels[method].name)}
              </button>
            ))}
          </ChoiceGroup>
          <p id="method" aria-live="polite">
            {text(channels[channel].help)}
          </p>
          <Conversation {...props} channel={channel} key={channel} />
        </div>
      </div>
    </LogSection>
  );
}
