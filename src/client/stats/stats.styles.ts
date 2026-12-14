import { css } from '@linaria/core';

export const statsPage = css`
  :global() {
    :root {
      color-scheme: light;
      --base: #f5f7f0;
      --paper: #fff;
      --ink: #172e22;
      --muted: #54675c;
      --line: #dce5da;
      --accent: #256748;
      --bar: #99c592;
      --highlight: #d6ebae;
      font:
        16px/1.45 system-ui,
        sans-serif;
      background: var(--base);
      color: var(--ink);
      font-variant-numeric: tabular-nums;
      &.dark {
        color-scheme: dark;
        --base: #112219;
        --paper: #192e22;
        --ink: #f3f8f2;
        --muted: #bdcfc2;
        --line: #345240;
        --accent: #ceef9e;
        --bar: #538b68;
        --highlight: #264c36;
      }
    }
    * {
      box-sizing: border-box;
    }
    body,
    h2,
    p {
      margin: 0;
    }
    main {
      width: min(960px, 100% - 32px);
      margin: auto;
      padding: 20px 0 64px;
    }
    header,
    .heading,
    .axis,
    header a {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }
    header a {
      font-size: 20px;
      font-weight: 750;
      text-decoration: none;
    }
    a {
      color: inherit;
    }
    button {
      color: inherit;
      font: inherit;
      cursor: pointer;
      background: var(--paper);
      border: 1px solid var(--line);
      border-radius: 24px;
      padding: 10px 18px;
    }
    & :focus-visible {
      outline: 3px solid var(--accent);
      outline-offset: 2px;
    }
    h1 {
      font-size: clamp(26px, 4vw, 36px);
      letter-spacing: -0.03em;
      margin: 28px 0 18px;
    }
    h2 {
      font-size: 18px;
      line-height: 1.3;
    }
    section,
    .metrics div {
      background: var(--paper);
      border: 1px solid var(--line);
      border-radius: 20px;
      padding: clamp(16px, 3vw, 26px);
      min-width: 0;
    }
    .metrics,
    .lower {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px;
      margin-bottom: 16px;
    }
    .metrics div {
      font-weight: 550;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .metrics div:last-child {
      background: var(--highlight);
      border-color: transparent;
    }
    b {
      display: block;
      font-size: clamp(30px, 5vw, 46px);
      margin-top: 8px;
      line-height: 1.1;
      overflow-wrap: anywhere;
    }
    .cloud-trend {
      margin-bottom: 16px;
    }
    .cloud-trend .trend {
      margin-bottom: 0;
      --bar: #669caa;
    }
    .trend {
      margin: 14px 0 28px;
    }
    .trend strong {
      font-size: 15px;
    }
    .switch {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
    }
    .switch button {
      padding: 8px 12px;
      font-size: 13px;
      font-weight: 550;
    }
    .switch [aria-pressed='true'] {
      background: var(--highlight);
      border-color: transparent;
    }
    .plot {
      display: grid;
      grid-template-columns: max-content 1fr;
      column-gap: 12px;
      margin-top: 24px;
    }
    .scale {
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      text-align: right;
      font-size: 12px;
      color: var(--muted);
      margin: -9px 0;
    }
    .chart {
      height: 192px;
      display: flex;
      align-items: stretch;
      border-block: 1px solid var(--line);
      background: linear-gradient(transparent 49.6%, var(--line) 49.6% 50.3%, transparent 50.3%);
    }
    .chart button {
      display: flex;
      flex: 1;
      align-items: end;
      justify-content: center;
      padding: 0;
      border: 0;
      background: transparent;
      border-radius: 4px;
      min-width: 0;
    }
    .chart span {
      background: var(--bar);
      width: min(76%, 60px);
      border-radius: 5px 5px 0 0;
    }
    .chart button:is([data-active='true'], [aria-pressed='true'], :focus-visible) {
      background: color-mix(in srgb, var(--bar) 15%, transparent);
    }
    .chart button:is([data-active='true'], [aria-pressed='true'], :focus-visible) span {
      background: var(--accent);
    }
    .meter,
    .meter span {
      display: block;
      border-radius: 8px;
      height: 6px;
    }
    .meter {
      margin-top: 6px;
      background: color-mix(in srgb, var(--line) 60%, transparent);
    }
    .meter span {
      background: var(--bar);
    }
    .inline-meter {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .inline-meter .meter {
      flex: 1;
      margin: 0;
    }
    li .meter span {
      background: #d89650;
    }
    dl .rank {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 6px 12px;
      border: none;
    }
    .rank .meter {
      grid-column: 1/-1;
      margin: 0;
    }
    .rank .meter span {
      background: #669caa;
    }
    .axis,
    p {
      color: var(--muted);
      font-size: 14px;
    }
    .axis {
      grid-column: 2;
      flex-wrap: nowrap;
      margin: 10px 0 0;
      font-size: 12px;
    }
    strong {
      color: var(--accent);
    }
    .scroll {
      overflow: auto;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 14px;
      text-align: right;
      margin-top: 12px;
    }
    td,
    th {
      padding: 10px 6px;
      border-bottom: 1px solid var(--line);
    }
    thead th {
      font-weight: 500;
      color: var(--muted);
      font-size: 13px;
    }
    th:first-child {
      text-align: left;
      padding-left: 0;
    }
    p {
      margin-top: 16px;
      overflow-wrap: anywhere;
    }
    .range {
      margin: 26px 0 14px;
    }
    .lower {
      grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
    }
    ol {
      margin-bottom: 0;
      padding-left: 22px;
    }
    li {
      padding: 8px;
      font-size: 20px;
      font-weight: 650;
    }
    li::marker {
      font-size: 14px;
      color: var(--muted);
    }
    @media (max-width: 680px) {
      .lower {
        grid-template-columns: 1fr;
      }
      .metrics {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
        font-size: 14px;
      }
      .metrics div:last-child {
        grid-column: 1/-1;
        flex-direction: row;
        align-items: center;
      }
      .metrics div:last-child b {
        margin: 0;
      }
      td,
      th {
        padding: 9px 4px;
      }
      thead th {
        font-size: 12px;
      }
      .axis {
        gap: 3px;
      }
    }
    .period {
      margin-bottom: 20px;
      color: var(--muted);
      font-size: 14px;
    }
    .period [role='group'] {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
    .period button,
    .return {
      padding: 9px 13px;
      font-size: 14px;
      font-weight: 550;
    }
    .return {
      margin-left: 8px;
    }
    .period button[aria-pressed='true'] {
      color: var(--paper);
      background: var(--accent);
    }
    .cloud-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr));
      gap: 16px;
      margin-bottom: 16px;
    }
    .note {
      margin: 0 0 12px;
    }
    dl {
      margin: 10px 0 0;
    }
    dl div {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 10px;
      padding: 9px 0;
      border-bottom: 1px solid var(--line);
      overflow-wrap: anywhere;
      font-size: 14px;
    }
    dd {
      margin: 0;
      font-weight: 650;
    }
    @media (max-width: 420px) {
      .plot {
        column-gap: 6px;
      }
      .axis {
        font-size: 11px;
      }
      .switch button {
        padding: 8px;
        font-size: 12px;
      }
      .period button {
        padding: 10px 8px;
        font-size: 13px;
      }
    }

    .share {
      display: inline-block;
      margin-left: 8px;
      min-width: 5.5ch;
      font-size: 13px;
      font-weight: 500;
      color: var(--muted);
      text-align: right;
    }
    .basis {
      font-size: 13px;
      margin: 8px 0 0;
    }
    .zoom {
      padding: 6px 12px;
    }
    .analytics-error {
      border-color: #bf824d;
      margin-bottom: 16px;
      background: color-mix(in srgb, #f8bc6c 12%, var(--paper));
    }
    .analytics-error p {
      margin-top: 6px;
    }
    .heading[aria-busy='true'] > span::before,
    .range[aria-busy='true']::after {
      content: ' Updating… ';
      color: var(--muted);
      font-weight: 500;
      font-size: 13px;
    }
    @media (max-width: 560px) {
      .inline-meter {
        display: block;
      }
      .inline-meter .meter {
        margin-bottom: 4px;
      }
      .inline-meter .share {
        display: block;
        margin-left: 0;
      }
    }
  }
`;
