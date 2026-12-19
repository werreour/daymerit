import { styled } from '@linaria/react';
import { css } from '@linaria/core';

export const Chapters = styled.div`
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: var(--space-1-5);
  padding: 8px;
  background: var(--dark-base, #f4f7f0);
  border-top: 1px solid var(--dark-line, #e3ebdd);

  @media (max-width: 520px) {
    grid-auto-flow: row;
    grid-template-columns: repeat(2, minmax(0, 1fr));

    & > :last-child:nth-child(odd) {
      grid-column: 1 / -1;
    }
  }
`;

export const chapterStripTheater = css`
  background: #17211b;
  border-top-color: rgba(255, 255, 255, 0.1);
`;

export const ChapterButton = styled.button`
  position: relative;
  overflow: hidden;
  border: 1px solid var(--dark-line, #dde6d6);
  border-radius: var(--radius-button);
  background: var(--surface);
  color: var(--muted);
  padding: 7px 9px;
  text-align: left;
  font: inherit;
  font-size: var(--text-caption);
  font-weight: 550;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  min-height: 36px;
  transition:
    border-color 140ms ease,
    color 140ms ease,
    background 140ms ease;

  &:hover {
    border-color: var(--accent-border);
    color: var(--ink);
  }
`;

export const chapterBtnActive = css`
  border-color: var(--dark-lime, #9bc37d);
  background: var(--dark-accent-soft, #f2f8ea);
  color: var(--ink);
`;

export const chapterBtnTheater = css`
  border-color: rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.05);
  color: rgba(244, 247, 241, 0.72);

  &:hover {
    border-color: rgba(207, 232, 169, 0.45);
    color: #fff;
  }
`;

export const chapterBtnTheaterActive = css`
  border-color: rgba(207, 232, 169, 0.75);
  background: rgba(207, 232, 169, 0.16);
  color: #fff;
`;

export const ChapterIndex = styled.span`
  flex: 0 0 18px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--dark-soft, #edf3e6);
  color: var(--dark-positive, #4f6942);
  font-size: 11px;
  font-weight: 700;
  display: grid;
  place-items: center;
`;

export const chapterIndexActive = css`
  background: var(--lime);
  color: var(--on-lime);
`;

export const ChapterLabel = styled.span`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

export const ChapterFill = styled.span`
  position: absolute;
  left: 0;
  bottom: 0;
  height: 2px;
  background: var(--dark-lime, #7fb357);
  pointer-events: none;
`;
