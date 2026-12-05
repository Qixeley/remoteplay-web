#!/usr/bin/env python3
"""Builds release/: a single minified, self-contained index.html (+ favicon, robots, 404).
Also refreshes web/standalone.html (unminified, used for githack previews). Needs node/npx (esbuild)."""
import os, re, subprocess, shutil, sys
root = os.path.dirname(os.path.abspath(__file__)); web = os.path.join(root, 'web'); rel = os.path.join(root, 'release')
subprocess.check_call([sys.executable, os.path.join(root, 'build-icons.py')])
subprocess.check_call([sys.executable, os.path.join(root, 'build-standalone.py')])
def esb(src, kind):
    r = subprocess.run(['npx', '--yes', 'esbuild', '--minify', '--loader=' + kind, '--legal-comments=none'], input=open(os.path.join(web, src)).read(), capture_output=True, text=True)
    if r.returncode: sys.exit(r.stderr)
    return r.stdout
rd = lambda p: open(os.path.join(web, p)).read()
h = rd('index.html')
h = h.replace('<link rel="stylesheet" href="style.css">', '<style>' + esb('style.css', 'css') + '</style>')
h = h.replace('<script src="vendor/qrcode.js"></script>', '<script>' + esb('vendor/qrcode.js', 'js').replace('</script', '<\\/script') + '</script>')
h = h.replace('<script src="icons-data.js"></script>', '<script>' + esb('icons-data.js', 'js').replace('</script', '<\\/script') + '</script>')
h = h.replace('<script src="app.js"></script>', '<script>' + esb('app.js', 'js').replace('</script', '<\\/script') + '</script>')
h = re.sub(r'<link rel="icon" href="data:[^>]*>', '<link rel="icon" href="favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="favicon.svg">', h)
os.makedirs(rel, exist_ok=True)
open(os.path.join(rel, 'index.html'), 'w').write(h)
shutil.copy(os.path.join(web, 'favicon.svg'), os.path.join(rel, 'favicon.svg'))
print('release/index.html', len(h), 'bytes')
