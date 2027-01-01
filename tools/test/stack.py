"""Stacks surface pictures over the composed wallpaper at their real window positions."""
import sys, glob, os, json
from PIL import Image
d, comp, out = sys.argv[1:4]
boxes = json.loads(sys.argv[4]) if len(sys.argv) > 4 else {}
bg = Image.open(comp).convert('RGBA').resize((1920, 1080))
for n, pos in {'fx': (0, 0), 'desktop': (0, 0), 'dock': (0, 668), 'notch': (580, 0), 'companion': (697, 670), **boxes}.items():
    f = f'{d}/{n}.png'
    if os.path.exists(f): bg.alpha_composite(Image.open(f).convert('RGBA'), tuple(pos))
bg.convert('RGB').save(out, quality=92)
