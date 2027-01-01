import sys, glob, os
from PIL import Image
src, out, cols = sys.argv[1], sys.argv[2], int(sys.argv[3]); names = sys.argv[4:] or [os.path.basename(p)[:-4] for p in sorted(glob.glob(src + '/*.jpg'))]
W, H = 640, 360
s = Image.new('RGB', (W * cols, H * -(-len(names) // cols)))
for i, n in enumerate(names): s.paste(Image.open(f'{src}/{n}.jpg').resize((W, H)), (i % cols * W, i // cols * H))
s.save(out, quality=90); print(names)
