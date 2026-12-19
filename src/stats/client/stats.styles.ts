import { css } from '@linaria/core';

export const globals = css`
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
    a {
      color: inherit;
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
      font-size: var(--text-heading);
      line-height: 1.3;
    }
    strong {
      color: var(--accent);
    }
    p {
      color: var(--muted);
      font-size: var(--text-label);
      margin-top: 16px;
      overflow-wrap: anywhere;
    }
  }
`;
