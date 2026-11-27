/*
 * CodeSpotter — background service worker
 *
 * CodeSpotter does not ask for "all websites" at install time. Host access is
 * an optional permission that the user grants either for every site (welcome
 * page / options) or site by site (popup). This worker keeps the dynamically
 * registered content script in sync with whatever the user has granted.
 */
'use strict';
importScripts('src/shared/settings.js');

const SCRIPT_ID = 'codespotter-main';
const CONTENT_FILES = ['src/shared/settings.js', 'src/content/detector.js', 'src/content/content.js'];

async function grantedOrigins() {
  const perms = await chrome.permissions.getAll();
  return (perms.origins || []).filter((o) => /^(\*|https?):\/\//.test(o) || o === '<all_urls>');
}

let syncing = Promise.resolve();
function syncRegistration() {
  // Serialized, and never throws: permission and lifecycle events can arrive back-to-back.
  syncing = syncing.then(doSync).catch((e) => console.warn('CodeSpotter: content script sync failed', e));
  return syncing;
}

/**
 * Idempotent. Chrome keeps registrations across extension reloads/updates,
 * and getRegisteredContentScripts() can briefly report a stale answer then,
 * so "check, then register" is not reliable. Instead: try to register; if the
 * ID already exists, update it in place.
 */
async function doSync() {
  const origins = await grantedOrigins();
  if (!origins.length) {
    await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] }).catch(() => {});
    return;
  }
  const def = {
    id: SCRIPT_ID,
    matches: origins,
    js: CONTENT_FILES,
    runAt: 'document_idle',
    allFrames: false,
    persistAcrossSessions: true
  };
  try {
    await chrome.scripting.registerContentScripts([def]);
  } catch (e) {
    if (!/duplicate/i.test(String(e && e.message))) throw e;
    await chrome.scripting.updateContentScripts([def]);
  }
}

/** Inject into already-open tabs that just became allowed, so no reload is needed. */
async function injectIntoOpenTabs(origins) {
  if (!origins || !origins.length) return;
  const patterns = origins.map((o) => (o === '<all_urls>' ? '*://*/*' : o));
  let tabs = [];
  try { tabs = await chrome.tabs.query({ url: patterns }); } catch (e) { return; }
  await Promise.all(tabs.map((tab) => injectTab(tab.id)));
}

async function injectTab(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: CONTENT_FILES });
    return true;
  } catch (e) {
    return false; // e.g. chrome:// pages, the Web Store, or no permission
  }
}

chrome.runtime.onInstalled.addListener(async (details) => {
  await syncRegistration();
  if (details.reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/welcome/welcome.html') });
  }
});

chrome.runtime.onStartup.addListener(() => { syncRegistration(); });

chrome.permissions.onAdded.addListener(async (perms) => {
  await syncRegistration();
  await injectIntoOpenTabs(perms.origins).catch(() => {});
});

chrome.permissions.onRemoved.addListener(() => { syncRegistration(); });

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'codespotter:inject' || typeof msg.tabId !== 'number') return false;
  // Only our own extension pages (popup/options) can send this message.
  if (sender.id !== chrome.runtime.id || (sender.url && !sender.url.startsWith(chrome.runtime.getURL('')))) return false;
  injectTab(msg.tabId).then((ok) => sendResponse({ ok }));
  return true;
});
