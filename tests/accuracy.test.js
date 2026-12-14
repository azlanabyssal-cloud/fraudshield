'use strict';
// One test per fix in the accuracy rework: each false alarm that was fixed at its cause, each scam pattern that used to be
// missed, the three link bugs, the typo reader, and the evaluation script itself. Every "caught" case has an honest
// look-alike beside it that must stay quiet, so a rule cannot pass by flagging everything.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { execFileSync } = require('child_process');
require('../lib/urlmodel.js');
const M = require('../lib/msgcheck.js');
const L = require('../lib/linkcheck.js');
const core = require('../lib/core.js');

const run = s => M.analyzeMessage(s);
const flagged = s => run(s).level !== 'nothing';
const fires = (id, s) => run(s).codes.includes(id);

test('false alarm 1: "click the link" is only a warning sign beside a reason to act', () => {
  assert.equal(run("Click the link to join today's Google Meet class: https://meet.google.com/abc-defg-hij").level, 'nothing');
  assert.ok(!fires('click-link', 'Click here to see the photos from the trip'));
  assert.ok(fires('click-link', 'Click the link to update your KYC'));
  assert.ok(fires('click-link', 'Tap here to claim your reward'));
});

test('false alarm 2: "work from home" and "part-time job" need money attached to count as a job scam', () => {
  assert.equal(run('Team, tomorrow is work from home for everyone. Standup at 10 on Teams.').level, 'nothing');
  assert.equal(run('Our college placement cell has a part time job board, check it on Monday').level, 'nothing');
  assert.ok(fires('task-job', 'Work from home and earn 3000 daily, just like videos'));
  assert.ok(fires('task-job', 'We are hiring part-time workers, salary 5000/day, simple online work'));
  assert.ok(fires('task-job', 'Earn 12000 per week from home. Just rate hotels on Google Maps.'));
});

test('false alarm 3: talking about KBC or a lottery is not a prize scam; a claim aimed at you is', () => {
  assert.equal(run('Did you watch KBC last night? That contestant won 50 lakh!').level, 'nothing');
  assert.equal(run('The state lottery results were in the newspaper today').level, 'nothing');
  assert.ok(fires('prize', 'KBC lottery winner! Contact our manager on WhatsApp to claim'));
  assert.ok(fires('prize', 'आप लॉटरी जीत गए हैं, इनाम पाने के लिए फीस भेजें'));
});

test('false alarm 4: an Aadhaar copy for a form is a document, not a secret; an Aadhaar number or OTP ask still is', () => {
  assert.equal(run('Hey can you send me your Aadhaar copy for the hostel form, warden asked').level, 'nothing');
  assert.ok(!fires('ask-secret', 'Please send the Aadhaar xerox to the office'));
  assert.ok(fires('ask-secret', 'Please share your Aadhaar number now'));
  assert.ok(fires('ask-secret', 'Please send your Aadhaar and OTP to verify'));
});

test('link bug 1: a page on Amazon\'s hosting service (S3) is not Amazon, and a bank name there is impersonation', () => {
  assert.equal(L.analyzeUrl('https://sbi-kyc.s3.amazonaws.com/login.html').level, 'scam');
  assert.notEqual(L.analyzeUrl('https://my-bucket.s3.amazonaws.com/report.pdf').level, 'official');
  assert.equal(L.analyzeUrl('https://www.amazon.in/gp/your-account').level, 'official');
  for (const u of ['https://hdfc-netbanking.web.app/login', 'https://sites.google.com/view/sbi-kyc-update', 'https://docs.google.com/forms/d/x']) assert.notEqual(L.analyzeUrl(u).level, 'official', u);
  assert.equal(run('Your SBI account is blocked. Verify KYC now: https://sbi-kyc.s3.amazonaws.com/login.html').level, 'scam');
});

