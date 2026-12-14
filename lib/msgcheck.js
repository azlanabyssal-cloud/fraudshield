/* FraudShield message check. Reads a pasted SMS, WhatsApp message or a description of a call and answers three things:
   what scam it resembles, which exact words gave it away, and what to do next.

   It is a rule list, not a model, and it says so. Every rule names the phrase it matched, so a verdict can be argued with.
   It never says a message is genuine: the best it can report is that it found no known pattern. A message can be dangerous
   and match nothing here, and a person asking is usually asking because something felt wrong.

   The rules come from the scam patterns documented on the site and in public advisories. They were written before any
   benchmark was run against them and are not tuned on one (ADR-0013). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'), require('./linkcheck.js'), require('./hinglish.js'));
  else root.FraudShieldMessage = factory(root.FraudShieldCore, root.FraudShieldLink, root.FraudShieldHinglish);
}(typeof self !== 'undefined' ? self : this, function (Core, Link, Hin) {
'use strict';

const WILDCARD = '￿';           // what Core.normalize leaves for a swapped character such as the @ in p@ssword
const LEVELS = ['scam', 'suspicious', 'nothing'];
const MAX_CHARS = 4000;

/* ---------- reading the text ---------- */
// Real messages are typed fast on a phone: "ur a/c", "pls", "recieve", "blokced", "verfy". Before any rule runs, each word is
// mapped to the word it was meant to be, so that one rule covers every spelling. The quote shown to the reader is always the
// original text: a token keeps its position in the message, only its reading changes.
const SHORTHAND = { ur: 'your', u: 'you', yr: 'your', pls: 'please', plz: 'please', plzz: 'please', amt: 'amount', txn: 'transaction', acc: 'account', acct: 'account',
  msg: 'message', nd: 'and', bcoz: 'because', bcz: 'because', coz: 'because', recieve: 'receive', recieved: 'received', reciever: 'receiver', immediatly: 'immediately', imediately: 'immediately',
  pasword: 'password', passwrd: 'password', pwd: 'password', otpp: 'otp', mob: 'mobile', mobno: 'mobile', whatsap: 'whatsapp', watsapp: 'whatsapp', whtsapp: 'whatsapp', aadhar: 'aadhaar', adhaar: 'aadhaar', adhar: 'aadhaar',
  tmrw: 'tomorrow', tmr: 'tomorrow', tdy: 'today', '2day': 'today', govt: 'government', cust: 'customer', dept: 'department' };
// Words that carry a scam rule. A typo is mapped onto one of these only when it is ONE edit away (a wrong, missing or swapped
// letter), starts with the same letter, the word has at least six letters, and the typo is not longer than the word: "shared" must never become
// "share", and "dinner" never "winner". Lookup is O(K * L) per word, K the keys with that first letter and L <= 15, and cached.
const KEYWORDS = ['blocked', 'suspended', 'verify', 'verification', 'update', 'account', 'immediately', 'urgent', 'urgently', 'refund', 'cashback', 'receive', 'received', 'lottery', 'congratulations',
  'password', 'customer', 'payment', 'transfer', 'transferred', 'mistake', 'mistakenly', 'accidentally', 'return', 'parcel', 'courier', 'customs', 'delivery', 'electricity', 'connection', 'disconnected',
  'investment', 'guaranteed', 'profit', 'selected', 'reward', 'rewards', 'expire', 'expired', 'details', 'number', 'please', 'processing', 'charges', 'release', 'deposit', 'registration', 'police',
  'arrest', 'warrant', 'contacts', 'family', 'friends', 'private', 'photos', 'install', 'download', 'telegram', 'whatsapp', 'approve', 'request', 'collect', 'credited', 'debited', 'aadhaar', 'officer',
  'department', 'narcotics', 'seized', 'illegal', 'passport', 'subsidy', 'challan', 'pending', 'penalty', 'insurance', 'disconnect', 'deactivated', 'kindly', 'amount', 'winning', 'jackpot'];
const KEY_BY_FIRST = new Map();
for (const k of new Set(KEYWORDS)) { if (!KEY_BY_FIRST.has(k[0])) KEY_BY_FIRST.set(k[0], []); KEY_BY_FIRST.get(k[0]).push(k); }
const KEY_SET = new Set(KEYWORDS);
// one edit or none: substitution, adjacent swap, or a single missing letter. Linear time, no table.
function oneEditShort(tok, key) {
  if (tok.length === key.length) {
    let i = 0; while (i < tok.length && tok[i] === key[i]) i++;
    if (i === tok.length) return true;
    if (tok.slice(i + 1) === key.slice(i + 1)) return true;                                           // one wrong letter
    return i + 1 < tok.length && tok[i] === key[i + 1] && tok[i + 1] === key[i] && tok.slice(i + 2) === key.slice(i + 2);   // two letters swapped
  }
  if (tok.length + 1 !== key.length) return false;                                                    // only a missing letter, never an extra one
  let i = 0; while (i < tok.length && tok[i] === key[i]) i++;
  return tok.slice(i) === key.slice(i + 1);
}
const spellCache = new Map();
function spell(tok) {
  if (SHORTHAND[tok] !== undefined) return SHORTHAND[tok];
  if (tok.length < 5 || KEY_SET.has(tok) || !/^[a-z]+$/.test(tok)) return tok;
  if (spellCache.has(tok)) return spellCache.get(tok);
  let fixed = tok;
  for (const k of KEY_BY_FIRST.get(tok[0]) || []) if (k.length >= 6 && Math.abs(k.length - tok.length) <= 1 && oneEditShort(tok, k)) { fixed = k; break; }
  if (spellCache.size < 5000) spellCache.set(tok, fixed);
  return fixed;
}

