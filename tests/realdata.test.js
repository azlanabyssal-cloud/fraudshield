'use strict';
// Behaviour added after testing against real-world data (public SMS spam corpus, live phishing feeds, popular-site lists).
// Every example here is written by hand in the shape of what those sets contained; none is copied from them.
const test = require('node:test');
const assert = require('node:assert/strict');
require('../lib/urlmodel.js');
const L = require('../lib/linkcheck.js');
const M = require('../lib/msgcheck.js');
const core = require('../lib/core.js');
const K = require('../lib/knowledge.js');

const link = u => L.analyzeUrl(u);
const warned = r => r.level === 'scam' || r.level === 'suspicious';

test('delivery-network plumbing is explained, not called a scam', () => {
  const r = link('https://e1234.dscb.akamaiedge.net/');
  assert.equal(r.level, 'unverified');
  assert.ok(r.codes.includes('cdn'));
  assert.match(r.headline, /content-delivery address/);
});

test('a brand name inside a longer name is a caution on its own, a warning with more beside it', () => {
  const alone = link('https://amazonia-travel.com/');
  assert.equal(alone.level, 'unverified');
  assert.match(alone.headline, /Amazon/);
  assert.ok(warned(link('https://amazonia-verify-login.top/')));
});

test('strict brands: a bank or wallet name on a stranger\'s domain is a warning', () => {
  for (const u of ['https://paypal-resolution-center.com/', 'https://metamask-restore.org/', 'https://sbi-kyc-update.in/']) assert.ok(warned(link(u)), u);
});

test('the company\'s own extra domains are official', () => {
  for (const u of ['https://www.primevideo.com/', 'https://assets.nflxext.com/', 'https://www.office365.com/', 'https://is1-ssl.mzstatic.com/']) assert.equal(link(u).level, 'official', u);
});

test('names customers rent under an official domain are never official', () => {
  assert.notEqual(link('https://anything.westeurope.cloudapp.azure.com/').level, 'official');
  assert.notEqual(link('https://goo.gl/abc123').level, 'official');
});

test('a page on a free host needs two signs beside the host before it warns', () => {
  assert.equal(link('https://myportfolio.pages.dev/').level, 'unverified');
  assert.ok(warned(link('https://secure-wallet-restore-8x7k2.pages.dev/')));
  assert.equal(link('https://metamask-wallet-restore.pages.dev/').level, 'scam');
  // one kind of sign alone (only action words) stays a caution: popular real apps on these hosts carry such words too
  assert.equal(link('https://login-verify-account.workers.dev/').level, 'unverified');
});

test('an IP written into a dynamic-DNS name counts', () => {
  const r = link('https://10.20.30.40.nip.io/login');
  assert.ok(r.codes.includes('ip-in-name'));
});

test('prize, points and closed-today messages written in new words are caught', () => {
  const cases = [
    'Congratulations! You have been selected to receive a Rs 25,000 cash prize. Call 9123456780 to claim before Friday.',
    'You have won a guaranteed holiday voucher. Text YES to 56789 to collect it.',
    'Your 4,250 reward points worth Rs 1,062 expire today. Redeem now at sbirwd-points.top',
    'Your account has been restricted. Verify today to avoid closure: axis-secure-check.com',
  ];
  for (const s of cases) assert.ok(warned(M.analyzeMessage(s)), s);
});

test('ordinary messages with the same words stay quiet', () => {
  const ok = [
    'Did you win the match yesterday? Call me when you are free.',
    'The shop is closed today, we can go tomorrow.',
    'Points table update: India 8 points, Australia 6.',
  ];
  for (const s of ok) assert.ok(!warned(M.analyzeMessage(s)), s);
});

test('a name is only taken when the person actually introduces themselves', () => {
  for (const s of ["I'm already back home", 'im fine', 'I am going to the market', 'I am tired of this']) assert.equal(core.extractIntroducedName(s), null, s);
  assert.equal(core.extractIntroducedName('hi i am ravi'), 'Ravi');
  assert.equal(core.extractIntroducedName("I'm Azlan, can you help"), 'Azlan');
});

test('a friendly message about missing someone is not a question about accuracy', () => {
  const r = K.route('Just checking in on you. Really do miss seeing Jeremiah');
  assert.ok(!r || r.entry.id !== 'accuracy');
  assert.equal(K.route('do you miss scams?').entry.id, 'accuracy');
});
