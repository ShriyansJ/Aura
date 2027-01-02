# Puts the pictures live14 took back over their wallpapers, the way they look on a desktop. Usage: glass-look.py <dir>
import sys
from PIL import Image
d=sys.argv[1]; p='src-tauri/resources/wallpapers/'
for n,f in (('pale','tools/test/pale.jpg'),('crimson',p+'crimson-forest.jpg'),('space',p+'deep-space.jpg'),('peach',p+'peach-mist.jpg')):
    w=Image.open(f).convert('RGBA').resize((1920,1080))
    for k in ('desk','dock','set'):
        i=Image.open(f'{d}/glass-{n}-{k}.png').convert('RGBA'); print(n,k,i.size)
        at=(0,0) if k=='desk' else ((1920-i.width)//2,(1080-i.height) if k=='dock' else (1080-i.height)//2)
        if k=='set':
            s=Image.open(f).convert('RGBA').resize((1920,1080)); s.alpha_composite(i,at); s.convert('RGB').save(f'{d}/look-{n}-settings.png')
        else: w.alpha_composite(i,at)
    w.convert('RGB').save(f'{d}/look-{n}-desk.png')
