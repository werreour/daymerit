import { css } from '@linaria/core';

/* Stored Markdown shares the guide's calm, compact typography. */
export const markdown = css`
  font-size: var(--text-label);
  line-height: 1.65;
  overflow-wrap: anywhere;

  > :first-child {
    margin-top: 0;
  }

  > :last-child {
    margin-bottom: 0;
  }

  p {
    white-space: normal;
    margin: 0 0 12px;
    font-size: inherit;
  }

  h1,
  h2,
  h3,
  h4,
  h5,
  h6 {
    font-size: var(--text-control);
    line-height: 1.4;
    letter-spacing: -0.02em;
    color: var(--ink);
    margin: 20px 0 10px;
  }

  ul,
  ol {
    margin: 8px 0 14px;
    padding-left: 22px;
  }

  li {
    margin: 5px 0;
  }

  li > p {
    margin-bottom: 4px;
  }

  strong {
    color: var(--ink);
    font-weight: 650;
  }

  blockquote {
    margin: 14px 0;
    padding: 2px 0 2px 13px;
    border-left: 3px solid var(--lime);
    color: var(--muted);
  }

  pre {
    overflow: auto;
    padding: 12px;
    border-radius: var(--radius-small);
    background: var(--paper);
    font-size: var(--text-caption);
  }

  code {
    font-size: 0.9em;
    padding: 2px 4px;
    border-radius: 4px;
    background: var(--paper);
  }

  pre code {
    padding: 0;
    background: none;
  }

  a {
    color: var(--action-text);
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  hr {
    border: 0;
    border-top: 1px solid var(--line);
    margin: 18px 0;
  }

  table {
    display: block;
    overflow-x: auto;
    border-collapse: collapse;
    max-width: 100%;
    margin: 12px 0;
    font-size: var(--text-caption);
  }

  th,
  td {
    padding: 8px;
    text-align: left;
    border-bottom: 1px solid var(--line);
  }
`;