test('link bug 2: every link in a message is checked and the worst one decides', () => {
  const r = run('Official site is sbi.co.in but for faster KYC update use http://sbi-kyc-fast.xyz/login now');
  assert.equal(r.level, 'scam'); assert.equal(r.links.length, 2); assert.match(r.evidence.find(e => e.id.startsWith('link-')).quote, /sbi-kyc-fast/);
  assert.deepEqual(core.findLinksIn('a.com b.com a.com', 10), ['a.com', 'b.com'], 'each link once');
  assert.equal(core.findLinksIn('x.com '.repeat(50), 10).length, 1);
  assert.equal(core.findLinksIn(Array.from({ length: 50 }, (_, i) => 'site' + i + '.com').join(' '), 10).length, 10, 'at most ten links are checked');
});

test('link bug 3: a scam padded past 4,000 characters is still read', () => {
  const padded = 'Hello friend, hope you are well. '.repeat(150) + ' Share your OTP now or your account will be blocked today.';
  assert.ok(padded.length > 4000);
  assert.ok(flagged(padded));
  const t0 = Date.now(); run('word '.repeat(40000)); assert.ok(Date.now() - t0 < 1500, 'a 200,000-character paste still returns quickly');
});

test('real links are called real, including short ones, and unknown ones get a verdict that leans one way', () => {
  for (const u of ['https://meet.google.com/abc', 'https://youtu.be/x', 'https://github.com/a/b', 'https://www.linkedin.com/in/x', 'https://zoom.us/j/1', 'https://www.dhl.com/in-en', 'https://gprec.ac.in', 'https://echallan.parivahan.gov.in']) assert.equal(L.analyzeUrl(u).level, 'official', u);
  const plain = L.analyzeUrl('https://random-shop.com');
  assert.equal(plain.level, 'unverified'); assert.match(plain.headline, /I don't know this site/); assert.doesNotMatch(plain.headline, /No warning signs/); assert.doesNotMatch(plain.headline, /either way/);
  for (const u of ['https://dhl-in-delivery.com/pay', 'https://echallan-parivahan.in/pay', 'https://fedex-customs-clearance.com/pay']) assert.notEqual(L.analyzeUrl(u).level, 'unverified', u);
});

test('typos and shorthand are read as the word they mean, and the quote is still the original text', () => {
  assert.equal(M.spell('blokced'), 'blocked'); assert.equal(M.spell('immediatly'), 'immediately'); assert.equal(M.spell('verfy'), 'verify');
  assert.equal(M.spell('shared'), 'shared', 'a longer word is never cut down to a shorter keyword');
  assert.equal(M.spell('dinner'), 'dinner', 'a different first letter is never a typo');
  const r = run('Ur a/c will be blokced, pls verfy KYC immediatly');
  assert.ok(r.level !== 'nothing');
  const norm = core.normalize('Ur a/c will be blokced, pls verfy KYC immediatly').toLowerCase();
  for (const e of r.evidence) for (const part of e.quote.split(' … ')) assert.ok(norm.includes(part), part);
});

test('scam patterns that used to be missed are caught, each beside a look-alike that stays quiet', () => {
  const pairs = [
    ['A parcel in your name containing 200g MDMA has been seized by customs. Press 1 to speak to the officer.', 'Your parcel has been delivered. Rate your courier.'],
    ['Hi I sent 5000 to your PhonePe by mistake, please check and return it', 'I sent the notes to your email, please check'],
    ['Sir I have sent request of Rs 2000 for cashback, just enter your UPI PIN to receive the amount', 'Enter your UPI PIN to pay the electricity bill'],
    ['Mom this is my new number, urgently need 15000, please send to rahul.k@ybl', 'Hi, this is my new number, save it'],
    ['Pay Rs 1999 file charge to get the disbursal of your instant personal loan, low CIBIL ok', 'Your home loan EMI of Rs 12,400 is due on the 5th'],
    ['Dear Customer, your account has been debited Rs. 49,999. If not done by you, call 9123456780', 'Rs 2,000 debited from A/c XX1234. If not you, call 1930 or your bank.'],
    ['Traffic e-challan of Rs 500 is pending against your vehicle. Pay now to avoid court: http://echallan-parivahan.in/pay', 'A challan of Rs 500 is pending for your vehicle. Check and pay at echallan.parivahan.gov.in'],
    ['Your number has been selected for Rs 5000 cashback from PhonePe. Collect now', 'You have been selected for the second round of the interview'],
    ['Investment opportunity: invest 10,000 and get 50,000 in 7 days. 100% safe.', 'I invested 10,000 in a mutual fund last year'],
    ["I am army officer, I'll send money via QR, just scan it.", 'Scan the QR at the counter to pay the canteen bill'],
    ['Your gas subsidy is pending. Install Indane Subsidy app from link to receive Rs 300', 'Install the app from the Play Store to track your order'],
    ['Your WhatsApp will be banned. Verify your number by sending the 6 digit code you received', 'Your WhatsApp code is 123-456. Do not share this code.'],
    ['Sir aapka OTP aaya hoga, wo bata dijiye verification ke liye', 'OTP kisi ko mat batana'],
    ['OTP vachindi kada, adi cheppandi sir verification kosam', 'Mee OTP evariki cheppakandi'],
    ['Mee current bill pending undi, ivala rathri connection cut chestharu, ee number ki call cheyyandi 9123498765', 'Repu current undadu, maintenance pani'],
    ['Hello beta, uncle bol raha hu, maine 20000 bhej diye galti se 2000 ki jagah, 18000 wapas bhej do', 'Galti se tumhe file bhej di, ignore karo']
  ];
  for (const [scam, honest] of pairs) { assert.ok(flagged(scam), 'missed: ' + scam); assert.equal(run(honest).level, 'nothing', 'false alarm: ' + honest); }
});

test('greetings and introductions in English, Hindi and Telugu get a short self-introduction, never a verdict', () => {
  for (const t of ['hi', 'Hii', 'hlo', 'Good morning', 'Namaskaram', 'Assalamualaikum', 'kaise ho bhai', 'ela unnaru anna', 'who are you', 'Hello, I am Ravi']) {
    assert.equal(run(t).level, 'nothing', t);
  }
  assert.match(core.matchSmallTalk('hii').reply(null)[0], /FraudShield/);
  assert.match(core.matchSmallTalk('kaise ho').reply()[0], /Paste it here/);
  assert.equal(core.extractIntroducedName('mera naam Ravi hai'), 'Ravi');
  assert.equal(core.extractIntroducedName('naa peru Sai'), 'Sai');
  for (const t of ['hi', 'how are you', 'who are you']) assert.ok(core.matchSmallTalk(t).reply().join(' ').length < 260, t + ': the answer is short');
});

test('the evaluation script runs from a clean checkout and prints a confusion matrix, precision, recall, F1 and latency', () => {
  const out = execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'eval_sets.js')], { encoding: 'utf8' });
  for (const want of [/held-out, clean/, /held-out, messy/, /confusion\s+TP \d+\s+FN \d+\s+FP \d+\s+TN \d+/, /precision [\d.]+%\s+recall [\d.]+%\s+F1 [\d.]+%/, /latency per item\s+median/, /real links named as the real site/]) assert.match(out, want);
  const held = require('../eval/messages.heldout.json');
  assert.ok(held.clean.scams.length >= 50 && held.clean.genuine.length >= 40 && held.messy.scams.length >= 25, 'the held-out set is large enough to mean something');
});

test('the new conditions only ever add evidence: words added after a scam never hide it', () => {
  const scams = ['To receive your cashback enter UPI PIN to receive the amount', 'Install this app from link to get your refund', 'Your KYC is pending, click the link to update'];
  const extra = ['Pay your electricity bill on time.', 'Download it from the Play Store.', 'Thanks, see you at the meeting.', 'Fee payment last date is 15 Oct'];
  for (const a of scams) for (const b of extra) assert.ok(run(a + ' ' + b).score >= run(a).score, a + ' + ' + b);
});

test('a phone number or a bare number pasted into the link box is not called a scam link', () => {
  for (const u of ['42', '9876543210', 'http://1234']) assert.equal(L.analyzeUrl(u).level, 'unverified', u);
  assert.equal(L.analyzeUrl('http://1.2.3.4/login').level, 'scam', 'a real dotted IP address is still a warning sign');
});
