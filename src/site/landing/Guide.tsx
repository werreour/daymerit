import { CallToAction } from './Navigation.styles.js';
import { ChoiceGroup } from './ChoiceGroup.styles.js';
import { GuideSection } from './Guide.styles.js';
import { useContext, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ReadingAward } from './Log.js';
import { MotionContext } from './Actor.js';
import { text, type LandingKey } from './copy.js';

const examples = {
  simple: 'Guide sample simple',
  complex: 'Guide sample complex',
} as const;
type Example = keyof typeof examples | 'own';
type Rule = { id: number } & ({ key: LandingKey } | { content: string });
type Feedback = { message: LandingKey; highlight?: number };
const reading: Rule = { id: 1, key: 'Guide reading' };
const initialRules: Rule[] = [reading, { id: 2, key: 'Guide work' }, { id: 3, key: 'Guide sleep' }];

function ruleText(rule: Rule, award: ReadingAward) {
  return 'content' in rule ? rule.content : text(rule.key, { points: award?.points ?? 3 });
}

function useDocument(award: ReadingAward) {
  const [rules, setRules] = useState(initialRules);
  const [editing, setEditing] = useState<{ rule: Rule; value?: string } | null>(null);
  const [feedback, notify] = useState<Feedback>({ message: 'Guide initial' });
  const [removed, setRemoved] = useState<{ rule: Rule; index: number } | null>(null);
  const nextId = useRef(4);
  const field = useRef<HTMLTextAreaElement>(null);
  const previous = useRef(award);
  useLayoutEffect(() => {
    if (previous.current === award) {
      return;
    }
    previous.current = award;
    if (editing?.rule.id === reading.id) {
      return;
    }
    if (!rules.some((rule) => rule.id === reading.id)) {
      setRules([reading, ...rules]);
      if (removed) {
        setRemoved(
          removed.rule.id === reading.id ? null : { ...removed, index: removed.index + 1 },
        );
      }
    }
    notify({ message: 'Guide sync', highlight: reading.id });
  }, [award, editing, rules, removed]);

  function edit(rule: Rule) {
    setEditing({ rule });
    notify({ message: 'Guide editing' });
  }
  function cancel() {
    setEditing(null);
    notify({ message: 'Guide unchanged', highlight: editing?.rule.id ?? 0 });
  }
  function discard(rule: Rule, index: number) {
    if (editing?.rule.id === rule.id) {
      setEditing(null);
    }
    setRemoved({ rule, index });
    setRules(rules.filter((item) => item.id !== rule.id));
    notify({ message: 'Guide deleted' });
  }
  function undo() {
    if (!removed) {
      return;
    }
    const { index, rule } = removed;
    setRemoved(null);
    setRules([...rules.slice(0, index), rule, ...rules.slice(index)]);
    notify({ message: 'Guide restored', highlight: rule.id });
  }
  function save(content: string, example: Example) {
    const same = rules.find((rule) => ruleText(rule, award) === content);
    if (same && same.id === editing?.rule.id) {
      cancel();
      return true;
    }
    if (same) {
      notify({ message: 'Guide duplicate', highlight: same.id });
      return false;
    }
    // A rewritten example belongs to the visitor. A later chat reply must not overwrite it.
    const id = editing && editing.rule.id !== reading.id ? editing.rule.id : nextId.current++;
    if (editing) {
      setRules(rules.map((rule) => (rule.id === editing.rule.id ? { id, content } : rule)));
      setEditing(null);
    } else {
      const addition = example === 'own' ? { id, content } : { id, key: examples[example] };
      setRules([addition, ...rules]);
    }
    setRemoved(null);
    notify({ message: editing ? 'Guide saved' : 'Guide added', highlight: id });
    return true;
  }
  return {
    award,
    rules,
    feedback,
    editing,
    field,
    removed,
    edit,
    setEditing,
    cancel,
    discard,
    undo,
    save,
  };
}

type GuideState = ReturnType<typeof useDocument>;

