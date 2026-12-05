from PIL import Image, ImageDraw, ImageFont
from pathlib import Path

out = Path(__file__).resolve().parent / 'sample.png'
w, h = 360, 220
img = Image.new('L', (w, h), 255)
d = ImageDraw.Draw(img)
# Градиент
for x in range(w):
    d.line([(x, 0), (x, h)], fill=int(255 - (x / w) * 120))
# Круги и текст как тест гравировки
d.ellipse([30, 30, 160, 160], outline=0, width=5)
d.ellipse([70, 70, 120, 120], fill=40)
d.line([(190, 40), (330, 180)], fill=0, width=4)
d.line([(330, 40), (190, 180)], fill=0, width=4)
try:
    font = ImageFont.truetype(r'C:\Windows\Fonts\arialbd.ttf', 44)
    d.text((185, 75), 'LUCH', font=font, fill=0)
except Exception:
    d.text((185, 75), 'LUCH', fill=0)
img.save(out)
print(out, out.stat().st_size)
