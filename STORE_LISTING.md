# Chrome Web Store listing: copy-paste kit

## Branding
- **Name:** CodeSpotter
- **Store title (manifest `name`, ≤75 chars):** `CodeSpotter — Highlight Code on Any Page`
- **Tagline:** Spots code hidden in ordinary text, on any website.
- **Logo concept:** a dark charcoal rounded tile (#1C1A17) with three "lines of text". The top and bottom lines are muted grey bars. The middle line is an orange `›` prompt chevron followed by an orange bar (#F59E0B): one line of code being *spotted* among normal text. It reads well at 16 px (three bars, the middle one orange) and matches what the extension does: normal text stays neutral, code turns orange.
- **Colors:** Ink #1C1A17 · Amber #F59E0B (UI accent on dark) · Burnt orange #D97706 (default code color) · Warm grey #78726A
- **Voice:** plain, precise, privacy-first. No hype words.

## Short description (manifest `description`, ≤132 chars)
Spots code hidden in ordinary text — commands, snippets, file names — and colors it, on any website. Local-only, no tracking.

## Support / contact email
codespotter@innobyte.io

## Category
Developer Tools

## Language
English

## Detailed description
```
CodeSpotter makes code stand out wherever you read it.

Websites often mix code into ordinary sentences without marking it up: AI chat answers, forum posts, tutorials, docs, issue trackers. CodeSpotter finds it and colors it orange, so commands and snippets jump out while normal text stays exactly as it was.

"To install the package, run pip install requests and then import requests."
→ "pip install requests" and "import requests" are highlighted; the rest of the sentence is untouched.

WHAT IT FINDS
• Terminal commands: npm, pip, git, docker, kubectl, curl, apt, brew, PowerShell cmdlets and more
• Code inside sentences: console.log("hi"), user.name = "John";, a === b, std::cout
• Imports and declarations: import requests, from flask import Flask, const x = …, def f(a):
• SQL: SELECT * FROM users WHERE id = 1;
• HTML, CSS, JSON: <div class="x">, display: flex;, {"name": "John"}
• File names, paths and variables: package.json, ~/.bashrc, C:\Users, $HOME, NODE_ENV, --save-dev
• Multi-line code with no markup, in chat bubbles and plain-text posts
• Regular <code>, <pre>, <kbd> and syntax-highlighted blocks

SMART, NOT TRIGGER-HAPPY
CodeSpotter scores every candidate by structure and context. "make sure", "go to the store" and "import goods" stay normal text. "make install", "go build ./..." and "import numpy" are highlighted. Choose Strict, Balanced or Eager detection.

DOESN'T BREAK PAGES
CodeSpotter colors text with the browser's built-in CSS Highlight API. It never rewrites the page: links, buttons, forms and editors keep working, copy/paste gives you the original text, and nothing shifts around. Fast on long pages and live-updating chats.

YOURS TO STYLE
• Any code color, with automatic contrast adjustment for light and dark sites
• Optional background tint and dotted underline
• Separate switches for inline code and code blocks
• Turn it off for any website with one click

PRIVATE BY DESIGN
• Runs only on sites you allow. No access to all websites unless you grant it.
• 100% local: no network requests, no analytics, no account.
```

## Single purpose (dashboard field)
CodeSpotter has a single purpose: to visually distinguish code (commands, snippets, file names, markup) from normal text on web pages by coloring it, so that code embedded in ordinary text is easier to identify.

## Permission justifications (dashboard fields)
- **storage:** Saves the user's display and detection settings (code color, toggles, sensitivity, sites where the user turned the extension off) in chrome.storage.sync.
- **scripting:** Registers the highlighting content script for the sites the user has allowed, and injects it into an already-open tab right after the user grants access or chooses "Just this page", so a reload isn't needed.
- **activeTab:** Lets the user run the highlighter once on the current tab ("Just this page") without giving the extension lasting access to that site.
- **Host permission (optional, \*://\*/\*):** Requested only at the user's request (welcome page, settings, or per site in the popup). The extension must read a page's text locally to find and color code on it. No page content is stored or transmitted.
- **Remote code:** No. All JavaScript is included in the package.

## Data usage (dashboard checkboxes)
- Collects: **none** of the listed data types.
- Certify: does not sell user data to third parties; does not use or transfer it for purposes unrelated to the single purpose; does not use or transfer it to determine creditworthiness or for lending.

## Images
| Asset | File | Size |
|---|---|---|
| Store icon | `icons/icon128.png` | 128×128 |
| Screenshot 1: AI chat answer | `store/screenshot-chat.png` | 1280×800 |
| Screenshot 2: forum thread | `store/screenshot-forum.png` | 1280×800 |
| Screenshot 3: popup | `store/screenshot-popup.png` | 1280×800 |
| Screenshot 4: settings with live preview | `store/screenshot-settings.png` | 1280×800 |
| Small promo tile | `store/promo-small-440x280.png` | 440×280 |
| Marquee promo tile | `store/promo-marquee-1400x560.png` | 1400×560 |
| Large logo (website, socials) | `store/logo-512.png` | 512×512 |

## Suggested screenshot captions
1. Commands and snippets inside an AI answer, highlighted. Prose untouched.
2. Works on any site: forums, docs, issue trackers.
3. One-click control per site, with live counts.
4. Pick your color and sensitivity, and test it with your own text.
