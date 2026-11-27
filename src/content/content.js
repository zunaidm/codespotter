/*
 * CodeSpotter — content script
 * ------------------------------------------------------------
 * Applies highlighting without rewriting the page:
 *
 *  - Markup code (<code>, <pre>, <kbd>, <samp>, syntax-highlighter classes)
 *    is colored by ONE injected stylesheet.
 *  - Code found in plain text (and text set in a monospace font) is colored
 *    with the CSS Custom Highlight API: we register StaticRange objects with
 *    CSS.highlights and style them via ::highlight(). No wrapper elements,
 *    no text-node splitting, no innerHTML. The page's DOM, event listeners,
 *    framework bookkeeping (React/Vue), selection and copy/paste are left
 *    exactly as they were.
 *
 * New content is picked up by a MutationObserver that marks only the
 * affected blocks dirty. Work is batched, debounced and time-sliced.
 */
(() => {
  'use strict';
  if (window.__codeSpotterLoaded) return;
  window.__codeSpotterLoaded = true;

  const Detector = globalThis.CodeSpotterDetector;
  const Settings = globalThis.CodeSpotterSettings;
  if (!Detector || !Settings || !document.documentElement) return;

  const HL_SUPPORTED = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight === 'function' && typeof StaticRange === 'function';
  const HL_INLINE = 'codespotter-inline';
  const HL_BLOCK = 'codespotter-block';
  const STYLE_ID = 'codespotter-style';
  const MAX_RANGES = 25000;          // memory guard for enormous pages
  const MAX_RUN_CHARS = 20000;       // longest block text we analyze
  const SLICE_MS = 10;               // work per idle slice
  const DEBOUNCE_MS = 160;           // quiet time before re-scanning changed blocks
  const MAX_WAIT_MS = 900;           // ... but never wait longer than this while content streams in

  // ------------------------------------------------------------------
  // Element classification
  // ------------------------------------------------------------------
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'svg', 'CANVAS', 'IFRAME', 'FRAME', 'FRAMESET',
    'OBJECT', 'EMBED', 'INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'OPTGROUP', 'BUTTON', 'VIDEO', 'AUDIO', 'MATH', 'math',
    'HEAD', 'TITLE', 'META', 'LINK', 'NAV', 'MENU', 'DIALOG', 'IMG', 'PICTURE', 'MAP', 'AREA']);
  const MARKUP_TAGS = new Set(['CODE', 'PRE', 'KBD', 'SAMP', 'TT', 'XMP', 'LISTING', 'PLAINTEXT']);
  const SKIP_ROLES = /^(navigation|menu|menubar|menuitem|menuitemcheckbox|menuitemradio|toolbar|tab|tablist|button|listbox|option|combobox|tooltip|slider|switch|spinbutton|searchbox|textbox|progressbar|scrollbar|banner)$/;
  const EDITOR_CLASS = /(^|\s)(CodeMirror|cm-editor|cm-content|monaco-editor|ace_editor|ace_content|ql-editor|ProseMirror|tox-edit-area|DraftEditor-root)(\s|$)/;
  const SYNTAX_CLASS = /(^|\s)(hljs|prism-code|sourceCode|codehilite|syntaxhighlighter|blob-code|blob-code-inner|react-code-text|shiki|language-[\w+#-]+)(\s|$)/;
  const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'DL', 'DT', 'DD', 'TD', 'TH', 'TR', 'TABLE', 'TBODY', 'THEAD', 'TFOOT',
    'CAPTION', 'SECTION', 'ARTICLE', 'ASIDE', 'HEADER', 'FOOTER', 'MAIN', 'BLOCKQUOTE', 'FIGURE', 'FIGCAPTION', 'H1', 'H2', 'H3',
    'H4', 'H5', 'H6', 'DETAILS', 'SUMMARY', 'FORM', 'FIELDSET', 'LEGEND', 'ADDRESS', 'CENTER', 'HR', 'BODY', 'HTML', 'LABEL']);
  const MONO_FONT = /(^|,)\s*["']?(monospace|ui-monospace|SFMono-Regular|SF Mono|Menlo|Monaco|Consolas|Courier|Courier New|Lucida Console|Fira Code|Fira Mono|JetBrains Mono|Source Code Pro|Roboto Mono|Ubuntu Mono|Cascadia Code|Cascadia Mono|IBM Plex Mono|Inconsolata|DejaVu Sans Mono|Liberation Mono|Hack|Anonymous Pro|Noto Sans Mono|Geist Mono|Berkeley Mono|Droid Sans Mono|PT Mono)["']?\s*(,|$)/i;

  const skipCache = new WeakMap();

  /** true when text inside `el` must never be analyzed or colored by ranges */
  function isSkipped(el) {
    let v = skipCache.get(el);
    if (v !== undefined) return v;
    v = false;
    if (SKIP_TAGS.has(el.tagName) || MARKUP_TAGS.has(el.tagName)) v = true;
    else if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') v = true;
    else if (el.hasAttribute('data-codespotter-ignore')) v = true;
    else {
      const role = el.getAttribute('role');
      if (role && SKIP_ROLES.test(role)) v = true;
      const cls = typeof el.className === 'string' ? el.className : (el.getAttribute('class') || '');
      if (cls && (EDITOR_CLASS.test(cls) || SYNTAX_CLASS.test(cls))) v = true;
      if (el.getAttribute('aria-hidden') === 'true' && el.getAttribute('aria-live') == null) v = true;
    }
    skipCache.set(el, v);
    return v;
  }

  function isBlockEl(el) {
    return BLOCK_TAGS.has(el.tagName) || (el.tagName.includes('-') && !el.tagName.startsWith('CS-'));
  }

  /** Nearest block ancestor, or null if any ancestor is skipped. */
  function blockOf(node) {
    let el = node.nodeType === 1 ? node : node.parentElement;
    let block = null;
    while (el) {
      if (isSkipped(el)) return null;
      if (!block && isBlockEl(el)) block = el;
      if (el === document.body || el === document.documentElement) break;
      el = el.parentElement;
    }
    return block || document.body;
  }

  const monoCache = new WeakMap();
  let bodyIsMono = false;
  function isMono(el) {
    let v = monoCache.get(el);
    if (v === undefined) {
      v = false;
      try { v = MONO_FONT.test(getComputedStyle(el).fontFamily); } catch (e) { /* detached */ }
      monoCache.set(el, v);
    }
    return v;
  }

  const displayCache = new WeakMap();
  function displayOf(el) {
    let v = displayCache.get(el);
    if (v === undefined) {
      try { v = getComputedStyle(el).display; } catch (e) { v = 'inline'; }
      displayCache.set(el, v);
    }
    return v;
  }

  // ------------------------------------------------------------------
  // State
  // ------------------------------------------------------------------
  let settings = null;
  let running = false;
  let hlInline = null;
  let hlBlock = null;
  let blockState = new WeakMap();      // block element -> { sig, ranges: [{r, kind}] }
  let tracked = new Set();             // blocks that currently own ranges (for pruning)
  let rangeCount = 0;
  let pageBoost = 0;
  let strongSeen = 0;
  let observer = null;
  let themeObserver = null;

  const queue = {
    roots: [],                         // elements whose subtree must be (re)collected
    dirty: new Set(),                  // blocks to re-analyze
    walker: null,                      // in-progress TreeWalker over a root
    walkerBlocks: new Set()
  };
  let idleHandle = 0;
  let debounceTimer = 0;
  let firstDirtyAt = 0;

  // ------------------------------------------------------------------
  // Styling
  // ------------------------------------------------------------------
  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function parseCssColor(str) {
    const m = /rgba?\(([^)]+)\)/.exec(str || '');
    if (!m) return null;
    const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
    return { rgb: p.slice(0, 3), a: p.length > 3 ? p[3] : 1 };
  }
  function luminance([r, g, b]) {
    const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  }
  function contrast(a, b) {
    const la = luminance(a), lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }
  function toHex(rgb) {
    return '#' + rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('');
  }

  function pageBackground() {
    for (const el of [document.body, document.documentElement]) {
      if (!el) continue;
      const c = parseCssColor(getComputedStyle(el).backgroundColor);
      if (c && c.a > 0.5) return c.rgb;
    }
    const scheme = getComputedStyle(document.documentElement).colorScheme || '';
    if (/dark/.test(scheme) && !/light/.test(scheme)) return [18, 18, 18];
    return [255, 255, 255];
  }

  /** Adjusts the configured color so it reaches ~4.5:1 contrast on the page background. */
  function effectiveColor() {
    const base = hexToRgb(settings.color);
    if (!settings.autoContrast) return settings.color;
    const bg = pageBackground();
    const target = window.matchMedia && matchMedia('(prefers-contrast: more)').matches ? 7 : 4.5;
    if (contrast(base, bg) >= target) return settings.color;
    const towards = luminance(bg) > 0.4 ? [0, 0, 0] : [255, 255, 255];
    let c = base;
    for (let t = 0.05; t <= 0.7; t += 0.05) {
      c = base.map((v, i) => v + (towards[i] - v) * t);
      if (contrast(c, bg) >= target) break;
    }
    return toHex(c);
  }

  function buildCss() {
    const color = effectiveColor();
    const [r, g, b] = hexToRgb(settings.bgColor);
    const bg = settings.bgEnabled ? `rgba(${r}, ${g}, ${b}, ${settings.bgOpacity / 100})` : null;
    const strongUnderline = settings.underline || (window.matchMedia && matchMedia('(prefers-contrast: more)').matches);
    const underline = strongUnderline ? 'text-decoration: underline dotted 1px; text-underline-offset: 0.18em;' : '';
    const excl = ':not([contenteditable] *):not([contenteditable]):not(.CodeMirror *):not(.cm-editor *):not(.monaco-editor *):not(.ace_editor *):not([data-codespotter-ignore] *)';
    const blockSel = ':is(pre, xmp, listing, .hljs, .prism-code, .sourceCode, .codehilite, .syntaxhighlighter, .blob-code-inner, .react-code-text, .shiki, [class^="language-"], [class*=" language-"])';
    const inlineSel = ':is(code, kbd, samp, tt)';
    const css = [];
    if (HL_SUPPORTED) {
      const hlRule = `color: ${color}; ${bg ? `background-color: ${bg};` : ''} ${underline}`;
      if (settings.inlineEnabled) css.push(`::highlight(${HL_INLINE}) { ${hlRule} }`);
      if (settings.blockEnabled) css.push(`::highlight(${HL_BLOCK}) { ${hlRule} }`);
    }
    if (settings.detectMarkup) {
      if (settings.inlineEnabled) {
        css.push(`${inlineSel}:not(pre *):not(${blockSel} *)${excl} { color: ${color} !important; ${bg ? `background-color: ${bg} !important; border-radius: 4px; box-decoration-break: clone; -webkit-box-decoration-break: clone;` : ''} ${underline} }`);
      }
      if (settings.blockEnabled) {
        css.push(`${blockSel}${excl}, ${blockSel}${excl} > code { color: ${color} !important; ${bg ? `background-color: ${bg} !important;` : ''} }`);
        if (settings.overrideSyntax) css.push(`${blockSel}${excl} * { color: ${color} !important; }`);
      }
    }
    // Forced-colors (Windows high contrast): let the system decide.
    return `@media not (forced-colors: active) {\n${css.join('\n')}\n}`;
  }

  function applyStyle() {
    let el = document.getElementById(STYLE_ID);
    if (!el) {
      el = document.createElement('style');
      el.id = STYLE_ID;
      el.setAttribute('data-codespotter-ignore', '');
      (document.head || document.documentElement).appendChild(el);
    }
    const css = buildCss();
    if (el.textContent !== css) el.textContent = css;
  }

  function removeStyle() {
    const el = document.getElementById(STYLE_ID);
    if (el) el.remove();
  }

  // ------------------------------------------------------------------
  // Text runs
  // ------------------------------------------------------------------
  /**
   * Builds the text run of one block element: its own text plus the text of
   * inline descendants. Nested blocks contribute a line break; skipped
   * elements (buttons, inputs, <code>...) contribute a hard boundary.
   */
  function buildRun(block) {
    const segs = [];
    let text = '';
    let truncated = false;
    let preserve = null;   // whether "\n" in text nodes is a visual line break
    let lastParent = null;
    const stack = [block.firstChild];
    let guard = 0;
    while (stack.length) {
      let node = stack.pop();
      while (node) {
        if (++guard > 20000) { truncated = true; break; }
        const next = node.nextSibling;
        if (node.nodeType === 3) {
          let v = node.nodeValue;
          if (v) {
            if (preserve === null && /\n/.test(v)) {
              try { preserve = /^(pre|pre-wrap|pre-line|break-spaces)$/.test(getComputedStyle(block).whiteSpace); } catch (e) { preserve = false; }
            }
            if (!preserve) v = v.replace(/[\n\r\t]/g, ' ');
            const parent = node.parentElement;
            // adjacent inline elements rendered as blocks (display:block spans)
            if (lastParent && parent !== lastParent && text && !/\s$/.test(text) && !/^\s/.test(v)) {
              const d = parent !== block ? displayOf(parent) : displayOf(lastParent);
              if (/^(block|flex|grid|list-item|table)/.test(d)) text += '\n';
            }
            const mono = settings.detectMonospace && !bodyIsMono && parent && parent !== block && isMono(parent) && !isMono(block);
            segs.push({ node, start: text.length, end: text.length + v.length, mono, parent });
            text += v;
            lastParent = parent;
            if (text.length > MAX_RUN_CHARS) { truncated = true; break; }
          }
        } else if (node.nodeType === 1) {
          const el = node;
          if (el.tagName === 'BR') text += '\n';
          else if (isSkipped(el)) text += Detector.BOUNDARY;
          else if (isBlockEl(el)) { if (text && !text.endsWith('\n')) text += '\n'; }
          else if (el.firstChild) {
            stack.push(next);
            node = el.firstChild;
            continue;
          }
        }
        node = next;
      }
      if (truncated) break;
    }
    return { text, segs };
  }

  function spanToRange(segs, a, b) {
    let sa = null, sb = null;
    for (const s of segs) {
      if (!sa && s.end > a) sa = s;
      if (s.start < b) sb = s;
      else if (sa) break;
    }
    if (!sa || !sb) return null;
    const startOffset = Math.max(0, a - sa.start);
    const endOffset = Math.min(sb.node.nodeValue.length, b - sb.start);
    if (sa === sb && endOffset <= startOffset) return null;
    try {
      return new StaticRange({ startContainer: sa.node, startOffset, endContainer: sb.node, endOffset });
    } catch (e) {
      return null;
    }
  }

  /**
   * Monospace fonts are also used for design (dates, labels, tags), so the
   * text must still look a bit like code: a detection at the most permissive
   * threshold, or a single token with code punctuation.
   */
  function monoLooksLikeCode(t) {
    if (!t || t.length > 600) return false;
    if (t.split(/\s+/).length > 30) return false;
    if (/^[A-Z0-9\s·•|/:,.&+-]+$/.test(t)) return false; // "NEW", "2024 · BLOG"
    if (/^[\d\s.,:%$€£-]+$/.test(t)) return false;       // numbers, prices, times
    if (!/\s/.test(t) && /[._\/$:()=<>\[\]{}#@-]|[a-z][A-Z]/.test(t) && /[a-z]/i.test(t)) return true;
    return Detector.detect(t, { sensitivity: 'aggressive' }).length > 0;
  }

  // ------------------------------------------------------------------
  // Block analysis
  // ------------------------------------------------------------------
  function clearBlock(block) {
    const st = blockState.get(block);
    if (!st) return;
    for (const { r, kind } of st.ranges) {
      (kind === 'block' ? hlBlock : hlInline).delete(r);
      rangeCount--;
    }
    st.ranges = [];
    tracked.delete(block);
  }

  function processBlock(block) {
    if (!block.isConnected) { clearBlock(block); blockState.delete(block); return; }
    const { text, segs } = buildRun(block);
    const prev = blockState.get(block);
    if (prev && prev.sig === text) return;
    if (prev) clearBlock(block);
    const st = { sig: text, ranges: [] };
    blockState.set(block, st);
    if (!segs.length || !/[A-Za-z]/.test(text)) return;

    const spans = [];
    if (settings.detectPatterns) {
      const found = Detector.detect(text, {
        sensitivity: settings.sensitivity,
        pageBoost,
        inline: settings.inlineEnabled,
        block: settings.blockEnabled
      });
      for (const f of found) {
        spans.push(f);
        if (f.score >= 0.85) strongSeen++;
      }
    }
    // Monospace-rendered inline text (code styled without <code> tags)
    if (settings.detectMonospace && !bodyIsMono) {
      for (const s of segs) {
        if (!s.mono || !s.node.nodeValue.trim()) continue;
        if (!monoLooksLikeCode(s.node.nodeValue.trim())) continue;
        const lead = /^\s*/.exec(s.node.nodeValue)[0].length;
        const trail = /\s*$/.exec(s.node.nodeValue)[0].length;
        const a = s.start + lead, b = s.end - trail;
        if (b > a && !spans.some((x) => x.start <= a && x.end >= b)) {
          spans.push({ start: a, end: b, kind: displayOf(s.parent).startsWith('block') ? 'block' : 'inline', score: 0.8 });
        }
      }
    }
    for (const sp of spans) {
      if (sp.kind === 'inline' && !settings.inlineEnabled) continue;
      if (sp.kind === 'block' && !settings.blockEnabled) continue;
      if (rangeCount >= MAX_RANGES) break;
      const r = spanToRange(segs, sp.start, sp.end);
      if (!r) continue;
      (sp.kind === 'block' ? hlBlock : hlInline).add(r);
      st.ranges.push({ r, kind: sp.kind });
      rangeCount++;
    }
    if (st.ranges.length) tracked.add(block);
  }

  function updatePageBoost() {
    let b = 0;
    if (strongSeen >= 3) b = 0.04;
    if (strongSeen >= 10) b = 0.07;
    try {
      if (document.querySelectorAll('pre, code').length >= 3) b = Math.max(b, 0.05);
    } catch (e) { /* ignore */ }
    pageBoost = b;
  }

  // ------------------------------------------------------------------
  // Scheduling
  // ------------------------------------------------------------------
  function textFilter(node) {
    const p = node.parentElement;
    if (!p || !node.nodeValue || !/\S/.test(node.nodeValue)) return NodeFilter.FILTER_REJECT;
    return NodeFilter.FILTER_ACCEPT;
  }

  function startWalker(root) {
    queue.walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === 1) return isSkipped(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
        return textFilter(node);
      }
    });
  }

  function scheduleIdle() {
    if (idleHandle || !running) return;
    const cb = (deadline) => { idleHandle = 0; work(deadline); };
    idleHandle = typeof requestIdleCallback === 'function' ? requestIdleCallback(cb, { timeout: 600 }) : setTimeout(() => cb(null), 30);
  }

  function work(deadline) {
    if (!running) return;
    const until = performance.now() + (deadline && deadline.timeRemaining ? Math.max(SLICE_MS, Math.min(40, deadline.timeRemaining())) : SLICE_MS);
    while (performance.now() < until) {
      if (!queue.walker && queue.roots.length) {
        const root = queue.roots.shift();
        if (root.isConnected && !(root.nodeType === 1 && blockOf(root) === null)) startWalker(root);
        continue;
      }
      if (queue.walker) {
        let finished = false;
        for (let n = 0; n < 400; n++) {
          const node = queue.walker.nextNode();
          if (!node) { finished = true; break; }
          const b = blockOf(node);
          if (b) queue.dirty.add(b);
        }
        if (finished) queue.walker = null;
        continue;
      }
      if (queue.dirty.size) {
        const it = queue.dirty.values();
        for (let k = 0; k < 25 && performance.now() < until; k++) {
          const nx = it.next();
          if (nx.done) break;
          queue.dirty.delete(nx.value);
          try { processBlock(nx.value); } catch (e) { /* one bad block must not stop the rest */ }
        }
        continue;
      }
      break;
    }
    if (queue.walker || queue.roots.length || queue.dirty.size) scheduleIdle();
    else updatePageBoost();
  }

  function enqueueRoot(el) {
    if (!el || queue.roots.includes(el)) return;
    queue.roots.push(el);
    scheduleIdle();
  }

  // ------------------------------------------------------------------
  // Mutation handling
  // ------------------------------------------------------------------
  const pendingMut = { roots: new Set(), blocks: new Set(), removed: false };

  function onMutations(records) {
    for (const rec of records) {
      const t = rec.target;
      if (t.nodeType === 1 && t.id === STYLE_ID) continue;
      if (rec.type === 'characterData') {
        const b = blockOf(t);
        if (b) pendingMut.blocks.add(b);
        continue;
      }
      if (rec.type === 'childList') {
        if (rec.removedNodes.length) pendingMut.removed = true;
        let touchedText = rec.removedNodes.length > 0;
        for (const n of rec.addedNodes) {
          if (n.nodeType === 1) {
            if (n.id === STYLE_ID) continue;
            pendingMut.roots.add(n);
            touchedText = true;
          } else if (n.nodeType === 3) touchedText = true;
        }
        if (touchedText && t.nodeType === 1) {
          const b = blockOf(t);
          if (b) pendingMut.blocks.add(b);
        }
      }
    }
    if (!pendingMut.roots.size && !pendingMut.blocks.size && !pendingMut.removed) return;
    const now = performance.now();
    if (!firstDirtyAt) firstDirtyAt = now;
    clearTimeout(debounceTimer);
    const wait = now - firstDirtyAt > MAX_WAIT_MS ? 0 : DEBOUNCE_MS;
    debounceTimer = setTimeout(flushMutations, wait);
  }

  function flushMutations() {
    firstDirtyAt = 0;
    if (!running) return;
    for (const r of pendingMut.roots) {
      if (!r.isConnected) continue;
      // a root inside another pending root is redundant
      let covered = false;
      for (let p = r.parentElement; p; p = p.parentElement) if (pendingMut.roots.has(p)) { covered = true; break; }
      if (!covered) enqueueRoot(r);
    }
    for (const b of pendingMut.blocks) queue.dirty.add(b);
    if (pendingMut.removed) prune();
    pendingMut.roots.clear();
    pendingMut.blocks.clear();
    pendingMut.removed = false;
    scheduleIdle();
  }

  let lastPrune = 0;
  let pruneTimer = 0;
  function prune() {
    const now = performance.now();
    if (now - lastPrune < 2000) {
      if (!pruneTimer) pruneTimer = setTimeout(() => { pruneTimer = 0; prune(); }, 2100);
      return;
    }
    lastPrune = now;
    for (const b of [...tracked]) {
      if (!b.isConnected) { clearBlock(b); blockState.delete(b); }
    }
  }

  // ------------------------------------------------------------------
  // Lifecycle
  // ------------------------------------------------------------------
  function siteDisabled() {
    return Settings.isSiteDisabled(settings, location.hostname);
  }

  function start() {
    if (running) return;
    running = true;
    try { bodyIsMono = !!document.body && isMono(document.body); } catch (e) { bodyIsMono = false; }
    applyStyle();
    if (HL_SUPPORTED) {
      hlInline = new Highlight();
      hlBlock = new Highlight();
      hlInline.priority = 1;
      hlBlock.priority = 1;
      CSS.highlights.set(HL_INLINE, hlInline);
      CSS.highlights.set(HL_BLOCK, hlBlock);
      if (settings.detectPatterns || settings.detectMonospace) {
        observer = new MutationObserver(onMutations);
        observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
        enqueueRoot(document.body || document.documentElement);
      }
    }
    // theme switches (class="dark" on <html>/<body>) change the contrast target
    themeObserver = new MutationObserver(() => applyStyle());
    for (const el of [document.documentElement, document.body]) {
      if (el) themeObserver.observe(el, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-color-mode', 'data-mode'] });
    }
  }

  function stop() {
    running = false;
    if (observer) { observer.disconnect(); observer = null; }
    if (themeObserver) { themeObserver.disconnect(); themeObserver = null; }
    clearTimeout(debounceTimer);
    if (idleHandle) { (typeof cancelIdleCallback === 'function' ? cancelIdleCallback : clearTimeout)(idleHandle); idleHandle = 0; }
    if (HL_SUPPORTED) {
      CSS.highlights.delete(HL_INLINE);
      CSS.highlights.delete(HL_BLOCK);
    }
    hlInline = hlBlock = null;
    blockState = new WeakMap();
    tracked = new Set();
    rangeCount = 0;
    strongSeen = 0;
    queue.roots = []; queue.dirty.clear(); queue.walker = null;
    removeStyle();
  }

  function refresh() {
    const shouldRun = settings.enabled && !siteDisabled();
    stop();
    if (shouldRun) start();
  }

  const DETECTION_KEYS = ['enabled', 'disabledSites', 'sensitivity', 'inlineEnabled', 'blockEnabled', 'detectPatterns', 'detectMonospace', 'detectMarkup'];

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'sync') return;
    settings = await Settings.get();
    if (DETECTION_KEYS.some((k) => k in changes)) refresh();
    else if (running) applyStyle();
  });

  if (window.matchMedia) {
    for (const q of ['(prefers-color-scheme: dark)', '(prefers-contrast: more)']) {
      try { matchMedia(q).addEventListener('change', () => running && applyStyle()); } catch (e) { /* old Chrome */ }
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('codespotter:')) return false;
    if (msg.type === 'codespotter:status') {
      let markup = 0;
      try { markup = settings && settings.detectMarkup ? document.querySelectorAll('code, pre, kbd, samp').length : 0; } catch (e) { /* ignore */ }
      sendResponse({
        loaded: true,
        running,
        supported: HL_SUPPORTED,
        host: location.hostname,
        siteDisabled: settings ? siteDisabled() : false,
        counts: {
          inline: hlInline ? hlInline.size : 0,
          block: hlBlock ? hlBlock.size : 0,
          markup
        }
      });
    } else if (msg.type === 'codespotter:rescan') {
      refresh();
      sendResponse({ ok: true });
    }
    return false;
  });

  // Diagnostics: a page can ask for counts (used by the automated tests).
  // Only numbers are returned; no page content leaves this script.
  window.addEventListener('codespotter:stats-request', () => {
    window.dispatchEvent(new CustomEvent('codespotter:stats', {
      detail: JSON.stringify({ running, inline: hlInline ? hlInline.size : 0, block: hlBlock ? hlBlock.size : 0, ranges: rangeCount })
    }));
  });

  Settings.get().then((s) => {
    settings = s;
    refresh();
  });
})();
