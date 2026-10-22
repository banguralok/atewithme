// The code generator used by the real-API probe: RFC 6238's own test vectors (the secret is the ASCII text "12345678901234567890").
import test from 'node:test';
import assert from 'node:assert/strict';
import { totp, base32Decode } from './helpers/totp.mjs';

const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';   // base32 of "12345678901234567890"

test('the six-digit codes match the published test vectors', () => {
  for (const [seconds, want] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']]) {
    assert.equal(totp(SECRET, { time: seconds * 1000 }), want, `at ${seconds}`);
  }
});

test('base32 text decodes to its bytes, ignoring spaces, dashes and case', () => {
  assert.equal(base32Decode(SECRET).toString(), '12345678901234567890');
  assert.equal(base32Decode('gezd gnbv-GY3TQOJQ').toString(), '1234567890');
  assert.throws(() => base32Decode('not-base32!1'));
});

test('a code is valid for its 30 seconds and the next code differs', () => {
  assert.equal(totp(SECRET, { time: 30_000 }), totp(SECRET, { time: 59_999 }));
  assert.notEqual(totp(SECRET, { time: 30_000 }), totp(SECRET, { time: 60_000 }));
});
