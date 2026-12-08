import assert from 'node:assert/strict';
import { checkPasswordStrength } from '../src/client/auth/password-strength.js';
assert.equal(checkPasswordStrength('').acceptable, false);
assert.equal(checkPasswordStrength('password').acceptable, false);
assert.equal(
  checkPasswordStrength('a'.repeat(100)).acceptable,
  false,
  'Length alone is not strength',
);
assert.equal(
  checkPasswordStrength('Z8!qT5@mR2').acceptable,
  true,
  'An acceptable password can be shorter than 12 characters',
);
assert.equal(checkPasswordStrength('correct-horse-battery-staple-orchid-42').acceptable, true);
assert.equal(
  checkPasswordStrength('x'.repeat(257)).acceptable,
  false,
  'Bounded input is checked before dictionary work',
);
console.log(
  'Password strength: predictable long passwords rejected, short strong passwords accepted, maximum input guarded.',
);
