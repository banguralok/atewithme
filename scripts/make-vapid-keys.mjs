// Makes the key pair that lets 8w/me send push notifications to browsers (supabase/PUSH_SETUP.md).
//
//   node scripts/make-vapid-keys.mjs
//
// It prints two lines in your own terminal and writes nothing anywhere. The PUBLIC key goes into js/push-config.js (it is meant to be
// public). The PRIVATE key goes only into the send-push function's secrets in the Supabase dashboard. Never paste the private key into a
// chat, a file in this project or a commit.
import { generateKeyPairSync, createECDH } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export function makeKeys() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = privateKey.export({ format: 'jwk' });
  const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url');
  return { publicKey, privateKey: jwk.d };
}

// The public key that belongs to a private one: how a pair can be checked.
export function publicFrom(privateKey) {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.from(privateKey, 'base64url'));
  return ecdh.getPublicKey().toString('base64url');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { publicKey, privateKey } = makeKeys();
  console.log('\nPUBLIC key  (goes into js/push-config.js as vapidPublicKey; safe to share):');
  console.log(publicKey);
  console.log('\nPRIVATE key (goes ONLY into the Supabase function secret VAPID_PRIVATE_KEY; never share, never paste into a chat or a file):');
  console.log(privateKey);
  console.log('\nKeep this window to hand until both are saved; the script does not store them.\n');
}