function prepareOne(clipped) {
  const text = Core.normalize(clipped).toLowerCase().replace(/(\d),(?=\d)/g, '$1');   // "5,000" is one number, not two words
  const tokens = [], re = /[a-z0-9￿₹]+(?:'[a-z]+)?|[ऀ-ऻऽ-ॿ]+/g;
  for (let m = re.exec(text); m; m = re.exec(text)) tokens.push({ t: m[0], s: m.index, e: m.index + m[0].length });
  // "a/c" is one word, account
  for (let i = 0; i + 1 < tokens.length; i++) if (tokens[i].t === 'a' && tokens[i + 1].t === 'c' && text.slice(tokens[i].e, tokens[i + 1].s) === '/') { tokens.splice(i, 2, { t: 'account', s: tokens[i].s, e: tokens[i + 1].e }); }
  for (const tk of tokens) { const f = spell(tk.t); if (f !== tk.t) { tk.raw = tk.t; tk.t = f; } }
  // The same text with every word read as corrected, and a map from its positions back to the message, so a regular
  // expression can match "your a/c will be blokced" and still quote exactly what the message says.
  let fix = '', at = 0; const map = [];
  for (const tk of tokens) {
    for (let i = at; i < tk.s; i++) { map.push(i); fix += text[i]; }
    for (let i = 0; i < tk.t.length; i++) { map.push(i < tk.e - tk.s ? tk.s + i : tk.e); fix += tk.t[i]; }
    at = tk.e;
  }
  for (let i = at; i < text.length; i++) { map.push(i); fix += text[i]; }
  map.push(text.length);
  return { raw: clipped, text, tokens, fix, map };
}
const prepare = raw => prepareOne(String(raw == null ? '' : raw).slice(0, MAX_CHARS));

// A token matches a word when it is the same length and differs only where the normaliser left a wildcard.
function same(tok, word) {
  if (tok.length !== word.length) return false;
  for (let i = 0; i < word.length; i++) if (tok[i] !== word[i] && tok[i] !== WILDCARD) return false;
  return true;
}
function phraseAt(ctx, i, words) {
  for (let k = 0; k < words.length; k++) if (i + k >= ctx.tokens.length || !same(ctx.tokens[i + k].t, words[k])) return false;
  return true;
}
// Every place a phrase occurs, as the text that matched.
function findPhrase(ctx, phrase) {
  const words = phrase.split(' '), hits = [];
  for (let i = 0; i + words.length <= ctx.tokens.length; i++) {
    if (phraseAt(ctx, i, words)) hits.push(ctx.text.slice(ctx.tokens[i].s, ctx.tokens[i + words.length - 1].e));
  }
  return hits;
}
const findAny = (ctx, phrases) => phrases.flatMap(p => findPhrase(ctx, p));
const findRegex = (ctx, re) => {
  const src = ctx.fix !== undefined ? ctx.fix : ctx.text, m = re.exec(src);
  if (!m) return [];
  if (src === ctx.text) return [m[0].trim()];
  const from = ctx.map[m.index], to = ctx.map[m.index + m[0].length - 1] + 1;
  return [ctx.text.slice(from, Math.max(from, to)).trim()];
};
const isAny = (tok, words) => words.some(w => same(tok, w));
// Romanised Hindi and Telugu, and Devanagari (lib/hinglish.js): spelling-insensitive phrases, quoted as evidence like any other.
const H = (ctx, id) => (Hin ? Hin.find(ctx, id) : []);

/* ---------- the rules ---------- */
const NEGATORS = ['not', 'never', 'dont', "don't", 'cant', "can't", 'cannot', 'without', 'nahi', 'nahin', 'mat', 'na', 'avoid', 'न', 'नहीं', 'मत'];
// In Hindi the negative comes after the verb ("share na karein" = do not share). Only a negative followed by a verb of that kind counts: "share karo, nahi to block" (or else) does not.
const NEG_AFTER = ['na', 'nahi', 'nahin', 'mat', 'न', 'नहीं', 'मत'], NEG_VERBS = ['kare', 'karein', 'karen', 'karna', 'dena', 'do', 'batana', 'batao', 'bataye', 'batayen', 'bhejna', 'bhejo', 'kijiye', 'kijiyega', 'dijiye', 'kariye', 'करें', 'करना', 'देना', 'बताएं', 'बताना', 'भेजें', 'भेजना', 'दें'];
// "enter" and "confirm" are left out on purpose: genuine OTP texts say "enter this code on the website". A request to hand it to someone is share, send, tell, give.
const ENTRY_VERBS = ['type', 'enter'];
const ASK_VERBS = ['share', 'send', 'give', 'tell', 'provide', 'forward', 'read', 'reply', 'sharing', 'sending', 'forwarding', 'telling', 'giving', 'dedo', 'batao', 'bhejo', 'bataiye', 'bataye', 'dijiye',
  'bhejiye', 'bhejiyega', 'batado', 'batayiye', 'batayen', 'batayein', 'dijie', 'cheppandi', 'cheppu', 'pampandi', 'pampu', 'pampinchandi', 'ivvandi', 'ivvu',
  'बताएं', 'बताइए', 'बताओ', 'भेजें', 'भेजिए', 'भेजो', 'दें', 'दीजिए', 'शेयर'];
// A bare stem is an order only with its helper: "bhej do", "bata dijiye". "bhej raha hu" is someone sending their own number, not asking for yours.
const ASK_STEMS = ['bhej', 'bata', 'de', 'dal', 'daal'], ASK_HELPERS = ['do', 'dijiye', 'dijiyega', 'dena', 'दो', 'दीजिए'];
// Two tiers. A PIN, CVV, password or card number is never a thing to hand over, so asking for one is conclusive on its own.
// An OTP or an Aadhaar number has rare honest uses (the delivery person at your door, a form you filled in), so it needs one more sign.
const CREDENTIALS = { words: ['pin', 'mpin', 'cvv', 'cvc', 'password', 'passcode', 'पिन', 'पासवर्ड'], pairs: [['card', 'number'], ['card', 'details'], ['bank', 'details'], ['account', 'number'], ['security', 'code'], ['upi', 'pin'], ['net', 'banking']] };
const CODES = { words: ['otp', 'aadhaar', 'aadhar', 'ओटीपी'], pairs: [['verification', 'code'], ['digit', 'code'], ['code', 'you'], ['code', 'received'], ['code', 'sent'], ['whatsapp', 'code'], ['login', 'code'], ['sms', 'code']] };
// "Send me your Aadhaar copy for the hostel form" asks for a document anyone sees at a counter, not for a secret.
const DOCUMENT_AFTER = ['copy', 'photocopy', 'xerox', 'photo', 'pic', 'scan', 'pdf', 'softcopy', 'card'];

// "Share your OTP" asks for it. "Do not share your OTP" is the bank doing its job, and must never be flagged.
function askFor(ctx, secrets) {
  const tk = ctx.tokens, hits = [];
  // Genuine delivery apps do tell you to give the OTP to the person at your door. That is the one honest case, and it only
  // excuses an ask in the same sentence: a scammer must not be able to buy an exemption by adding "delivery agent" elsewhere.
  const DOOR = ['partner', 'agent', 'executive', 'person', 'boy', 'associate'];
  const doorAt = [];
  for (let i = 0; i + 1 < tk.length; i++) if (same(tk[i].t, 'delivery') && isAny(tk[i + 1].t, DOOR)) doorAt.push(i);
  const sameSentence = (a, b) => !/[.!?\n]/.test(ctx.text.slice(tk[Math.min(a, b)].e, tk[Math.max(a, b)].s));
  const excusedByDoor = i => doorAt.some(d => sameSentence(i, d));
  const sameSentenceLoose = (a, b) => !/[.!?\n]/.test(ctx.text.slice(tk[Math.min(a, b)].e, tk[Math.max(a, b)].s));
  const isDocument = i => /^aadha+r$/.test(tk[i].t) && tk.slice(i + 1, i + 3).some(x => isAny(x.t, DOCUMENT_AFTER));
  const secretAt = i => (isAny(tk[i].t, secrets.words) && !isDocument(i)) || secrets.pairs.some(p => phraseAt(ctx, i, p));
  const negatedBefore = i => { for (let k = Math.max(0, i - 5); k < i; k++) if (isAny(tk[k].t, NEGATORS)) return true; return false; };
  const negatedAfter = i => { for (let k = i + 1; k <= Math.min(tk.length - 2, i + 2); k++) if (isAny(tk[k].t, NEG_AFTER) && isAny(tk[k + 1].t, NEG_VERBS)) return true; return false; };
  // a spelling variant of a Hindi verb (bhejo / bejo, batao / bataao) counts as the verb
  const canonVerbs = Hin ? new Set(ASK_VERBS.map(Hin.canon)) : null;
  // "enter / type" is how you pay in your own app, so it only counts as handing a secret over when the same sentence points somewhere else
  // (a link, a form, "here", a reply) or gives a scammer's reason (verify, receive, claim, unblock). This only ever adds evidence,
  // so extra words can never lower a score.
  const sentenceAround = i => { const t = ctx.text; let a = tk[i].s, b = tk[i].e; while (a > 0 && !/[.!?\n]/.test(t[a - 1])) a--; while (b < t.length && !/[.!?\n]/.test(t[b])) b++; return t.slice(a, b); };
  const entryOk = i => { const s = sentenceAround(i); return /\b(here|below|link|form|page|website|site|portal|reply|verify|verification|receive|claim|unblock|kyc|update|refund|reward|cashback)\b/.test(s); };
  const isAsk = i => (isAny(tk[i].t, ENTRY_VERBS) ? entryOk(i) : isAny(tk[i].t, ASK_VERBS)) || (!!canonVerbs && /^[a-z]+$/.test(tk[i].t) && canonVerbs.has(Hin.canon(tk[i].t))) || (i + 1 < tk.length && isAny(tk[i].t, ASK_STEMS) && isAny(tk[i + 1].t, ASK_HELPERS));
  for (let i = 0; i < tk.length; i++) {
    if (!isAsk(i) || negatedBefore(i) || negatedAfter(i)) continue;
    if (excusedByDoor(i) && tk.slice(Math.max(0, i - 3), i + 7).some(x => same(x.t, 'otp'))) continue;
    let end = -1;
    for (let j = i + 1; j <= Math.min(tk.length - 1, i + 6); j++) if (secretAt(j)) { end = j; break; }
    // Hindi and Telugu put the thing before the verb: "OTP aaya hoga, wo bata dijiye", "OTP vachindi kada, adi cheppandi". Up to 6 words back, same sentence.
    if (end < 0) for (let j = Math.max(0, i - 6); j < i; j++) if (secretAt(j) && sameSentenceLoose(j, i)) { end = i; break; }
    if (end >= 0) hits.push(ctx.text.slice(tk[Math.min(i, end)].s, tk[Math.max(i, end)].e));
  }
  return hits.slice(0, 1);
}

const AMOUNT = '(?:rs\\.?|₹|inr)?\\s?\\d{1,9}(?:\\.\\d+)?(?:\\s?/-)?';
const RULES = [
  { id: 'ask-credential', w: 5, family: 'otp', label: 'It asks you to hand over a PIN, CVV, password or card number. No genuine bank, officer or company ever asks for these.', find: ctx => askFor(ctx, CREDENTIALS) },
  { id: 'ask-secret', w: 3, family: 'otp', label: 'It asks you to hand over an OTP or an ID number. A bank or officer who needs your OTP is a thief: the code exists to prove it is you.', find: ctx => askFor(ctx, CODES) },
  { id: 'pay-to-receive', w: 3, family: 'fee', label: 'It asks you to pay first in order to receive, release or unlock something. A real refund, parcel or prize never costs you money first.',
    find: ctx => [...findAny(ctx, ['processing fee', 'registration fee', 'customs fee', 'customs charges', 'clearance fee', 'clearance charges', 'clearance charge', 'release fee', 'advance fee', 'refundable deposit', 'file charge', 'file charges', 'registration charges', 'gst charges', 'customs duty', 'insurance charges', 'activation fee', 'verification fee', 'security deposit', 'pay to claim', 'pay to release', 'pay to receive', 'deposit first', 'to unlock', 'unlock higher']),
      ...findRegex(ctx, new RegExp('\\b(?:pay|deposit|send|transfer)\\s+' + AMOUNT + '(?:\\s+\\w+){0,4}?\\s+(?:to|and|for)\\s+(?:release|claim|unlock|receive|get|avoid|activate|clear|verify|stop|disburse|confirm)\\b'))] },
  { id: 'upi-receive', w: 3, family: 'upi', label: 'It tells you to approve a request or enter your UPI PIN in order to RECEIVE money. A UPI PIN is only ever for paying.',
    find: ctx => findAny(ctx, ['approve the request to receive', 'enter upi pin to receive', 'enter pin to receive', 'accept the request to receive', 'approve the collect request', 'to receive it approve', 'approve the request in your upi app']).concat(findRegex(ctx, /\b(?:enter|type|put|approve|accept)\b[^.!?\n]{0,20}\b(?:upi\s+)?(?:pin|mpin)\b[^.!?\n]{0,40}\b(?:receive|get|credit|claim|cashback|refund|accept)\b|\b(?:receive|get|claim)\b[^.!?\n]{0,40}\b(?:enter|type|put)\b[^.!?\n]{0,15}\b(?:upi\s+)?(?:pin|mpin)\b/)) },
  { id: 'stay-on-call', w: 3, family: 'arrest', label: 'It tells you to stay on a call or video call. Real police and courts do not hold you on a video call, and there is no "digital arrest".',
    find: ctx => findAny(ctx, ['stay on the call', 'stay on this call', 'stay on the line', 'stay on this video call', 'stay on video call', 'do not disconnect', 'dont disconnect', 'do not hang up', 'dont hang up', 'keep your camera on']) },
  { id: 'secrecy', w: 3, family: 'arrest', label: 'It tells you to keep this secret from family and friends. Scammers isolate people so nobody can say "stop".',
    find: ctx => findAny(ctx, ['do not tell anyone', 'dont tell anyone', 'do not inform anyone', 'dont inform anyone', 'do not tell your family', 'dont tell your family', 'keep this confidential', 'keep it confidential', 'do not share this with anyone', 'strictly confidential']) },
  { id: 'install-app', w: 3, family: 'app', label: 'It pushes you to install an app or give someone remote access to your phone. That is how accounts are emptied while you watch.',
    // Remote-access apps and .apk files count anywhere. "Install the app" alone is ordinary advice; it counts only beside a scammer's reason
    // (from a link, to receive money, subsidy, KYC, customer care). The rule only ever adds evidence, so extra words never lower a score.
    find: ctx => [...findAny(ctx, ['anydesk', 'teamviewer', 'quicksupport', 'rustdesk', 'screen sharing app']), ...findRegex(ctx, /[a-z0-9_-]+\.apk\b/),
      ...findRegex(ctx, /\b(?:install|download)\b(?:\s+[a-z0-9]+){0,3}\s+(?:app|application)\b[^.!?\n]{0,40}(?:\bfrom\s+(?:this\s+|the\s+|below\s+)?link\b|\bto\s+(?:receive|get|claim)\s+(?:your\s+)?(?:₹|rs\b|inr|money|cash|cashback|refund|subsidy|amount|\d)|\b(?:subsidy|refund|kyc|remote|customer\s+care)\b)/)] },
  { id: 'task-job', w: 3, family: 'job', label: 'It offers money for easy tasks, likes or a part-time job. Pay-per-task offers on WhatsApp and Telegram are a known fraud that starts small and then asks for deposits.',
    find: ctx => {
      // a pay-per-task pitch, an earning rate ("salary 5000/day", "earn 12000 per week"), or rating and liking for money
      const strong = [...findAny(ctx, ['per task', 'earn daily', 'earn per day', 'like and earn', 'task and earn', 'youtube like', 'telegram task', 'rate hotels', 'review hotels', 'rate restaurants', 'like videos', 'subscribe and earn', 'prepaid task', 'merchant task']),
        ...findRegex(ctx, /\b(?:salary|earn|earning|earnings|income|kamao|kamai|payment)\b[^.!?\n]{0,15}?(?:₹|rs\.?|inr)?\s?\d[\d,]*\s*(?:\/-)?\s*(?:\/|per|a|every|daily|weekly|roz)\s*(?:day|daily|week|task|hour|hr|din|roz|month)?\b/)];
      // "work from home" and "part-time job" are ordinary office and campus words; they count only with money attached
      const ambient = findAny(ctx, ['work from home', 'part time job', 'part-time job', 'part time workers', 'part time work', 'online task', 'data entry job', 'online work', 'simple online work']).concat(H(ctx, 'taskJobAmbient'));
      const money = /(?:₹|\brs\.?|\binr|\brupees)\s?\d|\b\d{3,6}\s*(?:rs|rupees|\/-)|\b(?:earn|earning|earnings|income|salary|commission|kamao|kamai|paise|sampadinchandi|sampadhinchandi)\b/.test(ctx.fix);
      return strong.concat(money ? ambient : []);
    } },
  { id: 'investment', w: 3, family: 'invest', label: 'It promises guaranteed or very high returns. No genuine investment guarantees profit, and these groups end when you try to withdraw.',
    find: ctx => [...findAny(ctx, ['guaranteed return', 'guaranteed returns', 'guaranteed profit', 'double your money', 'daily profit', 'vip group', 'risk free', '100 profit', '100 safe', '100 guaranteed', 'sure shot', 'insider tip', 'no risk', 'zero risk']), ...findRegex(ctx, /\b\d{2,3}\s?%\s*(?:monthly|weekly|daily|returns?|profit)\b/),
      // "invest 10,000 and get 50,000 in 7 days": a promised multiple of the money, in days or weeks
      ...findRegex(ctx, /\b(?:invest|deposit|put|lagao|lagaiye)\b[^.!?\n]{0,12}?(?:₹|rs\.?|inr)?\s?\d[\d,]*\b[^.!?\n]{0,20}?\b(?:get|earn|receive|return|milega|milenge|paao|become)\b[^.!?\n]{0,12}?(?:₹|rs\.?|inr)?\s?\d[\d,]*\b[^.!?\n]{0,25}?\b(?:in|within|after|me|mein)\s+\d{1,3}\s*(?:days?|hours?|hrs?|weeks?|din|ghante)\b/)] },
  { id: 'prize', w: 3, family: 'prize', label: 'It says you have won something you never entered for. Lottery and lucky-draw messages are the oldest scam there is.',
    find: ctx => {
      const strong = findAny(ctx, ['you have won', 'you won', 'you are the winner', 'lucky draw', 'lucky winner', 'won a prize', 'reward points will expire', 'your number has won', 'your number has been selected']);
      // "Did you watch KBC last night?" is a chat about a TV show. The word counts only beside a claim, a fee, a contact or congratulations aimed at you.
      const weak = findAny(ctx, ['lottery', 'kbc', 'इनाम', 'लॉटरी']);
      const aimed = /\b(?:claim|congratulations|congrats|winner|prize money|selected|your number|manager|processing|fee|charges|contact|whatsapp|call)\b|बधाई|संपर्क|आप|जीत|फीस/.test(ctx.fix);
      // Exact phrases missed most real prize texts ("UR awarded a £2,000 bonus caller prize", "selected to receive a $350 award"). A win word near a prize
      // word or a sum of money counts when the message is aimed at the reader: it speaks to "you" or tells them to claim or call.
      const near = findRegex(ctx, /\b(?:won|win|winner|winning|awarded|selected|chosen|entitled|guaranteed)\b[^.!?\n]{0,60}?(?:(?:£|\$|€|₹|\brs\.?|\binr)\s?\d|\b\d[\d,]*\s?(?:pounds|dollars|rupees)\b|\b(?:prize|cash|reward|award|bonus|voucher|vouchers|gift|holiday|lottery|jackpot|iphone|car|trip)\b)|\b(?:prize|cash|reward|award|bonus|voucher|gift|holiday)\b[^.!?\n]{0,40}?\b(?:to\s+be\s+won|await(?:s|ing)?\s+(?:collection|you)|guaranteed|waiting\s+for\s+you)\b/);
      const toReader = /\b(?:you|your|you're|youre|yours)\b|\b(?:claim|call|txt|text|reply|collect|redeem)\b/.test(ctx.fix);
      return strong.concat(aimed ? weak : [], toReader ? near : []);
    } },
  // Each of the next four needs two separate signs, so that an ordinary message with one of the words in it is left alone:
  // a planned power cut (no demand), a friend with your wedding photos (no coercion), "scan the code to get your pass" (no money).
  { id: 'sextortion', w: 5, family: 'sextortion', label: 'It says someone has your video or photos, will send them to your contacts, and wants money or else. That is sextortion. They almost never have anything, and paying only brings more demands.',
    find: ctx => { const has = findRegex(ctx, /\b(?:recorded|recording|have|got|saved|captured)\b[^.!?\n]{0,30}\b(?:your|ur)\b[^.!?\n]{0,25}\b(?:video|videos|photos?|pictures?|nude|nudes|screenshots?|chat)\b/i), threat = findRegex(ctx, /\b(?:send|share|post|upload|viral|leak|forward|expose|show)\b[^.!?\n]{0,60}\b(?:contacts|friends|family|relatives|facebook|instagram|youtube|social media|everyone|all)\b/i), demand = findRegex(ctx, /\b(?:pay|payment|money|rs\.?|inr|upi|bitcoin|crypto|unless|otherwise|or else|else)\b|₹\s?\d/i);
      const hasH = H(ctx, 'hasVideo'), threatH = H(ctx, 'shareThreat'), demandH = H(ctx, 'demand');
      const h = (has.length ? has : hasH), t = (threat.length ? threat : threatH), d = (demand.length ? demand : demandH);
      return h.length && t.length && d.length ? [h[0] + ' … ' + t[0]] : []; } },
  { id: 'wrong-transfer', w: 3, family: 'misdirected', label: 'It says money was sent to you by mistake and asks you to send it back. Scammers do this with a fake credit message or a collect request, so that you pay out real money.',
    find: ctx => {
      const mistake = findRegex(ctx, /\b(?:accidentally|by mistake|mistakenly|galti se|wrongly)\b[^.!?\n]{0,70}\b(?:sent|transferred|paid|send|transfer|bheja|credited|chale gaye|chala gaya|ho gaye|ho gaya)\b|\b(?:sent|transferred|paid|credited)\b[^.!?\n]{0,50}\b(?:by mistake|mistakenly|accidentally|wrongly)\b/i);
      const money = findRegex(ctx, /\b(?:money|amount|payment|rupees|phonepe|gpay|paytm|upi|account|bank)\b|\brs\.?\s?\d|₹\s?\d/i);
      const toYou = findRegex(ctx, /\b(?:you|your|ur|aap\w*|tum\w*|tera|tere|teri)\b/i);   // the scam is addressed to the reader; "they will return it" is about someone else
      // an instruction to the reader to send it back, not a promise that someone else will ("they will return it by evening")
      const re = /\b(?:please|kindly|pls|plz)\s+(?:\w+\s+){0,3}?(?:return|send\s+(?:it\s+)?back|refund|give\s+(?:it\s+)?back|transfer\s+(?:it\s+)?back)\b|\b(?:return|send|give|transfer)\s+(?:it|the\s+money|my\s+money|the\s+amount|that)\s+back\b|\b(?:return|refund)\s+(?:it|the\s+money|my\s+money|the\s+amount)\b|\bsend\s+back\b|\brefund\s+me\b|\bwapas\s+(?:kar|bhej)/ig;
      let back = null, m;
      while ((m = re.exec(ctx.text))) if (!/\b(?:will|shall|would|they|he|she)\s*$/i.test(ctx.text.slice(Math.max(0, m.index - 14), m.index))) { back = m[0]; break; }
      const mistakeH = H(ctx, 'mistake').length && H(ctx, 'mistakeVerb').length ? [H(ctx, 'mistake')[0]] : [], backH = H(ctx, 'giveBack'), moneyH = findRegex(ctx, /\b(?:paise|paisa|rupaye|account|khate|dabbulu|dabbu)\b|\b\d{3,7}\b/i);   // "20000 bhej diye": in a Hindi mistake-and-return message a bare number is the amount
      const said = mistake.length ? mistake : mistakeH, returned = back || (backH.length ? backH[0] : null);
      // a Hindi or Telugu imperative ("wapas bhej do", "tirigi pampandi") is itself addressed to the reader
      return said.length && (money.length || moneyH.length) && (toYou.length || backH.length) && returned ? [said[0] + ' … ' + returned] : [];
    } },
  { id: 'qr-receive', w: 3, family: 'upi', label: 'It tells you to scan a QR code in order to RECEIVE money. A QR code is only ever scanned to pay; scanning one never brings money in.',
    find: ctx => { const m = findRegex(ctx, /\bscan\b[^.!?\n]{0,40}\b(?:qr|code)\b[^.!?\n]{0,60}\b(?:receive|accept|claim|credit|cashback|refund|collect)\b|\b(?:receive|accept|claim|collect)\b[^.!?\n]{0,40}\bscan\b[^.!?\n]{0,25}\b(?:qr|code)\b/i), money = findRegex(ctx, /\b(?:money|cash|cashback|refund|amount|payment|prize|reward|rupees|credit)\b|\brs\.?\s?\d|₹\s?\d/i);
      if (m.length && money.length) return m;
      const scanH = H(ctx, 'scanReceive'), recvH = H(ctx, 'receiveWord');   // "QR scan karke paise receive karo"
      return scanH.length && recvH.length ? [scanH[0] + ' … ' + recvH[0]] : []; } },
  // A drugs or passports parcel "seized in your name" is the opening of almost every digital-arrest call.
  { id: 'illegal-parcel', w: 3, family: 'arrest', label: 'It says a parcel in your name holds drugs, passports or other illegal items and has been seized. This is how fake "customs" and "narcotics" calls begin.',
    find: ctx => { const box = findRegex(ctx, /\b(?:parcel|package|courier|shipment|consignment|fedex|dhl|bluedart)\b/), bad = findRegex(ctx, /\b(?:seized|confiscated|drugs?|mdma|narcotics?|ganja|cocaine|heroin|illegal|contraband|fake passports?|\d+\s+passports)\b/);
      return box.length && bad.length ? [box[0] + ' … ' + bad[0]] : []; } },
  // "Mom, this is my new number" followed by a request for money: the family-impersonation message.
  { id: 'new-number', w: 3, family: 'impersonation', label: 'It claims to be someone you know writing from a new number, and asks for money. Call the person on their old number before you send anything.',
    find: ctx => { const nn = findRegex(ctx, /\b(?:my\s+new\s+(?:number|no|whatsapp)|this\s+is\s+my\s+(?:new\s+)?(?:number|no)|new\s+number\s+(?:hai|he|save)|mera\s+naya\s+number|naya\s+number|changed\s+my\s+number|kotha\s+number)\b/),
      ask = findRegex(ctx, /\b(?:need|send|transfer|bhejo|bhej\s+do|pampu|pampandi|urgent(?:ly)?)\b[^.!?\n]{0,40}(?:₹|rs\.?|inr|rupees|money|paise|\d{3,6})|\b[a-z0-9._-]{2,}@[a-z]{2,}\b/);
      return nn.length && ask.length ? [nn[0] + ' … ' + ask[0]] : []; } },
  // "Debited 49,999. If not done by you, call 91234 56789": a fake debit that sends you to a scammer's mobile. Banks give a toll-free or printed number.
  { id: 'fake-debit', w: 3, family: 'contact', label: 'It reports a debit you did not make and gives a personal mobile number to cancel it. Banks never put a mobile number in an alert; call the number on your card instead.',
    find: ctx => { const notYou = findRegex(ctx, /\b(?:not\s+(?:done|made|initiated|authori[sz]ed)\s+by\s+you|if\s+not\s+(?:you|done\s+by\s+you)|not\s+you\b|did\s*n[o']?t\s+(?:do|make|initiate)\s+(?:this|it))/), mobile = findRegex(ctx, /(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/);
      return notYou.length && mobile.length ? [notYou[0] + ' … ' + mobile[0]] : []; } },
  // "Your number has been selected for Rs 5000 cashback. Collect now": free money that only needs you to act.
  { id: 'free-money', w: 3, family: 'prize', label: 'It says you have been picked for free money, cashback or a reward and only need to collect it. Nobody hands out money that way; the next step asks for a PIN, a fee or an app.',
    find: ctx => findRegex(ctx, /\b(?:selected|eligible|chosen|approved|shortlisted)\b[^.!?\n]{0,30}?\b(?:for|to\s+(?:get|receive|claim))\b[^.!?\n]{0,20}?(?:(?:₹|rs\.?|inr)\s?\d[\d,]*|\b\d[\d,]*\s*(?:rs|rupees)|\bcashback|\breward|\bprize|\bgift|\bbonus|\bsubsidy|\bscholarship)/) },
  // "e-challan of Rs 500 pending, pay now to avoid court": fake traffic fines
  { id: 'fine-pending', w: 2, family: 'challan', label: 'It says a traffic challan or fine is pending and pushes you to pay through the message. Check fines only on the official e-challan site, typed in by you.',
    find: ctx => { const fine = findRegex(ctx, /\b(?:e-?challan|challan|traffic\s+fine|traffic\s+violation|rto\s+fine)\b/), push = findRegex(ctx, /\b(?:pending|unpaid|due|overdue|pay\s+now|avoid\s+court|court|licen[cs]e\s+(?:will\s+be\s+)?(?:suspended|cancelled)|penalty)\b/);
      return fine.length && push.length ? [fine[0] + ' … ' + push[0]] : []; } },
  // A loan that needs no documents or credit score, but a fee first: the fake-loan-app pitch.
  { id: 'easy-loan', w: 2, family: 'loan', label: 'It offers an instant loan with no documents or credit check. Real lenders check your credit and never charge a fee before paying out.',
    find: ctx => findRegex(ctx, /\b(?:instant|pre-?approved|easy|quick|guaranteed)\s+(?:personal\s+)?loan\b|\bloan\b[^.!?\n]{0,40}\b(?:no\s+documents?|without\s+documents?|low\s+cibil|no\s+cibil|bad\s+cibil|cibil\s+(?:ok|not\s+required)|in\s+\d+\s+minutes)\b/) },
  // "I'll send money via QR, just scan it": a buyer who "pays" you with a QR code is collecting from you
  { id: 'qr-pay-you', w: 3, family: 'upi', label: 'It says someone will pay YOU through a QR code you scan. Scanning a QR code only ever sends money out; the "buyer" is collecting from you.',
    find: ctx => findRegex(ctx, /\b(?:i\s*'?ll|i\s+will|we\s+will|will)\s+(?:send|pay|transfer)\b[^.!?\n]{0,30}\b(?:via|through|by|on|with)\s+(?:a\s+)?(?:qr|qr\s+code|scanner)\b/) },
  { id: 'utility-cutoff', w: 2, family: 'utility', label: 'It says your electricity, gas, water or phone service will be cut off, and pushes you to act tonight or to call a personal number. Fake "bill pending" cut-off notices are a common way to get a call-back or an app install.',
    find: ctx => { const cut = findRegex(ctx, /\b(?:electricity|power|bijli|gas|water|mobile|sim|connection)\b[^.!?\n]{0,70}\b(?:will be|going to be|to be)\s+(?:disconnect(?:ed)?|cut(?:\s+off)?|discontinued|suspended|deactivated|blocked)\b/i), push = findRegex(ctx, /\b(?:tonight|today|immediately|within\s+\d+\s*(?:hours?|hrs?|minutes?|mins?)|at\s+\d{1,2}(?::\d{2})?\s?(?:am|pm))\b|\b[6-9]\d[x*]{4,8}\d{0,2}\b|\b[6-9]\d{9}\b/i);
      const cutH = H(ctx, 'utility').concat(findRegex(ctx, /\b(?:electricity|bijli|power|current|gas|pani|connection|supply|sim)\b[^.!?\n]{0,60}\b(?:kat|cut|band)\s+(?:jayega|jaega|jayegi|jaegi|diya\s+jayega|diya\s+jaega|kar\s+diya\s+jayega|kar\s+di\s+jayegi|ho\s+jayega|ho\s+jayegi|hoga)\b/i)), pushH = H(ctx, 'utilityPush').concat(findRegex(ctx, /\b[6-9]\d[x*]{4,8}\d{0,2}\b|\b[6-9]\d{9}\b/i));
      const c = cut.length ? cut : cutH, pu = push.length ? push : pushH;
      return c.length && pu.length ? [c[0] + ' … ' + pu[0]] : []; } },
  { id: 'pay-first-hi', w: 3, family: 'fee', label: 'It asks you to send or deposit money so that a parcel, prize, refund or loan can be released. A real one never costs you money first.',
    find: ctx => { const pay = [...H(ctx, 'payFirst'), ...H(ctx, 'payFirstDev')], why = H(ctx, 'payContext'); return pay.length && why.length ? [pay[0] + ' … ' + why[0]] : []; } },
  { id: 'authority', w: 2, family: 'arrest', label: 'It claims to come from the police, CBI, customs, TRAI, a court or a tax office. Genuine agencies do not demand money or secrecy over a call or message.',
    find: ctx => findAny(ctx, ['cbi', 'cyber crime branch', 'cyber cell', 'narcotics', 'arrest warrant', 'customs department', 'customs officer', 'trai', 'enforcement directorate', 'ncb', 'supreme court', 'fir', 'court notice', 'income tax department', 'digital arrest', 'video call arrest', 'house arrest', 'गिरफ्तार']) },
  { id: 'kyc', w: 2, family: 'kyc', label: 'It says a KYC or account detail must be updated now. Banks do not ask you to fix KYC through an SMS link or a phone call.',
    find: ctx => {
      const k = findAny(ctx, ['kyc', 'ekyc', 're-kyc', 'केवाईसी', 'pan card', 'pan number', 'pan details', 'update pan', 'link pan', 'verify pan', 'pan update', 'pan link']); if (!k.length) return [];
      const act = findAny(ctx, ['expire', 'expires', 'expired', 'expiring', 'pending', 'update', 'updating', 'verify', 'suspended', 'blocked', 'incomplete', 'mandatory', 'link', 'linked', 'अपडेट']);
      const act2 = act.length ? act : [...H(ctx, 'kycAct'), ...H(ctx, 'kycActDev')];
      return act2.length ? [k[0] + ' … ' + act2[0]] : [];
    } },
  { id: 'parcel', w: 2, family: 'parcel', label: 'It says a parcel is held, a delivery failed or a fee is due on a package. Fake courier and customs messages are a common way in to larger frauds.',
    find: ctx => findAny(ctx, ['parcel is held', 'parcel held', 'held at customs', 'delivery failed', 'address incomplete', 'package is held', 'courier is held', 'reschedule delivery', 'parcel in your name', 'shipment is on hold', 'shipment on hold', 'parcel is on hold', 'on hold due to', 'unpaid customs duty', 'delivery attempt failed', 'could not be delivered', 'returned to sender']) },
  { id: 'refund-claim', w: 2, family: 'refund', label: 'It says a refund or cashback is waiting for you to claim. A genuine refund reaches your account without you clicking, paying or sharing anything.',
    find: ctx => findAny(ctx, ['claim your refund', 'claim refund', 'claim your cashback', 'refund is ready', 'refund is pending', 'refund pending', 'refund has been approved', 'refund approved', 'tax refund', 'your refund is waiting', 'collect now', 'claim now', 'collect your cashback', 'claim your reward', 'claim your gift']) },
  { id: 'card-points', w: 2, family: 'card', label: 'It talks about card points expiring, a card being blocked or a limit being raised. These are a standard way to get card numbers and OTPs.',
    // "786 unredeemed bonus points ... to claim call", "reward points worth Rs 7,850 expire today, redeem now": points plus a push to redeem or a deadline
    find: ctx => findRegex(ctx, /\b(?:reward|bonus|loyalty|credit\s+card|card)?\s*points?\b[^.!?\n]{0,50}?\b(?:expir\w*|redeem\w*|claim\w*|lapse|worth\s+(?:₹|rs\.?|inr)?\s?\d)|\b(?:un-?redeemed|redeem)\b[^.!?\n]{0,40}?\bpoints?\b/).concat(findAny(ctx, ['card will be blocked', 'credit card will be blocked', 'card is blocked', 'reward points expire', 'reward points will expire', 'redeem your points', 'limit increase', 'card limit', 'limit enhancement', 'increase your limit', 'update your card details', 'confirm your card details', 'card details'])) },
  { id: 'click-link', w: 2, family: 'contact', label: 'It tells you to tap or click a link to fix, pay or claim something. Real banks and agencies do not send you a link to act on.',
    find: ctx => findAny(ctx, ['click the link', 'click this link', 'click here', 'tap the link', 'tap here', 'on this link', 'via this link', 'using this link', 'open the link', 'link below', 'below link']) },
  { id: 'threat', w: 1, family: 'threat', label: 'It threatens to block, close or disconnect something, or to take legal action.',
    find: ctx => [...findAny(ctx, ['will be blocked', 'will be suspended', 'will be closed', 'will be disconnected', 'will be deactivated', 'will be deleted', 'account blocked', 'account suspended', 'legal action', 'will be arrested', 'penalty will', 'खाता बंद', 'will be banned', 'has been blocked', 'has been suspended', 'is on hold', 'will be frozen', 'will be cancelled', 'will be terminated']),
      ...findRegex(ctx, /\b(?:will|shall)\s+be\s+(?:permanently\s+|temporarily\s+)?(?:blocked|locked|banned|blacklisted|frozen|seized|cancel(?:l)?ed|terminated|deactivated|suspended)\b/),
      // "your SBI account or credit card closed today": the threat without "will be"
      ...findRegex(ctx, /\b(?:account|a\/c|card|sim|number|wallet|kyc|pan|aadhaar|connection)\b[^.!?\n]{0,40}?\b(?:closed|blocked|suspended|deactivated|frozen|disabled|locked|restricted|on\s+hold)\b[^.!?\n]{0,15}?\b(?:today|now|tonight|soon|within|shortly)\b|\b(?:has|have)\s+been\s+(?:closed|locked|disabled|restricted|deactivated|frozen)\b/)] },
  { id: 'urgency', w: 1, family: 'urgency', label: 'It rushes you with a deadline. Pressure to act in minutes is the scammer\'s main tool.',
    find: ctx => [...findAny(ctx, ['expires today', 'expiring today', 'expire today', 'within 24 hours', 'within 2 hours', 'within 1 hour', 'immediately', 'urgent', 'urgently', 'last warning', 'final notice', 'last chance', 'act now', 'today only', 'tonight', 'limited seats', 'limited time', 'hurry', 'अभी अपडेट', 'आज समाप्त']),
      ...findRegex(ctx, /\b(?:today|tonight|tomorrow)\s+(?:by|at)\s+\d{1,2}(?::\d{2})?\s?(?:am|pm)\b|\b(?:in|within)\s+\d{1,3}\s*(?:hours?|hrs?|minutes?|mins?)\b/)] },
  { id: 'phone-number', w: 1, family: 'contact', label: 'It puts a mobile number in the message for you to call or message. Banks and agencies do not ask you to ring a personal-looking number.',
    find: ctx => findRegex(ctx, /(?:\+?91[\s-]?)?\b[6-9]\d{9}\b/) },
  { id: 'callback', w: 1, family: 'contact', label: 'It tells you to call a number or message someone it names. A fake "customer care" line is how a link-free scam reaches you.',
    find: ctx => findAny(ctx, ['call this number', 'call us on', 'call back', 'contact customer care', 'whatsapp us', 'speak to the officer', 'talk to the officer', 'press 1', 'press 9', 'press 0', 'message us on', 'dial']) }
];


// Hindi and Telugu wording feeds the same rules, so a Hinglish hit is quoted, weighted and named exactly like an English one.
// "Do not tell anyone your OTP" is a bank's warning, and the same words as a scammer's "tell no one". When the sentence is about a credential, it is not secrecy.
const CREDENTIAL_WORD = /\b(?:otp|pin|mpin|cvv|cvc|password|passcode|card|aadhaar|aadhar|upi|code)\b|ओटीपी|पिन|पासवर्ड|कोड/i;
function aboutCredential(ctx, at) {
  // the sentence the hit is in and the one before it: "Your OTP is 482913. Do not tell anyone." says "it" in the second sentence
  let from = ctx.text.slice(0, at.s).search(/[.!?।\n][^.!?।\n]*$/);
  if (from >= 0) { const prev = ctx.text.slice(0, from).search(/[.!?।\n][^.!?।\n]*$/); from = prev < 0 ? 0 : prev + 1; } else from = 0;
  const tail = ctx.text.slice(at.e).search(/[.!?।\n]/), to = tail < 0 ? ctx.text.length : at.e + tail;
  return CREDENTIAL_WORD.test(ctx.text.slice(from, to));
}
const ROMAN_FEEDS = { threat: ['threat', 'threatDev'], urgency: ['urgency', 'urgencyDev'], secrecy: ['secrecy', 'secrecyDev'], 'stay-on-call': ['stayOnCall', 'stayOnCallDev'], 'click-link': ['clickLink', 'clickLinkDev'],
  prize: ['prize', 'prizeDev'], 'task-job': ['taskJob'], investment: ['invest'], authority: ['authority', 'authorityDev'], 'refund-claim': ['refund'], 'card-points': ['card'], parcel: ['parcel'], callback: ['callback'], 'upi-receive': ['receivePin'] };
for (const rule of RULES) {
  const ids = ROMAN_FEEDS[rule.id], base = rule.find;
  if (rule.id === 'secrecy') {
    // English and Hindi alike: a "tell no one" about the OTP or PIN itself is the bank's warning, not the scammer's gag order
    const where = (ctx, text) => { const s = ctx.text.indexOf(text.toLowerCase()); return { text, s: Math.max(0, s), e: Math.max(0, s) + text.length }; };
    // ...unless the message also ASKS for the credential: "Share your OTP now. Do not tell anyone." is a scammer's gag order.
    rule.find = ctx => {
      const asking = askFor(ctx, CODES).length + askFor(ctx, CREDENTIALS).length > 0, keep = h => asking || !aboutCredential(ctx, h);
      return base(ctx).map(t => where(ctx, t)).filter(keep).map(h => h.text).concat(...(ids && Hin ? ids.map(id => Hin.findAt(ctx, id).filter(keep).map(h => h.text)) : []));
    };
  } else if (ids && Hin) rule.find = ctx => base(ctx).concat(...ids.map(id => H(ctx, id)));
}

// The scam each rule most closely belongs to, in the order they should be named when several apply.
const FAMILIES = {
  otp: { name: 'an OTP or PIN theft', intent: 'OTP Scam', next: ['Do not read out or type any OTP, PIN or password that someone asked for, whatever they say they are.', 'If you already shared one, call your bank on the number printed on your card and ask them to block the account, then call 1930.'] },
  fee: { name: 'a pay-to-receive scam', intent: 'Phishing', next: ['Do not pay. A genuine refund, parcel or prize does not ask you for money first.', 'If you already paid, tell your bank straight away and call 1930; the first hour matters most.'] },
  upi: { name: 'a UPI "receive money" trick', intent: 'UPI Fraud', next: ['Do not approve the request and do not enter your UPI PIN. Approving a request pays money out; it never brings money in.'] },
  arrest: { name: 'a fake-officer or "digital arrest" call', intent: 'Digital Arrest', next: ['Hang up. No agency arrests or interrogates anyone over a video call, and none asks for money to "clear" a case.', 'Tell someone you trust right now, even if you were told to keep it secret. If money has moved, call 1930.'] },
  app: { name: 'a fake app or remote-access scam', intent: 'Phishing', next: ['Do not install it. If you already did, uninstall it, turn on airplane mode, and call your bank and 1930.'] },
  job: { name: 'a task or job scam', intent: 'Job Fraud', next: ['Do not deposit anything to "unlock" earnings. A genuine employer never charges you to work.', 'Stop replying, keep the chat as evidence, and report the number on cybercrime.gov.in.'] },
  invest: { name: 'an investment scam', intent: 'Investment Scam', next: ['Do not transfer money to a group, app or person who guarantees returns.', 'Check whether the firm is registered on SEBI\'s website before you invest anything.'] },
  prize: { name: 'a lottery or prize scam', intent: 'Phishing', next: ['Do not reply, click or pay. You cannot win a draw you never entered.'] },
  kyc: { name: 'a fake KYC or account-block message', intent: 'Phishing', next: ['Do not use the link or phone number in the message. Open your bank\'s app (the one you installed yourself) or visit the branch to check your KYC.'] },
  parcel: { name: 'a fake parcel or customs message', intent: 'Digital Arrest', next: ['Do not pay or click. Check the parcel only on the courier\'s official app or site, typed in by you.'] },
  refund: { name: 'a fake refund message', intent: 'Phishing', next: ['Do not click or share anything to "claim" it. A real refund is credited to your account on its own.'] },
  card: { name: 'a card-block or reward-points scam', intent: 'Phishing', next: ['Do not follow the message. Check card status in your bank\'s app, or call the number printed on the card.'] },
  sextortion: { name: 'a sextortion threat', intent: 'Sextortion', next: ['Do not pay and do not reply. They almost never hold anything, and every payment brings another demand.', 'Keep the messages and the number as evidence, stop contact, and report on cybercrime.gov.in or call 1930. This is not your fault.'] },
  misdirected: { name: 'a "sent to you by mistake, please return it" trick', intent: 'UPI Fraud', next: ['Do not send any money back. Check your own bank statement first: the "credit" is often a fake message or a pending request.', 'If real money did arrive, tell your bank and let them reverse it. Never return it to the number yourself.'] },
  utility: { name: 'a fake bill or service cut-off notice', intent: 'Phishing', next: ['Do not call the number or install anything. Check your bill on the provider\'s official app or site, typed in by you.', 'Real providers send a bill and a due date; they do not cut a connection "tonight" on the strength of an SMS.'] },
  impersonation: { name: 'a "new number" family or friend impersonation', intent: 'UPI Fraud', next: ['Do not send money. Call the person on the number you already have for them and ask.', 'If you already paid, call your bank and 1930 straight away.'] },
  challan: { name: 'a fake traffic challan', intent: 'Phishing', next: ['Do not pay through the message. Check for a pending challan only on echallan.parivahan.gov.in, typed in by you.'] },
  loan: { name: 'a fake instant-loan offer', intent: 'Fake Loan App', next: ['Do not pay any "file charge" or install a loan app from a message. Borrow only from a bank or an RBI-registered lender you look up yourself.'] },
  threat: { name: 'a threatening message', intent: 'Phishing', next: ['Check the claim yourself through the official app or a number you already trust, never through the message.'] },
  urgency: { name: 'a pressure message', intent: 'Phishing', next: ['A rush is a reason to slow down. Check with the sender through a number you already trust.'] },
  contact: { name: 'a message that wants you to call back', intent: 'Phishing', next: ['Do not call the number in the message. Look up the official number yourself.'] }
};
const PRIORITY = ['sextortion', 'arrest', 'otp', 'upi', 'impersonation', 'misdirected', 'fee', 'app', 'job', 'invest', 'loan', 'prize', 'refund', 'kyc', 'challan', 'utility', 'parcel', 'card', 'threat', 'urgency', 'contact'];
const SCAM_AT = 5, SUSPICIOUS_AT = 3;

// Some rules describe a thing that is only a warning sign beside a reason to act. "Click the link to join today's class" is
// how every teacher writes; "click the link to update your KYC" is the scam. The gate is checked on the whole message.
const ACT_WORDS = /\b(?:verify|verification|update|kyc|claim|pay|payment|unblock|unlock|login|log\s+in|sign\s+in|reward|refund|cashback|prize|redeem|activate|reactivate|confirm|avoid|blocked|suspended|expire[sd]?|penalty|fine|challan|subsidy|bonus|otp|pin|password|details|won|winner|receive|collect|deactivat\w*)\b|अपडेट|केवाईसी/;
const GATES = { 'click-link': ctx => ACT_WORDS.test(ctx.fix) };

const SAFETY_NOTE = 'That does not make it genuine. If it asks for money, an OTP or PIN, or for you to install something, treat it as a scam until you have checked with the sender through a number you already trust.';

// The rules on one stretch of text: what they found and the points it adds up to.
function scoreRules(ctx) {
  const evidence = [];
  let score = 0;
  for (const rule of RULES) {
    if (GATES[rule.id] && !GATES[rule.id](ctx)) continue;
    const hits = [...new Set(rule.find(ctx))];
    if (!hits.length) continue;
    // Several separate claims of the same kind ("guaranteed returns", "double your money", "risk free") are stronger than one.
    // Weak rules do not stack: a message with three deadline words is usually just a busy message.
    const weight = rule.w + (rule.w >= 2 ? Math.min(2, hits.length - 1) : 0);
    evidence.push({ id: rule.id, family: rule.family, weight, label: rule.label, quote: hits[0].slice(0, 80), count: hits.length });
    score += weight;
  }
  return { evidence, score };
}

const SEVERITY = { scam: 3, suspicious: 2, unverified: 1, official: 0 };
// A long paste is read in overlapping windows (4,000 characters, moving 3,000 at a time, up to 40,000 in all), and the
// window with the most evidence speaks for the message. Padding a scam with 4,000 characters of filler no longer hides it,
// and the cost stays linear: at most 13 windows, each read once.
const WINDOW = MAX_CHARS, STEP = 3000, MAX_TOTAL = 40000, MAX_LINKS = 10;

function analyzeMessage(raw) {
  const all = String(raw == null ? '' : raw).slice(0, MAX_TOTAL);
  const first = prepareOne(all.slice(0, WINDOW));
  if (!first.tokens.length && all.length <= WINDOW) return { kind: 'message', level: 'nothing', score: 0, family: null, headline: 'There is no message here for me to read.', evidence: [], link: null, links: [], next: [], intent: null, codes: [] };

  let best = scoreRules(first);
  for (let from = STEP; from < all.length && all.length > WINDOW; from += STEP) {
    const w = scoreRules(prepareOne(all.slice(from, from + WINDOW)));
    if (w.score > best.score) best = w;
    if (from + WINDOW >= all.length) break;
  }
  const evidence = best.evidence;
  let score = best.score;

  // Every link in the message is judged by the link analyzer (up to ten), and the worst one speaks: "the official site is
  // sbi.co.in, but use sbi-kyc-fast.xyz" must not be cleared by its first, honest link.
  const links = Core.findLinksIn(all, MAX_LINKS).map(text => ({ text, result: Link.analyzePayload(text) }));
  const worst = links.reduce((a, b) => (!a || (SEVERITY[b.result.level] || 0) > (SEVERITY[a.result.level] || 0) ? b : a), null);
  const link = worst ? worst.result : null, linkText = worst ? worst.text : null;
  if (link) {
    // A shortener hides where it goes, so in a message it counts a little more than an ordinary unknown address
    const add = link.level === 'scam' ? 5 : link.level === 'suspicious' ? 3 : link.level === 'unverified' ? (link.shortened ? 2 : 1) : 0;
    if (add) { evidence.push({ id: 'link-' + link.level, family: link.level === 'scam' ? 'link' : 'contact', weight: add, label: link.headline, quote: linkText.slice(0, 80) }); score += add; }
  }

  const level = score >= SCAM_AT ? 'scam' : score >= SUSPICIOUS_AT ? 'suspicious' : 'nothing';
  const families = [...new Set(evidence.map(e => e.family))].filter(f => FAMILIES[f]).sort((a, b) => PRIORITY.indexOf(a) - PRIORITY.indexOf(b));
  const primary = families[0] || (link && link.level === 'scam' ? 'kyc' : null);
  const info = primary ? FAMILIES[primary] : null;
  const named = info ? info.name : 'a scam';

  const headline = level === 'scam' ? `This looks like ${named}.`
    : level === 'suspicious' ? `This has warning signs of ${named}.`
    : 'I found no known scam pattern in this message.';
  const mentionsLink = !!info && info.next.some(l => /\blink\b/i.test(l));   // some families already say it
  const next = level === 'nothing' ? [SAFETY_NOTE] : [...(info ? info.next : []), ...(link && link.level !== 'official' && !mentionsLink ? ['Do not open the link in the message.'] : [])];
  return { kind: 'message', level, score, family: primary, headline, evidence, link, links: links.map(l => ({ text: l.text, level: l.result.level, headline: l.result.headline })), next, intent: level === 'nothing' ? null : (info && info.intent), codes: evidence.map(e => e.id) };
}

return { analyzeMessage, RULES, FAMILIES, LEVELS, SCAM_AT, SUSPICIOUS_AT, prepare, spell, MAX_TOTAL };
}));
