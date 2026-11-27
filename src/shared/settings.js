/*
 * CodeSpotter — shared settings helpers.
 * Loaded by the background worker (importScripts), the content script, the
 * popup and the options page. Settings live in chrome.storage.sync so they
 * survive restarts and follow the user across Chrome installs.
 */
(function (root) {
  'use strict';

  const DEFAULTS = Object.freeze({
    enabled: true,            // master switch
    color: '#D97706',         // code text color
    autoContrast: true,       // nudge the color for readable contrast on light/dark pages
    bgEnabled: false,         // subtle background behind code
    bgColor: '#D97706',
    bgOpacity: 14,            // percent
    underline: false,         // dotted underline so highlighting does not rely on color alone
    inlineEnabled: true,      // code inside sentences
    blockEnabled: true,       // whole lines / multi-line blocks
    overrideSyntax: false,    // recolor tokens inside syntax-highlighted blocks too
    sensitivity: 'balanced',  // conservative | balanced | aggressive
    detectMarkup: true,       // <code>, <pre>, <kbd>, syntax-highlighter classes
    detectPatterns: true,     // code in plain text without markup
    detectMonospace: true,    // text rendered in a monospace font
    disabledSites: []         // hostnames where the user switched CodeSpotter off
  });

  const PRESET_COLORS = ['#D97706', '#EA580C', '#DC2626', '#0891B2', '#7C3AED', '#16A34A'];

  function storage() {
    return root.chrome && root.chrome.storage && root.chrome.storage.sync;
  }

  async function get() {
    const s = storage();
    if (!s) return { ...DEFAULTS };
    const stored = await s.get(null);
    return sanitize({ ...DEFAULTS, ...stored });
  }

  async function set(patch) {
    const s = storage();
    if (!s) return;
    await s.set(sanitize(patch, true));
  }

  async function reset() {
    const s = storage();
    if (!s) return;
    const { disabledSites } = await s.get({ disabledSites: [] });
    await s.clear();
    // keep the user's per-site choices; reset only appearance/detection
    await s.set({ ...DEFAULTS, disabledSites });
  }

  const HEX = /^#[0-9a-fA-F]{6}$/;
  function sanitize(obj, partial) {
    const out = {};
    for (const key of Object.keys(partial ? obj : DEFAULTS)) {
      if (!(key in DEFAULTS)) continue;
      let v = obj[key];
      const d = DEFAULTS[key];
      if (typeof d === 'boolean') v = typeof v === 'boolean' ? v : d;
      else if (key === 'color' || key === 'bgColor') v = HEX.test(v) ? v.toUpperCase() : d;
      else if (key === 'bgOpacity') v = Math.max(4, Math.min(40, Number(v) || d));
      else if (key === 'sensitivity') v = ['conservative', 'balanced', 'aggressive'].includes(v) ? v : d;
      else if (key === 'disabledSites') v = Array.isArray(v) ? [...new Set(v.filter((h) => typeof h === 'string' && h.length < 256))].slice(0, 500) : [];
      out[key] = v;
    }
    return out;
  }

  /** Normalizes a hostname for per-site rules (drops a leading "www."). */
  function siteKey(hostname) {
    return String(hostname || '').toLowerCase().replace(/^www\./, '');
  }

  function isSiteDisabled(settings, hostname) {
    const key = siteKey(hostname);
    return settings.disabledSites.some((h) => key === h || key.endsWith('.' + h));
  }

  async function setSiteDisabled(hostname, disabled) {
    const key = siteKey(hostname);
    const s = await get();
    const list = new Set(s.disabledSites);
    if (disabled) list.add(key); else list.delete(key);
    await set({ disabledSites: [...list] });
  }

  /** Origin match pattern for a URL, or null when the page can't be scripted. */
  function originPattern(url) {
    try {
      const u = new URL(url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      if (/^(chrome\.google\.com|chromewebstore\.google\.com)$/.test(u.hostname)) return null;
      return u.protocol + '//' + u.hostname + '/*';
    } catch (e) {
      return null;
    }
  }

  root.CodeSpotterSettings = Object.freeze({
    DEFAULTS, PRESET_COLORS, get, set, reset, sanitize, siteKey, isSiteDisabled, setSiteDisabled, originPattern,
    ALL_SITES: '*://*/*'
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
