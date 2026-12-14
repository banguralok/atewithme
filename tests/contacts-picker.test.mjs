// "Share with" without typing: the iPhone app's own contact picker (owner's decision 2026-12-12, memory project_contacts_picker_decision).
// What is proved here: js/contacts.js uses the native picker only in the iPhone app from build 2 (build 1 does not have it), hands back
// only what the picker returned, never throws, and still honours the Profile switch; and the iPhone side is the system picker with no
// permission string. What a test cannot reach: the picker itself on a phone, which is checked by hand in TestFlight.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SRC = read('js/contacts.js');

// platform: 'ios' | 'android' | null (a browser); build: what App.getInfo() says; picker: the native plugin (or undefined)
function load({ platform = 'ios', build = 2, picker, browserApi = false, profile, getInfoThrows = false } = {}) {
  const calls = [];
  const plugins = {
    App: { getInfo: async () => { if (getInfoThrows) throw new Error('x'); return { build: String(build) }; } },
    ContactsPicker: picker === undefined ? { pick: async (o) => { calls.push(o); return { contacts: [{ name: ' Asha Rao ', tel: '+91 98765 43210', email: 'asha@example.com' }] }; } } : picker,
  };
  const win = platform === null ? {} : {
    Capacitor: { isNativePlatform: () => true, getPlatform: () => platform, registerPlugin: (n) => plugins[n] },
  };
  const ctx = { window: win, navigator: browserApi ? { contacts: { select: async () => [{ name: ['Browser Person'], tel: ['123'], email: [] }] } } : {} };
  if (browserApi) ctx.window.ContactsManager = function ContactsManager() {};
  if (profile !== undefined) ctx.AteWithMeProfile = { get: () => profile };
  vm.createContext(ctx);
  const C = vm.runInContext(`${SRC}\n;AteWithMeContacts`, ctx);
  return { C, calls, plugins };
}

test('the iPhone app, build 2 or later, has the native picker; build 1 does not, so the typing box stays', async () => {
  const two = load({ build: 2 }); await two.C.ready(); assert.equal(two.C.isSupported(), true);
  const nine = load({ build: 9 }); await nine.C.ready(); assert.equal(nine.C.isSupported(), true);
  const one = load({ build: 1 }); await one.C.ready(); assert.equal(one.C.isSupported(), false, 'build 1 has no such plugin');
  const unreadable = load({ getInfoThrows: true }); await unreadable.C.ready(); assert.equal(unreadable.C.isSupported(), false);
  const noPlugin = load({ picker: null }); await noPlugin.C.ready(); assert.equal(noPlugin.C.isSupported(), false);
  const notYet = load({ build: 2 });
  assert.equal(notYet.C.isSupported(), false, 'before the build is known the answer is no, never a button that cannot work');
});

test('Android, and a plain browser without the API, do not claim a native picker', async () => {
  const android = load({ platform: 'android' }); await android.C.ready(); assert.equal(android.C.isSupported(), false);
  const web = load({ platform: null }); await web.C.ready(); assert.equal(web.C.isSupported(), false);
  const chrome = load({ platform: null, browserApi: true }); await chrome.C.ready(); assert.equal(chrome.C.isSupported(), true, 'Chrome on Android keeps working as before');
  assert.deepEqual(JSON.parse(JSON.stringify(await chrome.C.pick({ multiple: false }))), [{ name: 'Browser Person', tel: '123', email: '' }]);
});

test('pick: asks the native picker for one or several, returns only name, phone and email as plain trimmed text', async () => {
  const w = load();
  const one = await w.C.pick({ multiple: false });
  assert.deepEqual(JSON.parse(JSON.stringify(w.calls)), [{ multiple: false }]);
  assert.deepEqual(JSON.parse(JSON.stringify(one)), [{ name: 'Asha Rao', tel: '+91 98765 43210', email: 'asha@example.com' }]);
  await w.C.pick({ multiple: true });
  assert.deepEqual({ ...w.calls[1] }, { multiple: true });
  await w.C.pick();
  assert.deepEqual({ ...w.calls[2] }, { multiple: false }, 'one contact unless several are asked for');
  const odd = load({ picker: { pick: async () => ({ contacts: [null, 5, { name: 7, tel: { x: 1 }, email: 'ok@x.com', note: 'secret', birthday: '1990' }, { name: 'x'.repeat(400) }] }) } });
  const out = JSON.parse(JSON.stringify(await odd.C.pick({ multiple: true })));
  assert.deepEqual(out[0], { name: '', tel: '', email: 'ok@x.com' }, 'anything but name, phone and email is dropped, non-text is ignored');
  assert.equal(out[1].name.length, 254, 'and nothing is longer than an email address can be');
  assert.equal(out.length, 2);
});

