import { MOBILE_MEDIA, TABLET_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';

export const FaqSection = styled.section`
  & {
    align-items: start;
    grid-template-columns: 36% 57%;
  }
  & h2 {
    font-size: clamp(41px, 4.8vw, 72px);
  }
  & details {
    border-bottom: 1px solid var(--line);
  }
  & details:first-child {
    border-top: 1px solid var(--line);
  }
  & summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1em;
    list-style: none;
    padding: 1.2em 0;
    line-height: 1.3;
    font-weight: 600;
    cursor: pointer;
  }
  & summary::-webkit-details-marker {
    display: none;
  }
  & summary::after {
    content: '';
    display: block;
    width: 1em;
    height: 1em;
    background:
      linear-gradient(currentColor 0 0) 50% 50%/90% 2px no-repeat,
      linear-gradient(currentColor 0 0) 50% 50%/2px 90% no-repeat;
    flex-shrink: 0;
    transition: transform 0.3s cubic-bezier(0.3, 0.85, 0.25, 1.26);
  }
  & summary:hover,
  & details[open]:not(.closing) summary {
    color: var(--green);
  }
  & details[open]:not(.closing) summary::after {
    transform: rotate(45deg);
  }
  & details.closing p {
    pointer-events: none;
  }
  :where(&) .faq-answer {
    display: flow-root;
  }
  & details.moving .faq-answer {
    overflow: clip;
  }
  :where(&) .faq-answer p:not(:last-child) {
    margin-bottom: 0.82em;
  }
  :where(&) .faq-answer strong {
    color: var(--ink);
    font-weight: 620;
  }
  & details p {
    max-width: 49ch;
    margin: 0 2em 1.45em 0;
    font-size: 0.92em;
  }
  & details a {
    color: var(--green);
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  @media ${TABLET_MEDIA} {
    & {
      grid-template-columns: 34% 61%;
    }
  }
  @media ${MOBILE_MEDIA} {
    & {
      max-width: 520px;
      margin-inline: auto;
    }
    & h2 {
      font-size: clamp(35px, 10.2vw, 52px);
      line-height: 1.03;
    }
    & h2 {
      margin-bottom: 0.7em;
    }
  }
`;
