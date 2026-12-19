import { styled } from '@linaria/react';

export const SignInForm = styled.form`
  display: grid;
  gap: 18px;
  max-width: 410px;
  padding: clamp(20px, 4vw, 36px);
  background: var(--paper);
  border-radius: var(--radius-sheet);
  border: 1px solid var(--line);
  p {
    margin: 0;
  }
  p[role='alert'] {
    color: light-dark(#982828, #ffbaba);
    font-weight: 600;
  }
  button:disabled {
    opacity: 0.6;
    cursor: wait;
  }
  label {
    display: grid;
    gap: var(--space-1-5);
    min-width: 0;
    font-size: var(--text-label);
    font-weight: 600;
  }
  input {
    padding: 10px 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius-small);
    min-width: 0;
    background: var(--base);
    color: inherit;
    font: inherit;
    font-size: var(--text-body);
  }
  button[type='submit'] {
    background: var(--accent);
    color: var(--paper);
  }
  a {
    color: var(--accent);
    text-align: center;
  }
`;
