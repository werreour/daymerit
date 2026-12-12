import { css } from '@linaria/core';

export const page = css`
  max-width: 1180px;
  padding: 0 42px;
  margin: 0 auto;
  h1,
  h2,
  h3 {
    font-weight: 650;
    letter-spacing: -0.045em;
  }
  h2 {
    font-size: clamp(29px, 3.2vw, 42px);
    line-height: 1.14;
    max-width: 760px;
    text-wrap: balance;
  }
  h1:lang(ja),
  h2:lang(ja),
  p:lang(ja) {
    word-break: auto-phrase;
  }
  h3 {
    font-size: 23px;
    line-height: 1.24;
  }
  p {
    color: var(--muted);
    line-height: 1.65;
  }
  @media (max-width: 680px) {
    padding: 0 22px;
  }
`;
export const header = css`
  min-height: 104px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  nav {
    display: flex;
    align-items: center;
    gap: 28px;
    font-size: 14px;
  }
  @media (max-width: 680px) {
    min-height: 86px;
    gap: 10px;
  }
  @media (max-width: 360px) {
    gap: 8px;
  }
`;
export const desktopLink = css`
  color: var(--muted);
  &:hover {
    color: var(--ink);
  }
`;
export const headerAction = css`
  display: inline-flex;
  align-items: center;
  gap: 9px;
  min-height: 44px;
  padding: 10px 16px;
  border: 1px solid var(--line);
  border-radius: 12px;
  white-space: nowrap;
  font-weight: 600;
  font-size: 14px;
  @media (max-width: 430px) {
    display: none;
  }
`;
export const hero = css`
  padding-top: 48px;
  h1 {
    font-size: clamp(38px, 5.3vw, 67px);
    line-height: 1.06;
    max-width: 850px;
    text-wrap: balance;
  }
  @media (max-width: 680px) {
    padding-top: 34px;
  }
`;
export const heroDescription = css`
  max-width: 660px;
  margin-top: 26px;
  font-size: clamp(17px, 1.8vw, 20px);
`;
export const actions = css`
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 18px 26px;
  margin-top: 30px;
`;
export const primaryAction = css`
  display: inline-flex;
  justify-content: center;
  align-items: center;
  gap: 18px;
  min-height: 52px;
  padding: 14px 22px;
  background: var(--lime);
  border: 1px solid transparent;
  border-radius: 13px;
  font-size: 15px;
  font-weight: 650;
  transition:
    background-color 160ms ease,
    transform 160ms ease;
  &:hover {
    background: #cbe59f;
  }
  &:active {
    transform: scale(0.98);
  }
`;
export const textAction = css`
  display: inline-block;
  max-width: 100%;
  min-height: 44px;
  padding: 12px 0;
  font-weight: 550;
  font-size: 14px;
  text-decoration: underline;
  text-decoration-color: #b6c5b4;
  text-underline-offset: 5px;
  > span[aria-hidden] {
    display: inline;
    white-space: nowrap;
    font-size: 18px;
  }
`;
export const signInNote = css`
  margin-top: 16px;
  max-width: 630px;
  font-size: 13px;
`;
export const productPreview = css`
  margin: 36px 0 0;
  picture {
    display: block;
    overflow: hidden;
    border: 1px solid #dfe6dc;
    border-radius: 24px;
    box-shadow:
      0 12px 44px #263b2110,
      0 2px 6px #263b2109;
    background: white;
  }
  img {
    display: block;
    width: 100%;
    height: auto;
  }
  figcaption {
    margin-top: 18px;
    display: flex;
    align-items: baseline;
    gap: 16px;
    color: var(--muted);
    font-size: 13px;
  }
  figcaption span {
    color: var(--ink);
    font-weight: 600;
  }
  @media (max-width: 680px) {
    margin-top: 36px;
    figcaption {
      display: block;
      line-height: 1.6;
    }
    figcaption span {
      display: block;
    }
  }
`;
export const section = css`
  padding: 86px 0;
  scroll-margin-top: 28px;
  @media (max-width: 680px) {
    padding: 58px 0;
  }
`;
export const steps = css`
  margin: 44px 0 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 34px;
  li {
    min-width: 0;
  }
  h3 {
    margin-top: 21px;
    font-size: 22px;
  }
  p {
    margin-top: 14px;
    font-size: 15px;
  }
  blockquote {
    margin: 20px 0 0;
    padding: 15px 17px;
    border-left: 3px solid #c8dfa8;
    border-radius: 0 10px 10px 0;
    background: var(--paper);
    color: var(--muted);
    font-size: 14px;
    line-height: 1.65;
  }
  @media (max-width: 760px) {
    grid-template-columns: 1fr;
    gap: 32px;
    li {
      display: grid;
      grid-template-columns: 38px minmax(0, 1fr);
      gap: 18px;
    }
    h3 {
      margin-top: 4px;
    }
  }
`;
export const stepNumber = css`
  display: inline-grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 10px;
  background: var(--soft);
  font-size: 12px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  color: #4a6540;
`;
export const demoSection = css`
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(280px, 360px);
  align-items: center;
  gap: 50px;
  padding: 70px 0;
  border-block: 1px solid var(--line);
  h2 {
    margin-top: 12px;
    font-size: clamp(28px, 3vw, 36px);
  }
  p:not(:first-child) {
    margin-top: 18px;
    font-size: 15px;
  }
  @media (max-width: 760px) {
    grid-template-columns: 1fr;
    gap: 26px;
    padding: 48px 0;
  }
`;
export const eyebrow = css`
  font-size: 12px;
  font-weight: 650;
  letter-spacing: 0.035em;
  color: #4a6540 !important;
`;
export const demoChoices = css`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 24px;
  button {
    min-height: 44px;
    padding: 10px 14px;
    background: white;
    border: 1px solid var(--line);
    border-radius: 11px;
    font-size: 13px;
  }
  button[aria-pressed='true'] {
    background: var(--soft);
    border-color: #b2c5a5;
  }
`;
export const demoNote = css`
  font-size: 12px !important;
  span + span::before {
    content: ' ';
  }
  &:lang(zh),
  &:lang(ja) {
    span + span::before {
      content: '';
    }
  }
`;
export const videoFrame = css`
  position: relative;
  min-width: 0;
  width: min(100%, 360px);
  justify-self: center;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 18px;
  background: var(--paper);
  video {
    display: block;
    width: 100%;
    aspect-ratio: 410 / 720;
    object-fit: contain;
    background: white;
  }
`;
export const useCases = css`
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 34px;
  margin-top: 38px;
  article {
    border-top: 1px solid var(--line);
    padding-top: 24px;
  }
  h3 {
    font-size: 22px;
  }
  p {
    margin-top: 14px;
    font-size: 15px;
  }
  @media (max-width: 760px) {
    grid-template-columns: 1fr;
    gap: 28px;
  }
`;
export const ownership = css`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 36px;
  padding-bottom: 76px;
  h2 {
    font-size: 30px;
  }
  article {
    padding: 32px;
    border-radius: 22px;
  }
  p {
    margin-top: 18px;
    font-size: 15px;
  }
  @media (max-width: 760px) {
    grid-template-columns: 1fr;
    gap: 20px;
    padding-bottom: 54px;
    article {
      padding: 26px;
    }
  }
`;
export const target = css`
  background: var(--soft);
`;
export const targetNote = css`
  font-size: 13px !important;
`;
export const control = css`
  border: 1px solid var(--line);
  a {
    margin-top: 20px;
  }
`;
export const final = css`
  padding: 70px 0 90px;
  text-align: center;
  border-top: 1px solid var(--line);
  h2 {
    margin: 0 auto;
  }
  p {
    margin: 18px auto 28px;
    max-width: 500px;
    font-size: 16px;
    text-wrap: balance;
  }
  @media (max-width: 680px) {
    padding: 50px 0 60px;
  }
`;
export const footer = css`
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px 24px;
  padding: 24px 0;
  border-top: 1px solid var(--line);
  nav {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 20px;
    font-size: 13px;
    color: var(--muted);
  }
  nav a {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
  }
  nav a:hover {
    color: var(--ink);
  }
  @media (max-width: 680px) {
    nav {
      order: 3;
      flex-basis: 100%;
    }
  }
`;
export const backToTop = css`
  display: inline-grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 1px solid var(--line);
  border-radius: 12px;
`;