function Examples({
  current,
  choose,
  guide,
}: {
  current: Example;
  choose: (example: Example) => void;
  guide: GuideState;
}) {
  return (
    <ChoiceGroup
      id="examples"
      data-sliding-choice

      role="group"
      aria-label={text('Guide examples')}
      hidden={!!guide.editing}
    >
      {(['simple', 'complex', 'own'] as const).map((key) => (
        <button
          type="button"
          key={key}
          data-example={key}
          aria-pressed={current === key}
          onClick={() => {
            choose(key);
            if (key === 'own') {
              guide.field.current?.focus();
            }
          }}
        >
          {text(`Guide ${key}`)}
        </button>
      ))}
    </ChoiceGroup>
  );
}

function Composer({ guide }: { guide: GuideState }) {
  const [example, select] = useState<Example>('simple');
  const [draft, setDraft] = useState('');
  const { editing, field, cancel } = guide;
  const value = editing
    ? (editing.value ?? ruleText(editing.rule, guide.award))
    : example === 'own'
      ? draft
      : text(examples[example]);
  const editingId = editing?.rule.id;
  useLayoutEffect(() => {
    if (editingId !== undefined) {
      field.current?.focus({ preventScroll: true });
      field.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [field, editingId]);

  function change(input: string) {
    if (editing) {
      guide.setEditing({ ...editing, value: input });
      return;
    }
    select('own');
    setDraft(input);
  }
  function submit() {
    const content = value.trim();
    if (content && guide.save(content, example) && !editing) {
      change('');
    }
  }
  return (
    <form
      id="rule-form"
      aria-label={text('Guide form')}
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Examples current={example} choose={select} guide={guide} />
      <div class="compose">
        <textarea
          id="rule-text"
          rows={2}
          placeholder={text('Guide placeholder')}
          aria-label={text('Guide field')}
          ref={field}
          required
          value={value}
          onInput={(event) => change(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.isComposing || event.keyCode === 229) {
              return;
            }
            if (event.key === 'Escape' && editing) {
              cancel();
            }
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <div class="compose-actions">
          <button type="button" id="cancel-edit" hidden={!editing} onClick={cancel}>
            {text('Guide cancel')}
          </button>
          <CallToAction as="button" type="submit" id="put-rule" disabled={!value.trim()}>
            <span>{text(editing ? 'Guide save' : 'Guide add')}</span>
            <svg aria-hidden="true">
              <use href="#right" />
            </svg>
          </CallToAction>
        </div>
      </div>
    </form>
  );
}

function RuleRow({ guide, rule, index }: { guide: GuideState; rule: Rule; index: number }) {
  const fragments = ruleText(rule, guide.award).split(/(?<!\d)([+−-]\d+(?:[.,]\d+)?)/gu);
  const editing = guide.editing?.rule.id === rule.id;
  const added =
    guide.feedback.highlight === rule.id && guide.feedback.message !== 'Guide unchanged';
  return (
    <li
      data-guide-row
      class={`guide-row${added ? ' added' : ''}${editing ? ' editing' : ''}`}
      data-id={rule.id}
    >
      <div class="statement">
        {fragments.map((part, i) =>
          i % 2 === 0 ? (
            part
          ) : (
            <b key={i} class={part.startsWith('+') ? '' : 'minus'}>
              {part}
            </b>
          ),
        )}
      </div>
      <div class="rule-tools">
        <button
          type="button"
          data-edit=""
          disabled={guide.editing !== null}
          aria-label={text('Guide edit', { number: index + 1 })}
          onClick={() => guide.edit(rule)}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="m4 15 11.6-11.6a2.1 2.1 0 0 1 3 0l2 2a2.1 2.1 0 0 1 0 3L9 20l-6 1zm10-10 5 5M4 15l5 5" />
          </svg>
        </button>
        <button
          type="button"
          data-remove=""
          aria-label={text('Guide delete', { number: index + 1 })}
          onClick={() => guide.discard(rule, index)}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="M3 6h18M9 6V3h6v3m-10 0 1.1 13a2 2 0 0 0 2 2h7.8a2 2 0 0 0 2-2L19 6M10 10v7m4-7v7" />
          </svg>
        </button>
      </div>
    </li>
  );
}

function useRuleList({ feedback, field }: GuideState) {
  const list = useRef<HTMLOListElement>(null);
  const restore = useRef<HTMLButtonElement>(null);
  const previous = useRef(new Map<string, number>());
  const motion = useContext(MotionContext);
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) {
      return;
    }
    const highlighted = element.querySelector<HTMLElement>(`[data-id="${feedback.highlight}"]`);
    if (
      highlighted &&
      (highlighted.offsetTop < element.scrollTop ||
        highlighted.offsetTop + highlighted.offsetHeight > element.scrollTop + element.clientHeight)
    ) {
      element.scrollTop = Math.max(0, highlighted.offsetTop - 8);
    }
    if (feedback.message === 'Guide deleted') {
      restore.current?.focus({ preventScroll: true });
    }
    if (feedback.message === 'Guide restored' || feedback.message === 'Guide unchanged') {
      const edit = highlighted?.querySelector<HTMLButtonElement>('[data-edit]:enabled');
      (edit ?? field.current)?.focus();
    }
    if (feedback.message === 'Guide added' || feedback.message === 'Guide saved') {
      highlighted?.querySelector<HTMLButtonElement>('[data-edit]')?.focus({ preventScroll: true });
      highlighted?.scrollIntoView({ block: 'nearest' });
    }
  }, [feedback, field]);
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) {
      return;
    }
    const positions = new Map<string, number>();
    const animations: Animation[] = [];
    for (const row of element.querySelectorAll<HTMLElement>('[data-guide-row]')) {
      const id = row.dataset.id;
      if (!id) {
        continue;
      }
      const top = row.offsetTop - element.scrollTop;
      const delta = (previous.current.get(id) ?? top) - top;
      positions.set(id, top);
      if (
        motion &&
        id !== String(feedback.highlight) &&
        delta &&
        Math.abs(delta) < element.clientHeight &&
        row.animate
      ) {
        animations.push(
          row.animate([{ transform: `translateY(${delta}px)` }, { transform: 'none' }], {
            duration: 345,
            easing: 'cubic-bezier(.15,.83,.3,1)',
          }),
        );
      }
    }
    previous.current = positions;
    return () => animations.forEach((animation) => animation.cancel());
  }, [feedback, motion]);
  return { list, restore };
}

