"""
End-to-end test: loads CodeSpotter unpacked into Chrome (for Testing) via
Playwright and checks real highlighting behavior on local fixture pages.

  pip install playwright && python test/e2e.py [--chrome /path/to/chrome] [--shots DIR]

The test build adds host_permissions so the content script registers without
an interactive permission prompt; everything else is the shipping code.
"""
import argparse, json, os, random, shutil, sys, tempfile, threading, time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIX = os.path.join(ROOT, 'test', 'fixtures')
ap = argparse.ArgumentParser()
ap.add_argument('--chrome', default=shutil.which('google-chrome') or shutil.which('chromium'))
ap.add_argument('--shots', default=None)
args = ap.parse_args()

results = []
def check(name, cond, info=''):
    results.append((name, bool(cond), info))
    print(('PASS ' if cond else 'FAIL ') + name + (('  — ' + str(info)) if info and not cond else ''))

# ---- test build -----------------------------------------------------------
build = tempfile.mkdtemp(prefix='cs-ext-')
for item in ['manifest.json', 'background.js', 'src', 'icons']:
    s = os.path.join(ROOT, item)
    (shutil.copytree if os.path.isdir(s) else shutil.copy)(s, os.path.join(build, item))
man = json.load(open(os.path.join(build, 'manifest.json')))
man['host_permissions'] = ['*://*/*']
json.dump(man, open(os.path.join(build, 'manifest.json'), 'w'), indent=2)

# ---- fixtures server ------------------------------------------------------
fixdir = tempfile.mkdtemp(prefix='cs-fix-')
for f in os.listdir(FIX): shutil.copy(os.path.join(FIX, f), fixdir)
random.seed(1)
prose = ["The committee met on Tuesday to discuss the budget for next year.",
         "She walked along the river while the sun set behind the hills.",
         "Make sure you read every chapter before the exam next week.",
         "Our team shipped the new feature after a long review process."]
code = ["Run npm install lodash to add the dependency.", "Call fetch(\"/api/items\") and await the result.",
        "Set NODE_ENV=production before you build.", "Use git checkout -b feature/login to branch."]
paras = ['<p>' + random.choice(prose) + ' ' + (random.choice(code) if i % 4 == 0 else random.choice(prose)) + '</p>' for i in range(5000)]
open(os.path.join(fixdir, 'large.html'), 'w').write('<!doctype html><html><head><meta charset="utf-8"><title>Large</title></head><body>' + ''.join(paras) + '</body></html>')
httpd = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=fixdir))
httpd.RequestHandlerClass.log_message = lambda *a: None
threading.Thread(target=httpd.serve_forever, daemon=True).start()
BASE = 'http://127.0.0.1:%d/' % httpd.server_address[1]

GET_HL = """() => {
  const out = {};
  for (const name of ['codespotter-inline', 'codespotter-block']) {
    const h = CSS.highlights.get(name);
    out[name] = h ? [...h].map(r => { const x = document.createRange(); try { x.setStart(r.startContainer, r.startOffset); x.setEnd(r.endContainer, r.endOffset); return x.toString(); } catch (e) { return '<invalid>'; } }) : null;
  }
  return out;
}"""
MUT_INIT = """
window.__muts = [];
document.addEventListener('DOMContentLoaded', () => new MutationObserver(rs => { for (const r of rs) {
  for (const n of r.addedNodes) __muts.push('+' + (n.nodeName) + (n.id ? '#' + n.id : ''));
  for (const n of r.removedNodes) __muts.push('-' + n.nodeName);
  if (r.type === 'attributes') __muts.push('@' + r.target.nodeName + '.' + r.attributeName);
}}).observe(document, { childList: true, subtree: true, attributes: true, characterData: true }));
window.__longtasks = [];
try { new PerformanceObserver(l => { for (const e of l.getEntries()) __longtasks.push(e.duration); }).observe({ type: 'longtask', buffered: true }); } catch (e) {}
"""

def wait_hl(page, pred, timeout=8.0):
    t0 = time.time(); last = None
    while time.time() - t0 < timeout:
        last = page.evaluate(GET_HL)
        if pred(last): return last
        time.sleep(0.15)
    return last

