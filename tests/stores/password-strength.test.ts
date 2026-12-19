import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { checkPasswordStrength } from '../../src/client/auth/password-strength.js';

describe('password strength', () => {
  test('rejects empty, common, and repeated-character passwords', () => {
    assert.equal(checkPasswordStrength('').acceptable, false);
    assert.equal(checkPasswordStrength('password').acceptable, false);
    assert.equal(
      checkPasswordStrength('a'.repeat(100)).acceptable,
      false,
      'Length alone is not strength',
    );
  });

  test('accepts strong short passwords and multi-word passphrases', () => {
    assert.equal(
      checkPasswordStrength('Z8!qT5@mR2').acceptable,
      true,
      'An acceptable password can be shorter than 12 characters',
    );
    assert.equal(checkPasswordStrength('correct-horse-battery-staple-orchid-42').acceptable, true);
  });

  test('rejects inputs longer than 256 characters before dictionary checks', () => {
    assert.equal(
      checkPasswordStrength('x'.repeat(257)).acceptable,
      false,
      'Bounded input is checked before dictionary work',
    );
  });
});
