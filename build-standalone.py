# Inlines style.css, vendor/qrcode.js and app.js into web/standalone.html (for hosts that serve everything as text/html)
import re,os
w=os.path.join(os.path.dirname(__file__),'web'); r=lambda p:open(os.path.join(w,p)).read()
h=r('index.html')
h=h.replace('<link rel="stylesheet" href="style.css">','<style>'+r('style.css')+'</style>')
h=h.replace('<script src="vendor/qrcode.js"></script>','<script>'+r('vendor/qrcode.js').replace('</script','<\\/script')+'</script>')
h=h.replace('<script src="icons-data.js"></script>','<script>'+r('icons-data.js').replace('</script','<\\/script')+'</script>')
h=h.replace('<script src="app.js"></script>','<script>'+r('app.js').replace('</script','<\\/script')+'</script>')
open(os.path.join(w,'standalone.html'),'w').write(h); print(len(h))
