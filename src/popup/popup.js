/* CodeSpotter — popup */
'use strict';
const S = globalThis.CodeSpotterSettings;
const $ = (id) => document.getElementById(id);
const CONTENT_FILES = ['src/shared/settings.js', 'src/content/detector.js', 'src/content/content.js'];

let settings = null;
let tab = null;
let pattern = null;
let host = '';

function debounce(fn, ms) {
  let t = 0;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

function button(label, cls, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn ' + (cls || '');
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

async function getStatus() {
  if (!tab || !pattern) return null;
  try {
    return await chrome.tabs.sendMessage(tab.id, { type: 'codespotter:status' });
  } catch (e) {
    return null; // no content script in this tab
  }
}

function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

async function renderSite() {
  const badge = $('badge');
  const status = $('siteStatus');
  const actions = $('siteActions');
  const toggleRow = $('siteToggleRow');
  actions.textContent = '';
  status.textContent = '';
  toggleRow.classList.add('hidden');
  $('host').textContent = host || 'This page';

  const setBadge = (text, cls) => { badge.textContent = text; badge.className = 'badge ' + (cls || ''); };

  if (!pattern) {
    setBadge('Unavailable', 'off');
    status.textContent = 'Chrome does not allow extensions on this page (browser pages, the Web Store, local files).';
    return;
  }

  const [hasSite, hasAll] = await Promise.all([
    chrome.permissions.contains({ origins: [pattern] }),
    chrome.permissions.contains({ origins: [S.ALL_SITES] })
  ]);
  const hasPerm = hasSite || hasAll;
  const st = await getStatus();
  const disabledHere = S.isSiteDisabled(settings, host);

  if (hasPerm || st) {
    toggleRow.classList.remove('hidden');
    $('siteEnabled').checked = !disabledHere;
    $('siteEnabled').disabled = !settings.enabled;
  }

  if (!settings.enabled) {
    setBadge('Paused', 'off');
    status.textContent = 'CodeSpotter is switched off everywhere. Use the switch above to turn it back on.';
    return;
  }
  if (disabledHere) {
    setBadge('Off here', 'off');
    status.textContent = 'You turned highlighting off for this site.';
    return;
  }

  if (st && st.running) {
    setBadge('Active', 'on');
    const c = st.counts || {};
    const span = document.createElement('span');
    span.className = 'counts';
    span.textContent = [plural(c.inline || 0, 'inline snippet', 'inline snippets'), plural(c.block || 0, 'code line', 'code lines'), plural(c.markup || 0, 'marked-up element', 'marked-up elements')].join(' · ');
    status.appendChild(span);
    if (!st.supported) {
      status.appendChild(document.createElement('br'));
      status.appendChild(document.createTextNode('This browser lacks the CSS Highlight API, so only <code>/<pre> are colored.'));
    }
    if (!hasPerm) {
      status.appendChild(document.createElement('br'));
      status.appendChild(document.createTextNode('Running on this page only.'));
      actions.append(button('Always run on ' + host, 'btn-primary', enableSite));
    }
    return;
  }

  if (hasPerm) {
    setBadge('Ready', '');
    status.textContent = 'Allowed on this site. It starts automatically on new page loads.';
    actions.append(button('Start on this page', 'btn-primary', runOnce));
    return;
  }

  setBadge('Not enabled', 'off');
  status.textContent = 'CodeSpotter only runs where you allow it.';
  actions.append(
    button('Enable on ' + host, 'btn-primary', enableSite),
    button('Just this page', '', runOnce),
    button('All websites', 'btn-ghost', enableAll)
  );
}

async function enableSite() {
  // The popup may close while Chrome shows the prompt; the background worker
  // then finishes the job (registers the script and injects into open tabs).
  const ok = await chrome.permissions.request({ origins: [pattern] }).catch(() => false);
  if (ok) setTimeout(renderSite, 350);
}

async function enableAll() {
  const ok = await chrome.permissions.request({ origins: [S.ALL_SITES] }).catch(() => false);
  if (ok) setTimeout(renderSite, 350);
}

async function runOnce() {
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: CONTENT_FILES });
  } catch (e) {
    await chrome.runtime.sendMessage({ type: 'codespotter:inject', tabId: tab.id }).catch(() => null);
  }
  setTimeout(renderSite, 400);
}

function renderControls() {
  $('enabled').checked = settings.enabled;
  for (const k of ['inlineEnabled', 'blockEnabled', 'bgEnabled']) $(k).checked = settings[k];
  $('color').value = settings.color.toLowerCase();
  $('bgColor').value = settings.bgColor.toLowerCase();
  $('bgColorRow').classList.toggle('hidden', !settings.bgEnabled);
  for (const r of document.querySelectorAll('input[name="sensitivity"]')) r.checked = r.value === settings.sensitivity;
  for (const sw of document.querySelectorAll('.swatch')) sw.setAttribute('aria-pressed', String(sw.dataset.color === settings.color));
}

function buildSwatches() {
  const wrap = $('colorSwatches');
  const custom = $('color');
  for (const c of S.PRESET_COLORS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.dataset.color = c;
    b.style.background = c;
    b.setAttribute('aria-label', 'Use color ' + c);
    b.addEventListener('click', () => update({ color: c }));
    wrap.insertBefore(b, custom);
  }
}

async function update(patch) {
  Object.assign(settings, patch);
  renderControls();
  await S.set(patch);
  if ('enabled' in patch || 'disabledSites' in patch) setTimeout(renderSite, 250);
  else if ('inlineEnabled' in patch || 'blockEnabled' in patch || 'sensitivity' in patch) setTimeout(renderSite, 900);
}

const updateColorDebounced = debounce((k, v) => update({ [k]: v.toUpperCase() }), 250);

async function init() {
  settings = await S.get();
  // ?tabId=N lets the popup be opened as a page against a specific tab (used by the test-suite)
  const forced = Number(new URLSearchParams(location.search).get('tabId'));
  if (forced) tab = await chrome.tabs.get(forced).catch(() => null);
  else [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  pattern = tab && tab.url ? S.originPattern(tab.url) : null;
  try { host = tab && tab.url ? new URL(tab.url).hostname : ''; } catch (e) { host = ''; }

  buildSwatches();
  renderControls();

  $('enabled').addEventListener('change', (e) => update({ enabled: e.target.checked }));
  for (const k of ['inlineEnabled', 'blockEnabled', 'bgEnabled']) {
    $(k).addEventListener('change', (e) => update({ [k]: e.target.checked }));
  }
  $('color').addEventListener('input', (e) => updateColorDebounced('color', e.target.value));
  $('bgColor').addEventListener('input', (e) => updateColorDebounced('bgColor', e.target.value));
  for (const r of document.querySelectorAll('input[name="sensitivity"]')) {
    r.addEventListener('change', () => r.checked && update({ sensitivity: r.value }));
  }
  $('siteEnabled').addEventListener('change', async (e) => {
    await S.setSiteDisabled(host, !e.target.checked);
    settings = await S.get();
    setTimeout(renderSite, 250);
  });
  $('reset').addEventListener('click', async () => {
    await S.reset();
    settings = await S.get();
    renderControls();
    setTimeout(renderSite, 300);
  });
  $('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());

  await renderSite();
}

init();