function RuleList({ guide }: { guide: GuideState }) {
  const { list, restore } = useRuleList(guide);
  return (
    <div class="workspace">
      <div class="ink invitation">
        {text('Guide invitation')}
        <svg aria-hidden="true" viewBox="0 0 64 44">
          <path d="M2 4q6 35 58 26m-11-9 12 9-10 11" />
        </svg>
      </div>
      <div class="guide-page" role="group" aria-labelledby="guide-name">
        <div class="guide-top">
          <svg aria-hidden="true">
            <use href="#book" />
          </svg>
          <h3 id="guide-name">{text('Guide document')}</h3>
          <span id="rule-count" class="big" key={guide.rules.length}>
            {guide.rules.length}
          </span>
        </div>
        <ol id="rule-list" ref={list}>
          {guide.rules.length === 0 && <li class="guide-empty">{text('Guide empty')}</li>}
          {guide.rules.map((rule, index) => (
            <RuleRow key={rule.id} guide={guide} rule={rule} index={index} />
          ))}
        </ol>
        <div id="guide-feedback">
          <span role="status" id="guide-message">
            {text(guide.feedback.message)}
          </span>
          <button
            type="button"
            id="restore"
            ref={restore}
            hidden={!guide.removed}
            onClick={guide.undo}
          >
            {text('Guide undo')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Guide({ award }: { award: ReadingAward }) {
  const guide = useDocument(award);
  return (
    <GuideSection id="rules" aria-labelledby="guide-title">
      <div class="wrap split">
        <div class="guide-copy">
          <h2 id="guide-title">{text('Guide title')}</h2>
          <p>{text('Guide description')}</p>
          <p>
            <strong>{text('Guide complexity')}</strong> {text('Guide example')}
          </p>
          <Composer guide={guide} />
        </div>
        <RuleList guide={guide} />
      </div>
    </GuideSection>
  );
}
