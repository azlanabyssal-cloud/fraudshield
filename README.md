<p align="center"><img src="icons/logo-mark.svg" alt="FraudShield" width="72" height="72"></p>

# FraudShield

A scam checker and first-hour guide for people in India. Paste a message, a link or a screenshot. It tells you which known scam it looks like, quotes the words that gave it away, and tells you what to do next. Everything runs in your browser, so nothing you paste is sent anywhere.

[![CI](https://github.com/azlanabyssal-cloud/fraudshield/actions/workflows/ci.yml/badge.svg)](https://github.com/azlanabyssal-cloud/fraudshield/actions/workflows/ci.yml)
Live: [azlanabyssal-cloud.github.io/fraudshield](https://azlanabyssal-cloud.github.io/fraudshield/) · Cyber fraud helpline: **1930** (free, 24×7)

## Why I built it

This started as my Community Service Project at G. Pulla Reddy Engineering College. For eight weeks I went house to house and shop to shop in Balaji Nagar, Munagalapadu, talking to people about digital fraud.

The help that actually saves money is free: call 1930, report on cybercrime.gov.in, call your bank at once. But it is buried in PDFs written in legal language. FraudShield puts those first-hour steps and the common scam patterns where a frightened person will read them.

## What it does

- **Message check:** paste a message or a screenshot of one. It names the scam type, quotes the exact words that matched, and says what to do. It never says a message is genuine, only that it found no known pattern. "Do not share your OTP" is not flagged; "share your OTP" is. It reads common typos and shorthand ("ur a/c will be blokced, pls verfy"), Hinglish and Telugu typed in English letters, checks every link in the message, and reads long pastes in overlapping windows. The reply is short: the verdict, the two strongest reasons, and one next step. A greeting gets a short introduction, not a verdict.
- **Link and QR check:** every link gets one of four labels: *scam*, *suspicious*, *unverified* or *official*. "Scam" needs specific evidence, such as a bank's name hidden inside another domain, lookalike letters in a bank name, a raw IP address, or an app download. Well-known sites (banks, UPI apps, government, telecoms, shopping, Google, Microsoft and others) are named as *official*. A page on a service where anyone can publish (Google Sites, Forms, Drive files, S3, Firebase, GitHub Pages, Netlify and similar) is never *official*, and a bank's name on one is treated as impersonation. A link it doesn't know gets *unverified* with a reason that leans one way ("no warning signs, but not a site I know"), never "safe".
- **Assistant:** ask in English, Hindi, or Hindi and Telugu typed in English letters. It is rule-based: it matches your words to known situations and walks you through the next steps.
- **Screenshot reading:** text is read from the image inside the browser (English and Hindi), not on a server.
- **Learn the patterns:** digital arrest, UPI and QR tricks, OTP and KYC scams, investment groups, loan apps, and what to do in the first 60 minutes after a fraud.

The site is plain HTML, CSS and JavaScript with no backend and no accounts. It can be installed as an app on a phone, but offline use hasn't been tested on real phones yet.

## How it works

| Part | What it does | Where |
|---|---|---|
| Text cleaner | Undoes tricks scammers use to dodge filters, such as `K Y C`, `p@nding` or lookalike letters, before matching | `lib/core.js` |
| Message check | Keyword and phrase rules grouped by scam type, with a score. A "not" before a phrase (as in "do not share") stops the match | `lib/msgcheck.js` |
| Link and QR check | Splits a link into its parts and checks each against evidence rules; decodes QR codes and UPI payment links | `lib/linkcheck.js`, `lib/qr.js` |
| Domain model | A small model that scores how phishing-like a domain name looks. It can only move a link from *unverified* to *suspicious*, never lower | `lib/urlmodel.js` |
| Privacy lock | One Content-Security-Policy on every page: the browser blocks any connection except to this site | `partials/csp.txt` |
| Evaluation gate | Scores a detector against a labelled message set and refuses to pass it without enough evidence (details below) | `mlops/` |
| Label store | A PostgreSQL schema for two people labelling the same messages separately, then measuring how often they agree | `db/` |
| Data tools | Removes names, phone numbers and account numbers from a real message offline before it is saved | `data_ops/` |

The reasons behind each choice, including what I rejected, are written up as twenty-six decision records in [docs/DECISIONS.md](docs/DECISIONS.md).

## Tests

`npm test` runs 577 tests. They include:

- Unit tests for each rule.
- Property tests, for example: adding text to a scam message never lowers its score.
- 40,000 random hostile strings through the checkers, to show none of them crash or hang.
- A test that loads every page and runs its real scripts.
- A test that fails if a number on the site doesn't match its source file.

I also broke guards on purpose to check that a test fails each time, and fixed the tests that didn't.

## What I measured

| What | Result | Re-run with |
|---|---|---|
| Privacy lock | From inside a real page in Chrome, 9 kinds of request to another site (fetch, image, script, frame and others) were tried. All 9 were blocked | `npm run audit:pages` |
| Speed | 95 of 100 checks finish within 0.2 ms on a laptop, and 1.5 ms with the CPU slowed 6x to act like a slower phone. Measured in the browser before the December 2026 rework; in Node after it, a message takes about 0.6 ms (median) and 1 to 2 ms (95th percentile) | `npm run bench:latency`, `npm run eval` |
| Hindi, Hinglish and Telugu wording | On 72 messages I wrote: 40 of 40 scams flagged, 0 of 32 genuine messages flagged | `node --test tests/hinglish.test.js` |
| QR codes | 90 to 94% of photographed codes read correctly; no false alarms on 188 pictures without a QR code | `npm run bench:qrcorpus` |
| Assistant | On 185 questions written after the rules were frozen: 133 of 155 in-scope questions answered correctly, 28 of 30 out-of-scope questions correctly declined | `node --test tests/knowledge.test.js` |
| Rebuild | The shipped model retrains from pinned public data to a byte-identical file (SHA-256 `bf96eb26eca8…`) | `npm run model:reproduce` |

Most of these test sets were written by me, so they show the rules work as designed, not how well they work on real messages from strangers.

### Accuracy on my hand-written sets

`npm run eval` prints a confusion matrix, precision, recall, F1 and latency for each set. Before = the code before the December 2026 rework, after = now.

| Set | Before: precision / recall / F1 | After: precision / recall / F1 | Genuine messages wrongly flagged |
|---|---|---|---|
| Stress set, 60 scams and 42 genuine (I tuned the rules on it) | 90.5% / 63.3% / 74.5% | 100% / 100% / 100% | 4 → 0 |
| Held-out set, 60 scams and 45 genuine, clean wording | 87.9% / 48.3% / 62.4% | 100% / 76.7% / 86.8% | 4 → 0 |
| Held-out set, 30 scams and 25 genuine, typos, Hinglish, Telugu-English | 100% / 40.0% / 57.1% | 100% / 73.3% / 84.6% | 0 → 0 |
| Links, 60 real and 60 phishing | 100% / 83.3% / 90.9% | 100% / 98.3% / 99.2% | real sites named as real: 25 → 60 of 60 |

How to read this honestly:

- **The stress-set 100% is not a result.** I tuned on that set, so it only shows the rules do what I wrote them to do.
- **The held-out sets are the fairer number.** They were written before the tuning and kept out of it. They are still my own writing, so they are easier than real scams from strangers.
- **The link set is weaker evidence than the held-out sets.** Some of its links were written after the link checker changed.
- **Still missed on the held-out sets:** Hindi-script OTP and sextortion messages, IPO and crypto investment pitches, fake rent and insurance offers, gift-card asks, and WhatsApp vote-link and "forward this code" tricks. Run `npm run eval -- -v` to list every miss.
- **Links are checked offline.** A brand-new phishing domain with an ordinary name can't be proven good or bad from its address alone, so the answer says it is unknown and gives the reason. There is no Safe Browsing or PhishTank lookup: an API key in a static site with no backend would be public. The domain endings list is a short custom list, not the full Public Suffix List, to keep the page small.

### Real-world test (December 2026)

My hand-written sets above are easy. So I also ran the checker on data I did not write: the UCI SMS Spam corpus (English, about 2011), phishing links from the public OpenPhish feed, and popular-site names from the Cisco Umbrella list. I split each into a **fix set**, which I looked at while changing the rules, and a **test set**, which I never looked at until the end. The phishing test links are from a later month than the fix links, and no site appears in both. Only the test-set numbers below count.

| Test set (untouched) | Before the rework | After the first rework (PR 24) | Now |
|---|---|---|---|
| SMS spam caught (387 spam, 2,400 genuine) | 4.7%, 4 false warnings | 5.9%, 2 false warnings | **22.5%, 2 false warnings** |
| Phishing links warned (1,000 sites) | 2.9% | 7.1% | **40.5%** |
| Popular sites wrongly warned (908) | 1.5% | 9.5% | **1.8%** |
| Indian sites wrongly warned (300 .in) | 0 | 2 | **0** |
| Popular apps on free hosts wrongly warned (974) | 0.0% | 2.7% | **3.3%** |
| Phishing links called "official" | 1 | 0 | **0** |

What these numbers do and don't say:
- **Most real scams still get through.** 3 of 4 spam texts and 6 of 10 phishing links get no warning. They usually say "I don't know this site" or "no known scam pattern", never "safe".
- **The site lists are DNS names, not pages people get sent.** Many are content-delivery and cloud plumbing (for example `*.akamaiedge.net`). All 16 popular sites wrongly warned are names like that, which nobody is sent in a message.
- **There is a bias toward phishing in the link test.** I wrote the popular sites as `https://` links, while some phishing links are plain `http://`.
- **The SMS corpus is old and English.** It says nothing about Hindi or Hinglish scams, or about 2026 tricks.
- **One change came after seeing the test set.** A phishing page on `cloudapp.azure.com` was called official, because customers rent names there. I fixed that, and `goo.gl` is now treated as a short link. Nothing else was changed after the test run.

## What it does not claim

FraudShield makes **no claim about accuracy on real Indian scam messages**. That needs a labelled set of real messages, and it doesn't exist yet. Until it does, the evaluation gate reports `NO_EVIDENCE` and fails.

## Measured so far

These are **proxy** numbers on two public English SMS datasets (UCI SMS Spam from about 2011, and Mendeley SMS Phishing). They test the evaluation pipeline. They are **not FraudShield's** accuracy, and a test blocks them from appearing anywhere on the site.

Every result comes with a 95% range (a Wilson score interval), so a small sample shows how unsure it is. "Adjusted precision" means precision recalculated as if 1 in 100 messages were a scam, which is closer to a real inbox than a balanced test set.

| | Result |
|---|---|
| Random split vs. split that keeps duplicates together | 10.7% of the random split's test messages were also in training. It reported 97.1% precision; with duplicates kept together it fell to 94.0% (cross-validation) and 89.7% (test split). |
| Small word-weight model, held-out test | precision 89.7% [83.1–93.9], recall 95.0% [89.4–97.7] |
| Same model at a 1% scam rate | **fails** the gate: adjusted precision 43.2% against a 90% target |
| **The shipped keyword rules (as of 4 Oct 2026) on 153 real phishing texts they were never written for** | **caught none: recall 0.0% [0.0–2.4]** |
| Domain model on 40,449 unseen domains | AUC 0.768 [0.761–0.775] (1.0 is perfect, 0.5 is guessing). That's why it is only used as a hint |
| Message check on the same texts | flags 20.9% [15.2–28.0] as suspicious or worse, with 0.5% [0.1–1.7] false alarms. Weak, because these texts are English and the rules target Indian scam types |
| Link check on the same texts | only 39.2% of the phishing texts contain a link at all, which limits any link checker. Recall at "scam" 0.7% [0.1–3.6], false alarms 0.0% [0.0–0.9] |
| Word-weight model on the same texts | recall 100% [97.6–100], false alarms 2.5% [1.4–4.5], adjusted precision 28.6%: fails the gate |

The message-check and link-check rows were measured on the rules as they were on 4 Oct 2026. They have not been re-run since the December 2026 rework, so they may now be out of date. Re-run with `node mlops/benchmarks/run_external.js` (it downloads both public datasets).

Treat the last row with suspicion. In that dataset phishing texts are long and genuine texts are short, so message length alone scores AUC 0.884. The model's high score mostly reflects that, not skill.

To compare two detectors on the same messages, the gate uses a McNemar test, which counts only the messages where they disagree. It also computes a population stability index, which warns when new messages look different from the ones the detector was checked on. Full protocol: [mlops/README.md](mlops/README.md).

## Status and next step

1. **Collect 200 real, scrubbed messages** with `npm run data:add`. I planned this for 7 Nov 2026, and it hasn't happened yet.
2. Run the gate on those messages to get the first real accuracy number, and tune the rules only against that set.
3. **Known gaps:** the rules still miss some scam types (Hindi-script OTP asks, IPO and crypto pitches, fake rent and insurance offers, gift-card asks); the public-dataset numbers above predate the December 2026 rule changes; offline mode and screenshot reading are untested on real phones; some figures on `tips.html` and `data.html` are not yet checked against sources (tracked in [docs/CLAIMS.md](docs/CLAIMS.md)); a few stock photos still load from Unsplash.

## Run it

```bash
npm ci
npm test            # all tests
npm run lint        # ESLint, zero warnings allowed
npm run check       # lint, generated-page checks, model check and all tests
npm run mlops:gate  # the evaluation gate
```

Open `index.html` or serve the folder with any static server. The only dev dependency is an in-process PostgreSQL used by the tests.

More detail: [architecture](docs/ARCHITECTURE.md), [all measurements](docs/BENCHMARKS.md), [privacy](docs/PRIVACY.md), [threat model](docs/THREAT_MODEL.md).

## Sources

Figures on the site cite official publications (I4C, RBI, PIB, NPCI, MHA, DoT, NCRB) where one exists. [docs/CLAIMS.md](docs/CLAIMS.md) lists each claim with its source and status, and figures I couldn't source were removed.

| Helpline | Number |
|---|---|
| National Cyber Crime | **1930** (free, 24×7) |
| Police | **112** |
| Women Safety | **181** |
| Online reporting | cybercrime.gov.in |

## Licence

Copyright (c) 2026 Shaik Mohammad Azlan Ahmed. **All rights reserved.** The code, text, design, data files, pictures and film are original work and are not licensed for copying, modification, redistribution or hosting as a copy, in whole or in part, or for presenting as anyone else's work. Using the website as a visitor is free. See [LICENSE](LICENSE).

It is a study aid, not legal or financial advice.

Third-party parts keep their own terms: the fonts in `fonts/` (SIL Open Font License 1.1) and the libraries in `vendor/` (each folder carries its licence file). Some pictures are stock or generated images, the film is dramatised with generated scenes, and the photographs in `images/field/` show real people met during the project.

---

**Azlan** · Third-year B.Tech student, G. Pulla Reddy Engineering College, Kurnool · GitHub: [azlanabyssal-cloud](https://github.com/azlanabyssal-cloud)
