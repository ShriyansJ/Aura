"""Contact sheet of the theme tour. Usage: python sheet.py <dir> <out> <start> <count> [width]"""
import sys, json
from PIL import Image
d, out, a, n = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
W = int(sys.argv[5]) if len(sys.argv) > 5 else 960
f = json.load(open(d + '/files.json'))
ids = [k for k in f if not k.endswith(':at')][a:a + n]
H = W * 9 // 16
cols = 2 if n > 1 else 1
s = Image.new('RGB', (W * cols, H * ((len(ids) + cols - 1) // cols)))
for i, t in enumerate(ids):
    bg = Image.open(f[t]).convert('RGBA')
    for k in ('fx', 'desktop', 'dock', 'notch', 'companion'):
        im = Image.open(f'{d}/{t}-{k}.png').convert('RGBA')
        at = f[t + ':at']
        bg.alpha_composite(im, {'dock': (0, 668), 'notch': (580, 0), 'companion': (int(at['x']), int(at['y']))}.get(k, (0, 0)))
    s.paste(bg.convert('RGB').resize((W, H), Image.LANCZOS), (i % cols * W, i // cols * H))
s.save(out, quality=90); print(ids)
