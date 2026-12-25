# Contributing

Corrections and additions are welcome, from a one-word typo fix upward.

## Before you open a pull request

**Nothing from a real exam.** Do not submit questions, wording or screenshots
taken from a Cisco exam, from a "dump" site, or from anyone's paid course, book,
flashcards or labs. Everything here is written from published documentation and
from how the equipment behaves, and it has to stay that way. A pull request that
copies protected material will be closed.

By opening a pull request you agree that your code goes in under the MIT licence
and your study content under CC BY-SA 4.0, the same as the rest of the project
([LICENSE](LICENSE), [LICENSE-CONTENT.md](LICENSE-CONTENT.md)).

## Getting set up

```
git clone https://github.com/mkdanish/pontis-networks-advanced.git
cd pontis-networks-advanced
npm install
npm run build                 # dist/PontisNetworks-Advanced-ENARSI.html
```

## Running the tests

```
npm test                      # plays every lab's solution, checks tickets and content
npm run test:ui               # the app in a real browser (needs Playwright, see below)
node test/ui-kit.mjs           # just one of the browser tests
```

The browser tests need Chromium:

```
npm install --no-save playwright
npx playwright install chromium
```

`npm test` has to pass before a pull request can be merged; the browser tests run
in CI as well.

## What goes where

`src/engine/` is the simulated IOS and network, the app, drills and exams.
`src/editions/enarsi/` holds the exam's labs, tickets, decks, questions, topic
list and colours. The README has a fuller map.

## House style

- Plain HTML, CSS and JavaScript. No framework, no runtime dependency. esbuild
  bundles it; that is the only build tool.
- The code is kept short, and study content keeps one card, question or task per
  line like rows in a table.
- Every file starts with a comment saying what it holds.

## Adding study content

Study Along chapters are the Markdown files in `src/editions/enarsi/study/`, one file per
domain and one `## 1.1 Title` chapter per exam topic. Write in your own words, give
each chapter a `### Check yourself` and a `### Sources` list of https links, and run
`npm test`, which checks all of that.

- **A flashcard** goes in the deck it belongs to in `src/editions/enarsi/d*.js`.
- **A practice question** goes in a `bank*.js` file, with an `obj` naming the exam
  topic it tests and an explanation of why the right answer is right.
- **A lab** goes in `src/editions/enarsi/labs.js`. Every task needs a `sol`
  that `npm test` can play and an `ok` check that really tests the task: the test
  fails if a task is not done after its own solution.
- **A trouble ticket** goes in `tickets*.js`. No requirement may be met at the start,
  and all of them must be met after the solution. Give every requirement a hint if
  the ticket should also appear on the Labs page.
- **A "What's wrong here?" drill** goes in `faults.js`: the first option is the right
  one, and `marks` are pieces of the output that prove it.

## Reporting something

Open an issue with the version (the tag, or "built from main"), the
browser, and what you typed or clicked. For a wrong answer, quote it and say what
it should be and why — a link to Cisco's documentation helps.
