/*
 * CodeSpotter — live preview used by the options and welcome pages.
 * Runs the real detector on sample text inside the extension page and
 * colors the results with the same Highlight API the content script uses.
 */
(function (root) {
  'use strict';
  const NAME = 'codespotter-preview';
  let highlight = null;
  let styleEl = null;

  function ensure() {
    if (!(root.CSS && CSS.highlights && typeof Highlight === 'function')) return false;
    if (!highlight) {
      highlight = new Highlight();
      CSS.highlights.set(NAME, highlight);
    }
    if (!styleEl) {
      styleEl = document.createElement('style');
      document.head.appendChild(styleEl);
    }
    return true;
  }

  function applyStyle(settings) {
    if (!ensure()) return;
    const hex = settings.bgColor.slice(1);
    const n = parseInt(hex, 16);
    const bg = settings.bgEnabled ? `background-color: rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${settings.bgOpacity / 100});` : '';
    const ul = settings.underline ? 'text-decoration: underline dotted 1px; text-underline-offset: .18em;' : '';
    styleEl.textContent = `::highlight(${NAME}) { color: ${settings.color}; ${bg} ${ul} }`;
  }

  /** Re-detects every text node directly inside `container`'s <p> elements. */
  function render(container, settings) {
    if (!ensure() || !root.CodeSpotterDetector) return;
    applyStyle(settings);
    highlight.clear();
    const paras = container.querySelectorAll('p');
    for (const p of paras) {
      const node = p.firstChild;
      if (!node || node.nodeType !== 3) continue;
      const spans = CodeSpotterDetector.detect(node.nodeValue, {
        sensitivity: settings.sensitivity,
        inline: settings.inlineEnabled,
        block: settings.blockEnabled
      });
      for (const s of spans) {
        if (settings.detectPatterns === false) break;
        highlight.add(new StaticRange({ startContainer: node, startOffset: s.start, endContainer: node, endOffset: s.end }));
      }
    }
  }

  /** Fills `container` with paragraphs from a plain string (one <p> per blank-line block). */
  function setText(container, text) {
    container.textContent = '';
    for (const block of String(text).split(/\n\s*\n/)) {
      const p = document.createElement('p');
      p.textContent = block;
      container.appendChild(p);
    }
  }

  root.CodeSpotterPreview = { render, setText };
})(globalThis);
