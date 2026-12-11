"""Side by side: left/right screenshots, same red box on both, captions on top.
Usage: mark-pair.py <left.png> <right.png> <out.png> <left> <top> <right> <bottom> <left caption> <right caption>"""
import sys

from PIL import Image, ImageDraw, ImageFont

a_path, b_path, out = sys.argv[1:4]
box = [int(v) for v in sys.argv[4:8]]
captions = sys.argv[8:10]
imgs = [Image.open(p).convert("RGB") for p in (a_path, b_path)]
w, h = imgs[0].size
gap, head = 40, 110
canvas = Image.new("RGB", (w * 2 + gap, h + head), (255, 255, 255))
draw = ImageDraw.Draw(canvas)
try:
    font = ImageFont.truetype("arialbd.ttf", 54)
except OSError:
    font = ImageFont.load_default()
for i, img in enumerate(imgs):
    x = i * (w + gap)
    ImageDraw.Draw(img).rectangle(box, outline=(230, 30, 30), width=10)
    canvas.paste(img, (x, head))
    draw.text((x + 30, 25), captions[i], fill=(20, 20, 20), font=font)
canvas.save(out)
print("saved", out, canvas.size)
