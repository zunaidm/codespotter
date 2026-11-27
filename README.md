<p align="center">
  <img src="store/logo-512.png" width="96" alt="CodeSpotter logo">
</p>

<h1 align="center">CodeSpotter — Highlight Code on Any Page</h1>

<p align="center">
  A Chrome extension that finds code hidden in ordinary web text — commands, snippets, file names — and colors it, on any website.<br>
  <b>100% local · no tracking · doesn't modify pages</b>
</p>

<p align="center">
  <img src="store/screenshot-chat.png" width="820" alt="CodeSpotter highlighting commands and code inside an AI chat answer, while normal sentences stay unchanged">
</p>

CodeSpotter is a Manifest V3 Chrome extension. It finds code inside ordinary web text and colors it orange. That includes commands, snippets, file names, SQL and API calls, even when the website didn't mark them up as code. Normal text keeps its original look.

> To install the package, run **`pip install requests`** and then import the package using **`import requests`**.

It works on AI chats, docs, forums, blogs, GitHub, Stack Overflow, Reddit and other sites, with no per-site setup. All processing happens locally in your browser.

## Screenshots

| Works on any site (forum thread) | One-click control per site |
|---|---|
| <img src="store/screenshot-forum.png" alt="Commands, paths and Docker instructions highlighted in a forum thread"> | <img src="store/screenshot-popup.png" alt="CodeSpotter popup showing it is active on the site, with counts and toggles"> |

<p align="center">
  <img src="store/screenshot-settings.png" width="820" alt="Settings page with color, detection options and a labelled live preview">
  <br><sub>Settings, with a live preview that runs the real detector on sample text</sub>
</p>

---

