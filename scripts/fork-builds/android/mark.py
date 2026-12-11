"""Draw a red box on a screenshot. Usage: mark.py <in.png> <out.png> <left> <top> <right> <bottom>"""
import sys

from PIL import Image, ImageDraw

src, dst = sys.argv[1], sys.argv[2]
box = [int(v) for v in sys.argv[3:7]]
img = Image.open(src).convert("RGB")
w = max(4, img.width // 150)
ImageDraw.Draw(img).rectangle(box, outline=(230, 30, 30), width=w)
img.save(dst)
print("marked", dst, img.size, box)
