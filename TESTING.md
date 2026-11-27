# Manual test checklist (real websites)

The automated suites (`npm test`, `python test/e2e.py`) cover the engine and browser behavior on local fixtures. Before each release, also spend about 15 minutes on real sites, because their DOMs are what break extensions.

## Setup
1. `chrome://extensions` → Developer mode → **Load unpacked** → this folder.
2. On the welcome tab, click **Allow on all websites**. Or use the popup's **Enable on this site** per site.
3. Open DevTools → Console on each site and confirm there are no errors that mention `codespotter`.

## Sites and what to check

| Site | Check |
|---|---|
| ChatGPT / Claude / Gemini (any AI chat) | Ask "how do I install express and requests?". While the answer streams, commands in sentences turn orange and the text never garbles or duplicates. Code blocks are colored. **The input box is never highlighted.** Editing or regenerating a message updates the highlights. |
| GitHub: README, issues, PR comments | Inline `code` and fenced blocks are colored, and syntax colors stay unless *Recolor syntax-highlighted code* is on. File views and the code editor still work. Navigating between repo pages (SPA) keeps working. |
| Stack Overflow question page | Inline code and blocks are colored. Prose in answers isn't. Voting, comment and edit buttons work. |
| Reddit (new and old) | Commands in plain-text comments are highlighted. Expanding comments and infinite scroll pick up new content. |
| Medium / Dev.to article | Code blocks and inline code are colored. Article prose isn't. |
| MDN, Python docs, Node docs | Lots of `<code>`, so the page boost kicks in, with no visible lag while scrolling. |
| Wikipedia (non-technical article) | **Nothing** should be highlighted. |
| A news site | **Nothing** should be highlighted. |
| Gmail / Google Docs | Gmail message bodies may highlight commands. The compose box must not. Google Docs uses canvas, so nothing is expected. |

## Behavior checks
- [ ] **Copy:** select a paragraph with highlighted code → copy → paste into Notepad. The text is identical.
- [ ] **Rich paste:** paste into Google Docs. No orange color comes along.
- [ ] **Selection:** drag-select across highlighted text. The selection looks normal.
- [ ] **Popup master switch:** off removes all colors instantly; on restores them.
- [ ] **Highlight on this site** off: the site goes plain and stays plain after reload. The chip appears in Settings → *Turned off on*.
- [ ] **Inline code** and **Code blocks** toggles each work independently.
- [ ] **Background tint:** on/off, color and strength (in Settings) all apply live.
- [ ] **Dotted underline** appears when turned on.
- [ ] **Sensitivity:** Strict / Balanced / Eager visibly changes how much is highlighted on a forum page.
- [ ] **Dark mode site:** colors stay readable (auto-contrast). Toggle the site's theme switch and the color adapts.
- [ ] **Restore defaults** resets appearance but keeps your per-site rules.
- [ ] **Permissions:** remove "All websites" in Settings. Sites stop running on new loads, and the popup offers *Enable on this site* and *Just this page*.
- [ ] **Just this page:** works without granting lasting access. After reload, it's gone.
- [ ] **Keyboard:** Tab through the popup and Settings. Every control is reachable, focus is visible, and Space toggles switches.
- [ ] **Performance:** open a very long page (a long GitHub issue, a huge docs page) and scroll. Nothing stutters, and Task Manager shows no CPU spike after the page settles.

## Reporting a false positive / negative
Copy the paragraph and the expected result into `test/heldout.test.js` using the `⟦code⟧` marker format. Then run `node test/heldout.test.js` to reproduce it, adjust the rule, and re-run all three test commands to make sure nothing else regressed.