## Contents
1. [Install (unpacked)](#install-unpacked)
2. [Using it](#using-it)
3. [How detection works](#how-detection-works)
4. [How highlighting is applied safely](#how-highlighting-is-applied-safely)
5. [Permissions](#permissions)
6. [Project structure](#project-structure)
7. [Testing](#testing)
8. [Packaging and publishing](#packaging-and-publishing-to-the-chrome-web-store)
9. [Known limitations](#known-limitations)

---

## Install (unpacked)

1. Get the code: `git clone https://github.com/zunaidm/codespotter.git`, or click **Code → Download ZIP** on GitHub and extract it.
2. Open `chrome://extensions` in Chrome, Edge, Brave or another Chromium browser (version 105 or newer).
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick this folder, the one that contains `manifest.json`.
5. A welcome tab opens. Click **Allow on all websites** to have it run everywhere automatically. Or skip this and enable it site by site from the toolbar popup.
6. Pin CodeSpotter from the puzzle-piece menu so the icon stays visible.

## Using it

**Popup** (toolbar icon):
- **Master switch:** turns CodeSpotter on or off everywhere.
- **This site card:** shows the status and how many snippets were found. It has buttons for **Enable on this site**, **Just this page** (one-off, no permanent access) and **All websites**, plus a **Highlight on this site** switch.
- **Toggles:** inline code, code blocks, background tint.
- **Code color:** six presets plus a custom color picker.
- **Detection sensitivity:** Strict, Balanced (default) or Eager.
- **Restore defaults** and **All settings**.

**Settings page** (`All settings` or right-click the icon → Options):
- Site access management (all websites, individually allowed sites, sites you turned off).
- Appearance:
  - code color, with automatic contrast adjustment
  - background color and strength
  - dotted underline (so code isn't marked by color alone)
  - recolor syntax-highlighted blocks
- Detection:
  - inline and blocks
  - marked-up code
  - code in plain text
  - monospace text
  - sensitivity
- A **live preview** runs the real detector on sample text or on text you paste. It is framed and labelled **PREVIEW — EXAMPLE ONLY** so nobody mistakes the sample commands for setup steps.

Settings are stored in `chrome.storage.sync`. They survive restarts and follow you across Chrome installs when Chrome sync is on.

---

## How detection works

Coloring `<code>` and `<pre>` is easy. The hard part is recognizing code embedded in normal paragraphs without coloring regular English. The detector (`src/content/detector.js`) is a pure function with no DOM access, so it can be unit-tested in Node:

```
detect(text, { sensitivity, pageBoost, inline, block }) → [{ start, end, kind: 'inline'|'block', score, rule }]
```

### 1. Text runs, not text nodes
The content script joins the visible text of each block element (`p`, `li`, `td`, `div`…) into a single *run* and keeps a map back to the DOM. That means code that a website splits across inline elements is still seen whole. A common example is a command with an auto-linked URL: `git clone <a>https://…</a>`.
- **Nested blocks:** become line breaks.
- **Buttons, inputs, editors and `<code>` elements:** become hard boundaries that no detection can cross.

### 2. Line pass (multi-line code without markup)
Every line gets a score from whole-line signals:
- a keyword at the start (`def`, `class`, `for … in … :`, `function`, `#include`…)
- trailing `;` `{` `}`, or closers like `}` and `end`
- shell prompts (`$ `, `>>>`, `PS C:\>`)
- CSS declarations, JSON key/value lines, HTML tags
- symbol density
- a **prose penalty** when a line is dense with English function words

Neighbouring lines then smooth each other:
- a lone `}` next to code is code
- an indented line after a line ending in `:` or `{` is code
- a comment between two code lines is code
- three or more consecutive `key: value` lines become a YAML block

### 3. Inline pass (code inside sentences)
On prose lines, independent extractors each propose candidate spans with a confidence score:

| Extractor | Examples |
|---|---|
| Shell / PowerShell / Windows commands | `npm install express`, `sudo apt-get update`, `Get-ChildItem -Path C:\`, `docker run -d -p 8080:80 nginx` |
| Statements | `import requests`, `from flask import Flask`, `const x = …;`, `def f(a):`, `public static void main(…)`, `#include <stdio.h>`, `<?php … ?>`, `export default App;` |
| SQL | `SELECT * FROM users WHERE id = 1;`, `INSERT INTO …`, `UPDATE … SET …` |
| Calls and member chains | `console.log("x")`, `requests.get(url).json()`, `print()` |
| Assignments and operators | `user.name = "John";`, `a === b`, `count += 1`, `std::cout << x;` |
| Markup | `<div class="x">`, `<br>`, `<!-- … -->` |
| Literals | `{"name": "John"}`, `["a", "b"]` |
| Code-shaped tokens | `snake_case`, `camelCase`, `obj.member.path`, `package.json`, `--save-dev`, `~/.bashrc`, `/var/log/x`, `C:\Users`, `$HOME`, `PORT=4000`, `NODE_ENV`, `__init__`, regex literals |
| Errors | `TypeError: Cannot read properties of undefined` |
| Dockerfile | `FROM node:20-alpine`, `CMD ["npm", "start"]` |
| Markdown leftovers | `` `code` `` |

**Command parsing** consumes arguments token by token and stops at:
- English function words (`and`, `then`, `to`, `the`…)
- adverbs (`afterwards`, `manually`)
- prose verbs (`installs`, `shows`)
- a word followed by an article ("…adds **the** directory")
- sentence punctuation

So "run `pip install requests` and then…" highlights exactly the command.

**Expression scanning** uses the fact that code alternates operands and operators. When two operands touch with nothing between them ("x = 5 *apples*"), or a function word appears where an operand should be, the expression has ended.

### 4. Context and confidence scoring
Ambiguous words have to earn their place:
- **Commands that are also English words** (`make`, `go`, `open`, `find`, `echo`…) need a convincing first argument: a known subcommand, a flag, a real path or a quoted string. "make sure" and "go to the store" are rejected; "`make install`" and "`go build ./...`" are accepted.
- **`import X`** scores high only for known modules or dotted/underscored names, so "import goods from China" stays prose.
- **Single-word keywords** (`let`, `async`, `void`) need language context, for example "the `async` keyword".

Candidates near the threshold get small boosts from:
- **Cue words nearby:** *run, type, install, terminal, function, variable, package…*
- **Other confident detections** in the same run.
- **A technical page:** many `<pre>`/`<code>` elements or confident detections.

Spans at or above the threshold are kept: Strict 0.75, Balanced 0.60, Eager 0.47.

**Markup and monospace.** `<code>`, `<pre>`, `<kbd>`, `<samp>` and common syntax-highlighter classes (`hljs`, `language-*`, `prism-code`, `shiki`, …) are colored by CSS. Inline text that a site renders in a monospace font is treated as code only if it also looks like code. Design labels like "NEW" or dates don't qualify.

### Measured accuracy
- **Hand-labelled corpus** (`test/detector.test.js`): 131 sentences, including every example from the spec. 100% exact.
- **Held-out realistic corpus** (`test/heldout.test.js`): 76 sentences of docs, AI-assistant answers, forum posts, news, recipes, fiction and Bangla mixed text. 100% exact.
- **False-positive stress test** on 12.8 MB of literature, chat logs and reviews (Project Gutenberg / NLTK webtext):

  | Sensitivity | Paragraphs flagged |
  |---|---|
  | Strict | 4 of 63,701 |
  | Balanced | 19 of 63,701 (0.03%), several of them real file names like `bllcr10.txt` |
  | Eager | 126 of 63,701 |

- **Throughput:** about 2.5 MB of text per second in Node.

These numbers come from these corpora. Real pages will produce edge cases. See [Known limitations](#known-limitations).

---

## How highlighting is applied safely

CodeSpotter **never rewrites page content**:

- **Plain-text and monospace code** is colored with the **CSS Custom Highlight API**. The content script registers `StaticRange` objects with `CSS.highlights`, and an injected `::highlight(codespotter-inline | codespotter-block)` rule paints them. Nothing is wrapped, split or replaced. No `innerHTML`, no text-node splitting, no extra elements. As a result:
  - Links, buttons, event listeners and React/Vue/Svelte bookkeeping are untouched. A framework can keep updating its text nodes, as streaming AI chats do.
  - Selection, copy and paste return exactly the original text.
  - There are no layout shifts, because only `color`, `background-color` and an optional underline are painted.
- **Marked-up code** (`<code>`, `<pre>`…) is colored by a single injected `<style id="codespotter-style">`. It's the only node CodeSpotter adds to a page, and the test suite verifies that.
- **Skipped entirely:**
  - `script`, `style`, `svg`, `canvas`, `iframe`
  - form controls (`input`, `textarea`, `select`, `button`)
  - `nav`, `menu`, `dialog`, and ARIA widget roles (menu, toolbar, tab, button…)
  - `contenteditable` regions and code editors (CodeMirror, Monaco, Ace, ProseMirror, Quill)
  - anything marked `data-codespotter-ignore`
- **Dynamic content:** a `MutationObserver` marks only the *blocks* that changed as dirty.
  - Work is debounced: 160 ms of quiet, but never more than 900 ms while content is still streaming in.
  - Processing is time-sliced in `requestIdleCallback`, about 10 ms per slice.
  - Each block's text signature is cached, so unchanged blocks are never re-analyzed.
  - Because highlights don't mutate the DOM, the observer can't loop.
  - Ranges belonging to removed nodes are pruned.
  - SPA navigations are just DOM changes, so they're handled the same way.
- **Large pages:** a 5,000-paragraph page is fully processed in about 0.5 s with no long tasks over 50 ms. There's a hard cap of 25,000 ranges per page.
- **Readable color:** with *Adjust for contrast* on (the default), the code color is darkened or lightened against the page background until it reaches 4.5:1 (7:1 when the OS asks for more contrast). Theme switches on `<html>`/`<body>` are followed. In Windows High Contrast (`forced-colors`) CodeSpotter steps aside.

---

## Permissions

| Permission | Why |
|---|---|
| `storage` | Save your settings (`chrome.storage.sync`). |
| `scripting` | Register the content script for the sites you allow, and inject it into an open tab when you click *Just this page* or grant a site. |
| `activeTab` | **Just this page:** run once on the current tab without any lasting site access. |
| `optional_host_permissions: *://*/*` | **Not granted at install.** You grant it from the welcome page or settings (all sites), or per site from the popup. CodeSpotter needs to read page text to find code, so it can only run where you allow it. |

No remote code, no external requests, no analytics. The extension pages use a strict CSP (`script-src 'self'`).

---

## Project structure

```
manifest.json                 MV3 manifest
background.js                 Service worker: syncs the dynamic content script with granted sites
icons/                        16/32/48/128 px icons
src/
  shared/settings.js          Defaults, sanitizing, per-site rules (used everywhere)
  content/detector.js         Detection engine (pure, UMD, unit-tested in Node)
  content/content.js          DOM runs, Highlight API, stylesheet, MutationObserver, scheduling
  popup/                      Toolbar popup (HTML/CSS/JS)
  options/                    Settings page with live preview
  welcome/                    First-run page (permission choice)
  ui/ui.css, ui/preview.js    Shared UI styles and the live preview widget
test/
  detector.test.js            Labelled corpus (precision/recall)
  heldout.test.js             Held-out realistic corpus
  prose-fp.js                 False-positive stress tool for large prose files
  e2e.py                      Real Chrome + Playwright end-to-end suite (~47 checks)
  fixtures/                   Test pages (mixed content, streaming chat, SPA)
tools/
  make_icons.py               Icon generator
  store_assets.py             Regenerates Web Store screenshots and promo tiles
  store-src/                  Demo pages used for the screenshots
  package.ps1, package.sh     Build the upload ZIP
store/                        Screenshots, promo tiles, 512 px logo
STORE_LISTING.md              Copy-paste text for the Web Store dashboard
PRIVACY.md                    Privacy policy
TESTING.md                    Manual test checklist for real websites
```

---

## Testing

**Unit tests** (Node 18+, no dependencies):
```bash
npm test                      # runs both corpora
node test/detector.test.js --verbose
SENS=balanced node test/prose-fp.js some-large-english-text.txt   # false-positive stress test
```

**End-to-end in a real browser** (Python 3 + Playwright, using Chrome for Testing or Chromium; branded Chrome 137+ no longer accepts `--load-extension`):
```bash
pip install playwright
python -m playwright install chromium          # Playwright's Chromium accepts unpacked extensions
python test/e2e.py --chrome /path/to/chromium  # e.g. the path printed by the install step
python test/e2e.py --chrome /path/to/chromium --shots out/   # also saves screenshots
```

The e2e suite loads the unpacked extension and checks:
- detection on mixed content, including commands split by links
- multi-line `pre-wrap` and `<br>` blocks
- skipping of editables, inputs, buttons and nav
- that no DOM mutations happen besides the one `<style>`
- `<code>` and `<pre>` coloring with syntax token colors preserved
- that clipboard copy is unchanged
- live settings changes (inline toggle, master switch, per-site disable, color, background, auto-contrast ratio)
- a streaming chat: text is never corrupted and stale highlights are dropped after an edit
- SPA navigation
- a 5,000-paragraph page (exact count, no long tasks)
- the popup, options and welcome pages: no errors, the preview works, the per-site switch writes storage

Real-website checks are in **[TESTING.md](TESTING.md)**.

---

## Packaging and publishing to the Chrome Web Store

1. Bump `version` in `manifest.json` for every upload.
2. Build the ZIP. It must contain `manifest.json` at the root, and leaves out tests and store art.
   - Windows: `powershell -ExecutionPolicy Bypass -File tools\package.ps1`
   - macOS/Linux: `sh tools/package.sh`
   - The output is `dist/codespotter-<version>.zip`.
3. Go to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole). Registration is a one-time $5 fee.
4. **New item** → upload the ZIP.
5. **Store listing:** paste the text from `STORE_LISTING.md` and upload the images:
   - icon: `icons/icon128.png`
   - screenshots (1280×800): `store/screenshot-*.png`
   - small promo tile: `store/promo-small-440x280.png`
   - marquee: `store/promo-marquee-1400x560.png`
6. **Privacy practices:**
   - single purpose
   - permission justifications (copy them from `STORE_LISTING.md`)
   - "does not collect user data" for every category
   - certify the developer program policies
   - privacy policy URL: host `PRIVACY.md` somewhere public, for example a GitHub Pages site or a public gist
7. **Distribution:** public, all regions. Submit for review.

Host-permission extensions usually get a more careful review. Asking for access as an *optional* permission, keeping a clear single purpose and making no network calls all help.

---

## Known limitations

These are documented honestly rather than papered over:

- **English prose boundaries.** The command and expression stop rules rely on English function words. Around code in other Latin-script languages (German, Spanish…), a trailing word can occasionally be swallowed into a command, for example "führe `npm install express` **aus**". Non-Latin scripts such as Bangla work well, because they never look like arguments.
- **Ambiguous single words.** A bare identifier that is also a normal word, like "the `date` variable" or "call `render`", is usually *not* highlighted unless it has code shape (`render()`, `user_date`). Bare language keywords (`let`, `async`) need context. Recall is traded for precision on purpose.
- **Code-shaped prose.** Text that genuinely looks like code is highlighted:
  - file names (`report.txt`)
  - environment-style tokens (`ABC_DEF`)
  - math with `==` or `+=`
  - missing-space typos (`end.then`) are mostly, but not always, rejected
- **YAML and Markdown look like prose.** Single `key: value` lines aren't highlighted; three or more consecutive lines are. Markdown `# headings` and `- lists` are left alone.
- **Shadow DOM and iframes** are not scanned. Content inside web components with shadow roots, or inside embedded frames (CodePen, some doc embeds), won't be highlighted. Painting highlights inside a shadow root would require injecting styles into it.
- **Canvas-rendered text** (Google Docs, Figma, some editors) can't be highlighted by any extension.
- **Block detection uses tag names.** A `<span style="display:block">` used as a paragraph is detected via computed style only between adjacent text nodes. Exotic layouts may merge or split runs differently from how they look.
- **Highlight API styling** supports color, background and underline, but not padding or rounded corners. Plain-text code gets square backgrounds; `<code>` gets rounded ones.
- **Auto-contrast** measures the page background, not each element's own background. On a light page with dark code boxes, you may prefer turning it off or picking a lighter color.
- **Text editing areas are intentionally not highlighted:** `contenteditable`, chat input boxes, code editors.
- **Chrome 105+ only** (CSS Custom Highlight API). In browsers without it, only `<code>`/`<pre>` are colored.
- **Size caps.** Very large pages are capped at 25,000 highlighted ranges, and a single block analyzes at most 20,000 characters.
- **Pages that are not allowed:** Chrome itself blocks extensions on `chrome://` pages, the Chrome Web Store, and on `file://` URLs unless you enable "Allow access to file URLs".

## Contributing
Found text that should (or shouldn't) be highlighted? That's the most useful contribution:
1. Add the paragraph to `test/heldout.test.js`, with the code wrapped in `⟦ ⟧`.
2. Adjust the rule in `src/content/detector.js`.
3. Make sure `npm test` and the false-positive stress test (`test/prose-fp.js`) still pass.
4. Open a pull request.

Contact: codespotter@innobyte.io

## License
[MIT](LICENSE) © 2026 Zunaid Mahdi / Innobyte. Free to use, modify and redistribute with the copyright notice.