export const workflowIntroduction = css`
  max-width: 760px;
  margin-top: 24px;
  font-size: 16px;
`;
export const playButton = css`
  position: absolute;
  left: 50%;
  bottom: 24px;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  width: max-content;
  max-width: calc(100% - 32px);
  min-height: 48px;
  padding: 12px 18px;
  border: 1px solid #cad6c6;
  border-radius: 999px;
  background: #f7faf4f5;
  box-shadow: 0 3px 14px #253c2312;
  font-size: 13px;
  font-weight: 600;
  text-align: center;
  &:active {
    transform: translateX(-50%) scale(0.97);
  }
  svg {
    flex: none;
  }
`;

export const languagePicker = css`
  position: relative;
  font-size: 13px;
  summary {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-height: 44px;
    padding: 10px 12px;
    border: 1px solid var(--line);
    border-radius: 12px;
    cursor: pointer;
    list-style: none;
    white-space: nowrap;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  &[open] summary {
    background: var(--soft);
  }
  .language-chevron {
    transition: transform 160ms ease;
  }
  &[open] .language-chevron {
    transform: rotate(180deg);
  }
  @media (max-width: 360px) {
    summary {
      gap: 5px;
      padding: 10px 8px;
    }
    summary svg:first-child {
      display: none;
    }
  }
  > div {
    position: absolute;
    top: calc(100% + 10px);
    right: 0;
    z-index: 3;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
    width: min(320px, calc(100vw - 44px));
    max-height: min(440px, 70dvh);
    overflow-y: auto;
    padding: 10px;
    background: white;
    border: 1px solid var(--line);
    border-radius: 16px;
    box-shadow: 0 8px 28px #263b211a;
  }
  button {
    min-height: 44px;
    padding: 10px;
    border: 1px solid transparent;
    border-radius: 9px;
    background: white;
    font: inherit;
    text-align: left;
  }
  button:hover {
    background: var(--soft);
  }
  button[aria-checked='true'] {
    background: var(--soft);
    border-color: #b2c5a5;
    font-weight: 600;
  }
`;

export const headerControls = css`
  display: flex;
  align-items: center;
  gap: 20px;
  @media (max-width: 680px) {
    gap: 10px;
  }
  @media (max-width: 360px) {
    gap: 6px;
  }
`;
export const headerSourceLink = css`
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 42px;
  height: 42px;
  border-radius: 10px;
  color: var(--muted);
  &:hover {
    background: var(--soft);
    color: var(--ink);
  }
  @media (max-width: 360px) {
    width: 38px;
    height: 38px;
  }
`;
export const sectionNavigation = css`
  @media (max-width: 900px) {
    display: none !important;
  }
`;
