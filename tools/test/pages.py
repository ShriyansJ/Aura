import sys,glob
from PIL import Image
f=sorted(glob.glob(sys.argv[1]+'/page-*.png'))
for k in range(0,len(f),6):
    c=Image.new('RGB',(1060*2,720*3))
    for i,x in enumerate(f[k:k+6]): c.paste(Image.open(x).convert('RGB').resize((1060,720)),(i%2*1060,i//2*720))
    c.save(f'{sys.argv[1]}/s{k}.jpg',quality=88)
