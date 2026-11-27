"""
Generates Chrome Web Store images into store/:
  screenshot-*.png (1280x800) — the real extension running on demo pages
  promo-small-440x280.png, promo-marquee-1400x560.png
Usage: python tools/store_assets.py [--chrome PATH]
"""
import argparse, json, os, shutil, tempfile, time
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'tools', 'store-src')
OUT = os.path.join(ROOT, 'store')
ap = argparse.ArgumentParser(); ap.add_argument('--chrome', default=shutil.which('google-chrome') or shutil.which('chromium'))
args = ap.parse_args()
os.makedirs(OUT, exist_ok=True)
build = tempfile.mkdtemp()
for item in ['manifest.json', 'background.js', 'src', 'icons']:
    s = os.path.join(ROOT, item); (shutil.copytree if os.path.isdir(s) else shutil.copy)(s, os.path.join(build, item))
m = json.load(open(os.path.join(build, 'manifest.json'))); m['host_permissions'] = ['<all_urls>']
m['content_scripts'] = [{'matches': ['<all_urls>'], 'js': ['src/shared/settings.js', 'src/content/detector.js', 'src/content/content.js'], 'run_at': 'document_idle'}]
json.dump(m, open(os.path.join(build, 'manifest.json'), 'w'))

def settle(page):
    page.wait_for_function("CSS.highlights.get('codespotter-inline') && CSS.highlights.get('codespotter-inline').size > 3", timeout=10000)
    time.sleep(0.6)

with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(), executable_path=args.chrome, headless=False,
        args=['--headless=new', f'--disable-extensions-except={build}', f'--load-extension={build}', '--allow-file-access-from-files', '--host-resolver-rules=MAP docs.example.dev 127.0.0.1'],
        viewport={'width': 1280, 'height': 800}, device_scale_factor=1)
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    ext = sw.url.split('/')[2]
    # file:// needs the "allow access to file URLs" toggle; serve over http instead
    import threading
    from functools import partial
    from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
    httpd = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=ROOT))
    httpd.RequestHandlerClass.log_message = lambda *a: None
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    base = 'http://docs.example.dev:%d/tools/store-src/' % httpd.server_address[1]

    pg = ctx.new_page()
    for name in ['chat', 'forum']:
        pg.goto(base + name + '.html'); settle(pg)
        pg.screenshot(path=os.path.join(OUT, f'screenshot-{name}.png'))
    # popup + options composite: popup opened against the chat tab, shown over the page
    pg.goto(base + 'chat.html'); settle(pg)
    tab_id = sw.evaluate("(async () => (await chrome.tabs.query({url: '%schat.html'}))[0].id)()" % base)
    pop = ctx.new_page(); pop.set_viewport_size({'width': 340, 'height': 520})
    pop.goto(f'chrome-extension://{ext}/src/popup/popup.html?tabId={tab_id}'); time.sleep(1.2)
    pop.screenshot(path='/tmp/popup.png')
    pg.bring_to_front()
    pg.evaluate("""(src) => { const d = document.createElement('div'); d.setAttribute('data-codespotter-ignore', '');
      d.style.cssText = 'position:fixed;top:12px;right:24px;width:340px;border-radius:12px;overflow:hidden;box-shadow:0 18px 50px rgba(0,0,0,.28),0 0 0 1px rgba(0,0,0,.08);background:#fff';
      const i = new Image(); i.src = src; i.style.cssText='display:block;width:340px'; d.appendChild(i); document.body.appendChild(d); }""",
      'data:image/png;base64,' + __import__('base64').b64encode(open('/tmp/popup.png', 'rb').read()).decode())
    time.sleep(0.5)
    pg.screenshot(path=os.path.join(OUT, 'screenshot-popup.png'))
    opt = ctx.new_page(); opt.set_viewport_size({'width': 1280, 'height': 800})
    opt.goto(f'chrome-extension://{ext}/src/options/options.html'); time.sleep(1.0)
    opt.screenshot(path=os.path.join(OUT, 'screenshot-settings.png'))
    for (w, h, s, fn) in [(440, 280, 0.62, 'promo-small-440x280.png'), (1400, 560, 1.55, 'promo-marquee-1400x560.png')]:
        pr = ctx.new_page(); pr.set_viewport_size({'width': w, 'height': h})
        pr.goto(base + 'promo.html'); pr.evaluate(f"document.body.style.cssText='--w:{w}px;--h:{h}px;--s:{s}'"); time.sleep(0.4)
        pr.screenshot(path=os.path.join(OUT, fn))
    httpd.shutdown(); ctx.close()
print('store assets written to', OUT)
