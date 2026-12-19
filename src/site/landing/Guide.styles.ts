import {
  COMPACT_MEDIA,
  DESKTOP_MEDIA,
  MOBILE_MEDIA,
  TABLET_MEDIA,
} from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';

export const GuideSection = styled.section`
  @media (forced-colors: active) {
    :where(&) .compose:focus-within {
      outline: 2px solid Highlight;
    }
  }
  & {
    background: var(--pale);
    padding-block: clamp(72px, 7vw, 114px);
  }
  & .split {
    grid-template-columns: 45% 49%;
    gap: 6%;
  }
  :where(&) .guide-copy h2 {
    font-size: clamp(44px, 5vw, 76px);
  }
  :where(&) .guide-copy p {
    margin-top: 1.05em;
    max-width: 41ch;
    font-size: 0.96em;
  }
  :where(&) .guide-copy p strong {
    color: var(--ink);
    font-weight: 650;
  }
  :where(&) #examples {
    margin-top: 1.65em;
    font-size: clamp(14px, 1.15vw, 18px);
  }
  :where(&) #rule-form {
    margin-top: 1.4em;
  }
  :where(&) .compose {
    margin-top: 0.65em;
    border-radius: 22px;
    border: 1px solid var(--line);
    background: var(--white);
    padding: clamp(14px, 1.35vw, 22px);
    box-shadow: 0 6px 12px #1a34170a;
  }
  :where(&) .compose:focus-within {
    box-shadow: 0 0 0 2px var(--green);
  }
  :where(&) #rule-text {
    border: 0;
    resize: vertical;
    display: block;
    width: 100%;
    field-sizing: content;
    min-height: 3em;
    max-height: 12em;
    padding: 0;
    background: transparent;
    color: var(--ink);
    font:
      500 clamp(16px, 1.32vw, 20px)/1.44 Onest,
      sans-serif;
    letter-spacing: -0.02em;
  }
  :where(&) #rule-text::placeholder {
    color: var(--muted);
  }
  :where(&) #rule-text:focus {
    outline: none;
  }
  :where(&) .compose-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 1em;
    font-size: clamp(15px, 1.13vw, 18px);
    padding-top: 10px;
  }
  :where(&) .compose-actions button {
    min-height: var(--control-size);
    font-weight: 600;
  }
  :where(&) #put-rule {
    gap: 0.65em;
    padding: 0.7em 1.15em;
  }
  :where(&) #put-rule svg {
    transform: rotate(-40deg);
    height: 1.16em;
  }
  :where(&) #put-rule:disabled {
    opacity: 0.52;
    cursor: default;
    transform: none;
    box-shadow: none;
  }
  :where(&) .workspace {
    min-width: 0;
  }
  :where(&) .workspace .ink {
    color: var(--green);
    display: flex;
    align-items: center;
    justify-content: flex-end;
    font-size: clamp(24px, 2.2vw, 34px);
    margin: 0 8% 1.1em 0;
    transform: rotate(3deg);
  }
  :where(&) .invitation svg {
    width: 2em;
    height: auto;
    position: relative;
    order: -1;
    top: 0.65em;
    transform: scaleX(-1) rotate(-17deg);
    margin-right: 0.16em;
    stroke-width: 2.8;
  }
  :where(&) .guide-page {
    background: var(--white);
    border-radius: 26px;
    box-shadow:
      0 17px 36px #13381411,
      0 1px 5px #163c1710;
    padding: clamp(21px, 2.45vw, 38px);
    font-size: clamp(16px, 1.32vw, 20px);
    border: 1px solid var(--line);
  }
  :where(&) .guide-top {
    display: flex;
    align-items: center;
    gap: 0.7em;
    margin-bottom: 1.2em;
  }
  :where(&) .guide-top svg {
    width: 1.45em;
    height: 1.45em;
    color: var(--green);
  }
  :where(&) .guide-top h3 {
    font-size: clamp(23px, 2.1vw, 31px);
    font-weight: 676;
    letter-spacing: -0.047em;
  }
  :where(&) #rule-count {
    display: grid;
    place-items: center;
    padding: 0 0.4em;
    min-width: 2em;
    height: 1.85em;
    font-size: 0.81em;
    background: var(--pale);
    border-radius: var(--radius-sheet);
    font-variant-numeric: tabular-nums;
    font-weight: 650;
    margin-left: auto;
  }
  :where(&) #rule-list {
    list-style: none;
    padding: 0;
    margin: 0;
    max-height: 22em;
    overflow: auto;
    overscroll-behavior: auto;
    position: relative;
    counter-reset: rules;
    border-block: 1px solid var(--line);
  }
  :where(&) .guide-row {
    display: flex;
    align-items: baseline;
    gap: 0.65em;
    counter-increment: rules;
    padding: 0.92em 0;
    isolation: isolate;
  }
  :where(&) .guide-row + .guide-row {
    border-top: 1px solid var(--line);
  }
  :where(&) .guide-row::before {
    content: counter(rules, decimal-leading-zero);
    font-size: 0.72em;
    letter-spacing: 0;
    font-variant-numeric: tabular-nums;
    font-weight: 580;
    color: var(--muted);
    opacity: 0.88;
  }
  :where(&) .guide-row .statement {
    word-break: normal;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
    min-width: 0;
    flex: 1;
  }
  :where(&) .statement b {
    color: var(--green);
    font-weight: 680;
    white-space: nowrap;
    letter-spacing: -0.02em;
  }
  :where(&) .statement .minus {
    color: #ac402c;
  }
  .dark :where(&) .statement .minus {
    color: #ffa792;
  }
  :where(&) .rule-tools {
    display: flex;
    align-self: center;
    gap: 0.09em;
  }
  :where(&) .rule-tools button {
    border-radius: var(--radius-card);
    display: grid;
    place-items: center;
    width: 2em;
    height: 2em;
    min-width: 36px;
    min-height: 36px;
    color: var(--muted);
  }
  :where(&) .rule-tools button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  :where(&) .rule-tools svg {
    width: 1em;
    height: 1em;
    stroke-width: 1.7;
  }
  :where(&) .rule-tools button:hover,
  :where(&) .rule-tools button:focus-visible {
    background: var(--pale);
    color: var(--ink);
  }
  :where(&) .rule-tools button:focus-visible {
    outline-offset: -2px;
  }
  :where(&) .rule-tools [data-remove]:hover {
    background: #ffdfd6;
    color: #9e3b2c;
  }
  :where(&) .guide-row.editing {
    background: var(--pale);
  }
  :where(&) .guide-row.added {
    background: linear-gradient(
      to right,
      transparent 0,
      var(--pale) 16%,
      var(--pale) 70%,
      transparent 99%
    );
  }
  :where(&) #guide-feedback {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 0.81em;
    line-height: 1.32;
    color: var(--muted);
    min-height: 2em;
    gap: 0.5em;
    margin-top: 1em;
  }
  :where(&) #restore,
  :where(&) #cancel-edit {
    color: var(--green);
    font-weight: 660;
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  :where(&) .guide-empty {
    padding-block: 1.6em;
    color: var(--muted);
  }
  @media ${TABLET_MEDIA} {
    & .split {
      grid-template-columns: 46% 50%;
      gap: 4%;
    }
    :where(&) .guide-row {
      gap: 0.45em;
    }
    :where(&) #examples button {
      padding-inline: 0.84em;
    }
  }
  @media ${MOBILE_MEDIA} {
    & {
      padding-block: 52px;
    }
    & .wrap.split {
      max-width: 520px;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--space-5);
    }
    :where(&) .guide-copy {
      min-width: 0;
    }
    :where(&) .guide-copy h2 {
      font-size: clamp(36px, 10.2vw, 51px);
    }
    :where(&) .workspace .ink {
      margin: 0 9% 1.1em 0;
    }
    :where(&) .guide-page {
      padding: 19px;
      border-radius: 21px;
    }
    :where(&) .guide-row {
      padding-block: 0.72em;
    }
    :where(&) #rule-form {
      margin-top: 1.2em;
    }
    :where(&) #examples {
      margin-top: 0;
    }
  }
  @media ${COMPACT_MEDIA} {
    :where(&) .guide-page {
      padding: 16px;
    }
    :where(&) .guide-top h3 {
      font-size: 21px;
    }
    :where(&) .guide-row:before {
      display: none;
    }
    :where(&) #examples {
      font-size: var(--text-small);
    }
    :where(&) #examples button {
      padding: 0.69em 0.79em;
    }
  }
  :root:not(.paused) :where(&) .rule-tools button:active {
    transform: scale(0.94);
    transition-duration: 0.08s;
  }
  :root:not(.paused) :where(&) .guide-row.added {
    animation: enter-row 0.36s cubic-bezier(0.16, 0.95, 0.27, 1);
  }
  :where(&) .guide-row.added {
    position: relative;
    z-index: 1;
  }
  @media ${DESKTOP_MEDIA} {
    & .split {
      align-items: start;
    }
    :where(&) .workspace {
      margin-top: clamp(20px, 3.8vw, 60px);
    }
  }
  :where(&) #guide-title:lang(ru) {
    max-width: 12ch;
  }
  :where(&) .guide-copy {
    min-width: 0;
  }
  :where(&) #examples button {
    padding-inline: 0.94em;
  }
  @media ${DESKTOP_MEDIA} and ${TABLET_MEDIA} {
    :where(&) #examples button {
      padding-inline: 0.72em;
    }
  }
  @media ${MOBILE_MEDIA} {
    :where(&) #examples button {
      padding-inline: 0.68em;
    }
  }
`;
