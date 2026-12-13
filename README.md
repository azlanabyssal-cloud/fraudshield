<p align="center"><img src="icons/logo-mark.svg" alt="FraudShield" width="72" height="72"></p>

# FraudShield

A scam checker and first-hour guide for people in India. Paste a message, a link or a screenshot. It tells you which known scam it looks like, quotes the words that gave it away, and tells you what to do next. Everything runs in your browser, so nothing you paste is sent anywhere.

[![CI](https://github.com/azlanabyssal-cloud/fraudshield/actions/workflows/ci.yml/badge.svg)](https://github.com/azlanabyssal-cloud/fraudshield/actions/workflows/ci.yml)
Live: [azlanabyssal-cloud.github.io/fraudshield](https://azlanabyssal-cloud.github.io/fraudshield/) · Cyber fraud helpline: **1930** (free, 24×7)

## Why I built it

This started as my Community Service Project at G. Pulla Reddy Engineering College. For eight weeks I went house to house and shop to shop in Balaji Nagar, Munagalapadu, talking to people about digital fraud.

The help that actually saves money is free: call 1930, report on cybercrime.gov.in, call your bank at once. But it is buried in PDFs written in legal language. FraudShield puts those first-hour steps and the common scam patterns where a frightened person will read them.

## What it does

- **Message check:** paste a message or a screenshot of one. It names the scam type, quotes the exact words that matched, and says what to do. It never says a message is genuine, only that it found no known pattern. "Do not share your OTP" is not flagged; "share your OTP" is.
- **Link and QR check:** every link gets one of four labels: *scam*, *suspicious*, *unverified* or *official*. "Scam" needs specific evidence, such as a bank's name hidden inside another domain, lookalike letters in a bank name, a raw IP address, or an app download. A link with no evidence either way is *unverified*, never "safe".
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

`npm test` runs 563 tests. They include:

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
| Speed | 95 of 100 checks finish within 0.2 ms on a laptop, and 1.5 ms with the CPU slowed 6x to act like a slower phone | `npm run bench:latency` |
| Hindi, Hinglish and Telugu wording | On 72 messages I wrote: 40 of 40 scams flagged, 0 of 32 genuine messages flagged | `node --test tests/hinglish.test.js` |
| QR codes | 90 to 94% of photographed codes read correctly; no false alarms on 188 pictures without a QR code | `npm run bench:qrcorpus` |
| Assistant | On 185 questions written after the rules were frozen: 133 of 155 in-scope questions answered correctly, 28 of 30 out-of-scope questions correctly declined | `node --test tests/knowledge.test.js` |
| Rebuild | The shipped model retrains from pinned public data to a byte-identical file (SHA-256 `bf96eb26eca8…`) | `npm run model:reproduce` |

Most of these test sets were written by me, so they show the rules work as designed, not how well they work on real messages from strangers.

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
| **The shipped keyword rules on 153 real phishing texts they were never written for** | **caught none: recall 0.0% [0.0–2.4]** |
| Domain model on 40,449 unseen domains | AUC 0.768 [0.761–0.775] (1.0 is perfect, 0.5 is guessing). That's why it is only used as a hint |
| Message check on the same texts | flags 20.9% [15.2–28.0] as suspicious or worse, with 0.5% [0.1–1.7] false alarms. Weak, because these texts are English and the rules target Indian scam types |
| Link check on the same texts | only 39.2% of the phishing texts contain a link at all, which limits any link checker. Recall at "scam" 0.7% [0.1–3.6], false alarms 0.0% [0.0–0.9] |
| Word-weight model on the same texts | recall 100% [97.6–100], false alarms 2.5% [1.4–4.5], adjusted precision 28.6%: fails the gate |

Treat the last row with suspicion. In that dataset phishing texts are long and genuine texts are short, so message length alone scores AUC 0.884. The model's high score mostly reflects that, not skill.

To compare two detectors on the same messages, the gate uses a McNemar test, which counts only the messages where they disagree. It also computes a population stability index, which warns when new messages look different from the ones the detector was checked on. Full protocol: [mlops/README.md](mlops/README.md).

## Status and next step

1. **Collect 200 real, scrubbed messages** with `npm run data:add`. I planned this for 7 Nov 2026, and it hasn't happened yet.
2. Run the gate on those messages to get the first real accuracy number, and tune the rules only against that set.
3. **Known gaps:** the rules miss some scam types (prize and lottery, parcel and customs, card block, earn-daily tasks); offline mode and screenshot reading are untested on real phones; some figures on `tips.html` and `data.html` are not yet checked against sources (tracked in [docs/CLAIMS.md](docs/CLAIMS.md)); a few stock photos still load from Unsplash.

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
