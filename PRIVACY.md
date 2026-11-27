# CodeSpotter Privacy Policy

_Last updated: 27 November 2026_

CodeSpotter is a browser extension that colors code inside web page text. It is built to work entirely on your device.

## What CodeSpotter accesses
- **Web page text, on sites you allow.** To find code, the extension reads the visible text of pages where you have enabled it: on all websites, on sites you picked, or on a single page you chose with "Just this page". This text is analyzed in memory inside your browser and then discarded.
- **Your settings.** For example, colors, toggles and the list of sites where you turned CodeSpotter off. These are saved with Chrome's `storage.sync` API. If Chrome sync is on, Chrome syncs them across your signed-in browsers, as it does for any extension's settings.

## What CodeSpotter does not do
- It does not collect, store, sell or share personal data or web page content.
- It does not send any data to the developer or to any third party. The extension makes **no network requests**.
- It has no analytics, telemetry, ads, accounts or tracking.
- It does not run remote code. All code ships inside the extension package.
- It does not change the content of the pages you visit. It only paints colors over existing text.

## Permissions
- `storage`: save your settings.
- `scripting` and `activeTab`: run the highlighter on pages you allow, or on the current tab when you ask.
- Optional host access (`*://*/*`): only when you grant it, so the highlighter can run on those sites automatically. You can revoke it at any time in the extension's settings or at `chrome://extensions`.

## Data retention
CodeSpotter retains no page data. Settings remain until you change them, click "Restore defaults", or uninstall the extension.

## Children's privacy
CodeSpotter does not knowingly collect any information from anyone, including children.

## Changes
If this policy changes, the updated version will be published at this URL with a new date.

## Contact
Questions or concerns: **codespotter@innobyte.io**

CodeSpotter is open source (MIT License); you can read exactly what it does in its source code.