test('pick: a cancelled picker, an empty answer, a failure or a missing plugin all give an empty list and never throw', async () => {
  for (const picker of [{ pick: async () => ({ contacts: [] }) }, { pick: async () => ({}) }, { pick: async () => undefined }, { pick: async () => { throw new Error('cancelled'); } }]) {
    assert.deepEqual(JSON.parse(JSON.stringify(await load({ picker }).C.pick({ multiple: false }))), []);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(await load({ build: 1 }).C.pick({ multiple: false }))), [], 'build 1: nothing, and no call to a plugin it lacks');
});

test('the Profile switch still hides the feature everywhere', async () => {
  const off = load({ profile: { contactsAccessEnabled: false } }); await off.C.ready();
  assert.equal(off.C.isSupported(), false);
  assert.deepEqual(JSON.parse(JSON.stringify(await off.C.pick({ multiple: false }))), []);
  assert.equal(off.calls.length, 0, 'the picker is never opened while it is switched off');
  const on = load({ profile: { contactsAccessEnabled: true } }); await on.C.ready(); assert.equal(on.C.isSupported(), true);
});

test('iPhone side: the system picker, registered, in the project, and no permission string (the address book is never given to the app)', () => {
  const swift = read('ios/App/App/ContactsPickerPlugin.swift');
  assert.match(swift, /CNContactPickerViewController\(\)/, "iOS's own picker");
  assert.match(swift, /jsName = "ContactsPicker"/);
  assert.doesNotMatch(swift, /CNContactStore|requestAccess|unifiedContacts|enumerateContacts|URLSession|URLRequest/, 'no address-book access, no network');
  // iOS picks single or multiple choice by which delegate method EXISTS: a delegate with the "several" method never gets the "one"
  // callback, so single choice ("Share with") would never answer. Each mode must be its own class with only its own method.
  const single = swift.slice(swift.indexOf('class SinglePickerDelegate'), swift.indexOf('class MultiPickerDelegate'));
  const multi = swift.slice(swift.indexOf('class MultiPickerDelegate'));
  assert.ok(single.includes('didSelect contact: CNContact') && !/\[CNContact\]/.test(single), 'single choice: only the one-contact method');
  assert.ok(multi.includes('didSelect contacts: [CNContact]') && !/didSelect contact: CNContact/.test(multi), 'multiple choice: only the several-contacts method');
  assert.match(swift, /multiple \? MultiPickerDelegate\(done: done\) : SinglePickerDelegate\(done: done\)/);
  assert.match(swift, /phoneNumbers\.first/); assert.match(swift, /emailAddresses\.first/);
  assert.doesNotMatch(swift, /birthday|postalAddresses|note\b|imageData|socialProfiles|urlAddresses|relations/, 'only name, phone and email are read');
  assert.match(read('ios/App/App/MainViewController.swift'), /registerPluginInstance\(ContactsPickerPlugin\(\)\)/);
  const project = read('ios/App/App.xcodeproj/project.pbxproj');
  assert.ok((project.match(/ContactsPickerPlugin\.swift/g) || []).length >= 5, 'a build file, a file reference, the group and the sources list');
  assert.doesNotMatch(read('ios/App/App/Info.plist'), /NSContactsUsageDescription/, 'the system picker needs none');
});

test('the iPhone build is 1.0.2, build 3: it carries the native picker, the location text and app links of 1.0.1, plus the new store search text', () => {
  const project = read('ios/App/App.xcodeproj/project.pbxproj');
  assert.equal((project.match(/CURRENT_PROJECT_VERSION = 3;/g) || []).length, 2);
  assert.equal((project.match(/MARKETING_VERSION = 1\.0\.2;/g) || []).length, 2);
  assert.doesNotMatch(project, /CURRENT_PROJECT_VERSION = [12];|MARKETING_VERSION = 1\.0(\.1)?;/);
});