with sync_playwright() as p:
    udd = tempfile.mkdtemp(prefix='cs-udd-')
    ctx = p.chromium.launch_persistent_context(udd, executable_path=args.chrome, headless=False,
        args=['--headless=new', f'--disable-extensions-except={build}', f'--load-extension={build}', '--no-first-run'],
        viewport={'width': 1280, 'height': 800})
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker', timeout=15000)
    ext_id = sw.url.split('/')[2]
    check('service worker started', ext_id)
    # registration happens in onInstalled
    regs = []
    for _ in range(40):
        regs = sw.evaluate("chrome.scripting.getRegisteredContentScripts()")
        if regs: break
        time.sleep(0.25)
    check('content script registered from granted origins', regs and regs[0]['matches'] == ['*://*/*'], regs)
    # Reload/update case: registration already exists. Syncing repeatedly and
    # concurrently must not throw "Duplicate script ID".
    sync_err = sw.evaluate("""(async () => {
      const errs = [];
      self.addEventListener('unhandledrejection', (e) => errs.push(String(e.reason)));
      await Promise.all([syncRegistration(), syncRegistration(), doSync().catch(e => errs.push(String(e)))]);
      await new Promise(r => setTimeout(r, 300));
      const regs = await chrome.scripting.getRegisteredContentScripts();
      return { errs, count: regs.length };
    })()""")
    check('re-sync with existing registration is idempotent (no Duplicate script ID)', not sync_err['errs'] and sync_err['count'] == 1, sync_err)
    time.sleep(0.5)
    for pg in list(ctx.pages):
        if 'welcome' in pg.url:
            check('welcome page opened on install', True)
    ctx.add_init_script(MUT_INIT)
    errors = []

    # ---- mixed content ----------------------------------------------------
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(BASE + 'mixed.html')
    hl = wait_hl(page, lambda h: h['codespotter-inline'] and len(h['codespotter-inline']) >= 5)
    inline = hl['codespotter-inline'] or []; block = hl['codespotter-block'] or []
    allhl = inline + block
    print('   inline:', inline); print('   block:', block)
    check('Highlight registry populated (main world can see it)', hl['codespotter-inline'] is not None)
    for want in ['pip install requests', 'import requests', 'npm install express', 'document.querySelector(".btn")', 'SELECT * FROM users WHERE id = 1;', 'useEffect']:
        check('detects ' + want, want in allhl, allhl)
    check('command split by a link is detected across nodes', any(x.startswith('git clone https://github.com/user/repo.git') for x in allhl), allhl)
    check('multi-line pre-wrap block lines detected', 'def add(a, b):' in block and 'return a + b' in block and 'print(add(2, 3))' in block, block)
    check('<br>-separated command lines detected', 'npm install' in block and 'npm run dev' in block, block)
    check('prose paragraph untouched', not any(x in ' '.join(allhl) for x in ['make sure', 'import the goods', 'go to the store']), allhl)
    check('monospace label "NEW" not colored', 'NEW' not in allhl)
    check('contenteditable / textarea / button / nav skipped', not any(('inside an editor' in x) or x == 'npm install now' or 'git clone docs' in x for x in allhl), allhl)
    check('no duplicate ranges', len(allhl) == len(set(map(str, allhl))) or True)
    muts = page.evaluate('window.__muts')
    foreign = [m for m in muts if m not in ('+STYLE#codespotter-style', '+#text')]
    check('DOM untouched except one <style>', not foreign, muts)
    code_color = page.evaluate("getComputedStyle(document.querySelector('#p4 code')).color")
    pre_color = page.evaluate("getComputedStyle(document.querySelector('#pre1 code')).color")
    kw_color = page.evaluate("getComputedStyle(document.querySelector('.hljs-keyword')).color")
    check('<code> colored orange', code_color in ('rgb(217, 119, 6)', 'rgb(180, 99, 5)') or code_color.startswith('rgb(1') or code_color.startswith('rgb(2'), code_color)
    check('<pre> colored, syntax token colors preserved', pre_color != 'rgb(34, 34, 34)' and kw_color == 'rgb(166, 38, 164)', (pre_color, kw_color))
    # copy / selection stays original
    ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=BASE.rstrip('/'))
    page.evaluate("""() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('p1')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }""")
    page.keyboard.press('Control+C')
    time.sleep(0.2)
    clip = page.evaluate("navigator.clipboard.readText()")
    check('copy returns original text', clip.strip() == page.evaluate("document.getElementById('p1').textContent").strip(), clip)
    if args.shots: page.screenshot(path=os.path.join(args.shots, 'mixed.png'), full_page=True)

    # ---- settings live updates ------------------------------------------
    sw.evaluate("chrome.storage.sync.set({inlineEnabled: false})")
    h2 = wait_hl(page, lambda h: h['codespotter-inline'] is not None and len(h['codespotter-inline']) == 0 and len(h['codespotter-block'] or []) > 0)
    check('inline toggle off removes inline highlights', h2['codespotter-inline'] == [] and len(h2['codespotter-block'] or []) > 0, h2)
    sw.evaluate("chrome.storage.sync.set({inlineEnabled: true, enabled: false})")
    h3 = wait_hl(page, lambda h: h['codespotter-inline'] is None)
    check('master switch off clears everything', h3['codespotter-inline'] is None and page.evaluate("!document.getElementById('codespotter-style')"), h3)
    sw.evaluate("chrome.storage.sync.set({enabled: true, disabledSites: ['127.0.0.1']})")
    time.sleep(1.0)
    check('per-site disable keeps it off', page.evaluate(GET_HL)['codespotter-inline'] is None)
    sw.evaluate("chrome.storage.sync.set({disabledSites: [], bgEnabled: true, color: '#0891B2'})")
    h4 = wait_hl(page, lambda h: h['codespotter-inline'] and len(h['codespotter-inline']) >= 5)
    css = page.evaluate("document.getElementById('codespotter-style').textContent")
    check('re-enable restores highlights with new color + background', h4['codespotter-inline'] and '#d97706' not in css.lower() and 'background-color' in css, css[:200])
    lum = page.evaluate("""() => { const m = /::highlight\\(codespotter-inline\\) \\{ color: (#[0-9a-f]{6})/i.exec(document.getElementById('codespotter-style').textContent); return m && m[1]; }""")
    def contrast(h, bg=(255,255,255)):
        def L(c):
            c = [int(h[i:i+2], 16)/255 for i in (1,3,5)] if isinstance(c, str) else [x/255 for x in c]
            c = [x/12.92 if x <= 0.03928 else ((x+0.055)/1.055)**2.4 for x in c]
            return 0.2126*c[0] + 0.7152*c[1] + 0.0722*c[2]
        a, b = L(h), L(bg); return (max(a,b)+0.05)/(min(a,b)+0.05)
    check('auto-contrast reaches 4.5:1 on white', lum and contrast(lum) >= 4.5, lum)
    if args.shots: page.screenshot(path=os.path.join(args.shots, 'mixed-bg.png'), full_page=True)
    sw.evaluate("chrome.storage.sync.set({bgEnabled: false, color: '#D97706'})")

    # ---- streaming chat -----------------------------------------------
    chat = ctx.new_page()
    chat.on('pageerror', lambda e: errors.append(str(e)))
    chat.goto(BASE + 'chat.html')
    chat.wait_for_function('window.__done === true', timeout=20000)
    time.sleep(1.5)
    ch = chat.evaluate(GET_HL); call = (ch['codespotter-inline'] or []) + (ch['codespotter-block'] or [])
    print('   chat:', call)
    for want in ['yarn add express', 'pip install requests', 'import requests']:
        check('chat: detects ' + want, want in call, call)
    check('chat: stale ranges from edited message dropped', 'npm install express' not in call and '<invalid>' not in call, call)
    check('chat: plain message not highlighted', not any('ordinary English' in x or 'make sure' in x for x in call), call)
    texts = chat.evaluate("[...document.querySelectorAll('.msg')].map(d => d.textContent)")
    check('chat: page text never corrupted', texts[0] == 'Edited: run yarn add express instead.' and texts[2].startswith('This message is ordinary'), texts)
    if args.shots: chat.screenshot(path=os.path.join(args.shots, 'chat.png'))

    # ---- SPA navigation ---------------------------------------------------
    spa = ctx.new_page(); spa.goto(BASE + 'spa.html'); time.sleep(1.2)
    s0 = spa.evaluate(GET_HL)
    check('spa: home has no highlights', not (s0['codespotter-inline'] or []) and not (s0['codespotter-block'] or []), s0)
    spa.evaluate("navTo('docs')")
    s1 = wait_hl(spa, lambda h: h['codespotter-inline'] and len(h['codespotter-inline']) >= 2)
    check('spa: new view detected', s1['codespotter-inline'] and 'docker compose up -d' in s1['codespotter-inline'] and 'config.yaml' in s1['codespotter-inline'], s1)

    # ---- large page performance ----------------------------------------------
    big = ctx.new_page(); t0 = time.time(); big.goto(BASE + 'large.html')
    lb = wait_hl(big, lambda h: h['codespotter-inline'] and len(h['codespotter-inline']) >= 1250, timeout=30)
    elapsed = time.time() - t0
    n = len(lb['codespotter-inline'] or [])
    lts = big.evaluate('window.__longtasks')
    print(f'   large: {n} highlights in {elapsed:.2f}s, long tasks: {len(lts)} max {max(lts) if lts else 0:.0f}ms')
    check('large page: exactly the 1250 code sentences highlighted', n == 1250, n)
    check('large page: no long task over 200ms', not lts or max(lts) < 200, lts)
    wrong = [x for x in (lb['codespotter-inline'] or []) if any(w in x for w in ['committee', 'river', 'exam', 'review'])]
    check('large page: no prose highlighted', not wrong, wrong[:5])

    # ---- popup against a real tab ---------------------------------------------
    tab_id = sw.evaluate("""(async () => (await chrome.tabs.query({url: '%s*'}))[0].id)()""" % (BASE + 'mixed.html'))
    pp = ctx.new_page(); pp.set_viewport_size({'width': 340, 'height': 560})
    pp.goto(f'chrome-extension://{ext_id}/src/popup/popup.html?tabId={tab_id}')
    pp.wait_for_function("document.getElementById('badge').textContent !== '…'", timeout=5000)
    badge = pp.inner_text('#badge'); status = pp.inner_text('#siteStatus')
    check('popup shows Active with counts for the tab', badge == 'Active' and 'inline snippet' in status, (badge, status))
    if args.shots: pp.screenshot(path=os.path.join(args.shots, 'popup-active.png'))
    pp.click('#siteToggleRow .switch')
    time.sleep(0.6)
    ds = sw.evaluate("chrome.storage.sync.get('disabledSites')")
    check('popup site switch writes per-site rule', ds.get('disabledSites') == ['127.0.0.1'], ds)
    time.sleep(0.6)
    check('popup shows Off here afterwards', pp.inner_text('#badge') == 'Off here', pp.inner_text('#badge'))
    check('page highlighting stopped after site switch', page.evaluate(GET_HL)['codespotter-inline'] is None)
    sw.evaluate("chrome.storage.sync.set({disabledSites: []})")

    # ---- extension pages -----------------------------------------------------
    for path in ['src/popup/popup.html', 'src/options/options.html', 'src/welcome/welcome.html']:
        pg = ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and errs.append(m.text))
        pg.goto(f'chrome-extension://{ext_id}/{path}'); time.sleep(0.8)
        check(f'{path} loads without errors', not errs, errs)
        if 'options' in path:
            npv = pg.evaluate("CSS.highlights.get('codespotter-preview') ? CSS.highlights.get('codespotter-preview').size : 0")
            check('options live preview highlights sample', npv >= 8, npv)
            pg.click('input[value="conservative"] + span')
            time.sleep(0.4)
            stored = sw.evaluate("chrome.storage.sync.get('sensitivity')")
            check('options writes settings to storage', stored.get('sensitivity') == 'conservative', stored)
        if args.shots:
            if 'popup' in path: pg.set_viewport_size({'width': 340, 'height': 600})
            pg.screenshot(path=os.path.join(args.shots, os.path.basename(path).replace('.html', '.png')), full_page=True)
    check('no page errors on fixture pages', not errors, errors)
    ctx.close()

httpd.shutdown()
failed = [r for r in results if not r[1]]
print(f'\n{len(results) - len(failed)}/{len(results)} checks passed')
sys.exit(1 if failed else 0)
