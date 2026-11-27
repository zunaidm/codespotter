/* CodeSpotter — options page */
'use strict';
const S = globalThis.CodeSpotterSettings;
const $ = (id) => document.getElementById(id);

const SAMPLE = [
  'Example from a Python tutorial: "To install the package, run pip install requests and then import the package using import requests."',
  'Example from a forum post: "My package.json has a dev script, so I start it with npm run dev. Port 3000 was busy, so I set PORT=4000."',
  'Example from a JavaScript guide: "const user = { name: \'John\' }; creates an object, and console.log(user.name) prints it."',
  'Example from a database answer: "I checked the record with SELECT * FROM users WHERE id = 1; and it was there."',
  'Ordinary sentences stay untouched: make sure you import the goods before the store opens, then go home.'
].join('\n\n');

const SENS_HELP = {
  conservative: 'Only very clear code. Fewest false positives.',
  balanced: 'Recommended. Clear code plus likely snippets in technical text.',
  aggressive: 'Catches more snippets; may occasionally color normal words.'
};

let settings = null;
let savedTimer = 0;

function flashSaved() {
  $('saved').textContent = 'Saved';
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => { $('saved').textContent = ''; }, 1200);
}

function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

const BOOL_KEYS = ['autoContrast', 'bgEnabled', 'underline', 'overrideSyntax', 'inlineEnabled', 'blockEnabled', 'detectMarkup', 'detectPatterns', 'detectMonospace'];

function renderControls() {
  for (const k of BOOL_KEYS) $(k).checked = settings[k];
  $('color').value = settings.color.toLowerCase();
  $('bgColor').value = settings.bgColor.toLowerCase();
  $('bgOpacity').value = settings.bgOpacity;
  $('bgRow').classList.toggle('hidden', !settings.bgEnabled);
  for (const r of document.querySelectorAll('input[name="sensitivity"]')) r.checked = r.value === settings.sensitivity;
  $('sensHelp').textContent = SENS_HELP[settings.sensitivity];
  for (const sw of document.querySelectorAll('.swatch')) sw.setAttribute('aria-pressed', String(sw.dataset.color === settings.color));
  renderPreview();
}

function renderPreview() {
  CodeSpotterPreview.render($('preview'), settings);
}

async function update(patch) {
  Object.assign(settings, patch);
  renderControls();
  await S.set(patch);
  flashSaved();
}
const updateDebounced = debounce(update, 250);

function siteChip(label, onRemove, removeLabel) {
  const li = document.createElement('li');
  li.textContent = label;
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = '×';
  b.setAttribute('aria-label', removeLabel);
  b.addEventListener('click', onRemove);
  li.appendChild(b);
  return li;
}

async function renderAccess() {
  const perms = await chrome.permissions.getAll();
  const origins = perms.origins || [];
  const all = origins.includes(S.ALL_SITES) || origins.includes('<all_urls>');
  $('allStatus').textContent = all ? 'Allowed — runs automatically on every website.' : 'Not allowed — runs only on the sites below.';
  const btn = $('allBtn');
  btn.textContent = all ? 'Remove access' : 'Allow on all websites';
  btn.className = all ? 'btn btn-danger' : 'btn btn-primary';

  const list = $('grantedList');
  list.textContent = '';
  for (const o of origins.filter((x) => x !== S.ALL_SITES && x !== '<all_urls>')) {
    const host = o.replace(/^[^:]+:\/\//, '').replace(/\/\*$/, '');
    list.appendChild(siteChip(host, async () => {
      await chrome.permissions.remove({ origins: [o] });
      renderAccess();
    }, 'Remove access for ' + host));
  }

  const dlist = $('disabledList');
  dlist.textContent = '';
  for (const h of settings.disabledSites) {
    dlist.appendChild(siteChip(h, async () => {
      await S.setSiteDisabled(h, false);
      settings = await S.get();
      renderAccess();
      flashSaved();
    }, 'Turn CodeSpotter back on for ' + h));
  }
}

function buildSwatches() {
  const wrap = $('colorSwatches');
  for (const c of S.PRESET_COLORS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.dataset.color = c;
    b.style.background = c;
    b.setAttribute('aria-label', 'Use color ' + c);
    b.addEventListener('click', () => update({ color: c }));
    wrap.insertBefore(b, $('color'));
  }
}

async function init() {
  settings = await S.get();
  buildSwatches();
  CodeSpotterPreview.setText($('preview'), SAMPLE);
  renderControls();
  renderAccess();

  for (const k of BOOL_KEYS) $(k).addEventListener('change', (e) => update({ [k]: e.target.checked }));
  $('color').addEventListener('input', (e) => updateDebounced({ color: e.target.value.toUpperCase() }));
  $('bgColor').addEventListener('input', (e) => updateDebounced({ bgColor: e.target.value.toUpperCase() }));
  $('bgOpacity').addEventListener('input', (e) => updateDebounced({ bgOpacity: Number(e.target.value) }));
  for (const r of document.querySelectorAll('input[name="sensitivity"]')) {
    r.addEventListener('change', () => r.checked && update({ sensitivity: r.value }));
  }
  $('allBtn').addEventListener('click', async () => {
    const perms = await chrome.permissions.getAll();
    const all = (perms.origins || []).includes(S.ALL_SITES);
    if (all) await chrome.permissions.remove({ origins: [S.ALL_SITES] });
    else await chrome.permissions.request({ origins: [S.ALL_SITES] }).catch(() => false);
    renderAccess();
  });
  $('reset').addEventListener('click', async () => {
    await S.reset();
    settings = await S.get();
    renderControls();
    renderAccess();
    flashSaved();
  });
  $('tryText').addEventListener('input', debounce((e) => {
    CodeSpotterPreview.setText($('preview'), e.target.value.trim() ? e.target.value : SAMPLE);
    renderPreview();
  }, 150));

  chrome.permissions.onAdded.addListener(renderAccess);
  chrome.permissions.onRemoved.addListener(renderAccess);
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'sync') return;
    settings = await S.get();
    renderControls();
    if ('disabledSites' in changes) renderAccess();
  });
}

init();
