from PIL import Image, ImageDraw, ImageFilter
from pathlib import Path
import math

out = Path(__file__).resolve().parent.parent / 'assets'
out.mkdir(parents=True, exist_ok=True)
size = 512
img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
# Скруглённый тёмный корпус
d.rounded_rectangle([20, 20, size - 20, size - 20], radius=112, fill=(17, 20, 26, 255), outline=(48, 54, 66, 255), width=4)
# Тёплое свечение
glow = Image.new('RGBA', (size, size), (0, 0, 0, 0))
gd = ImageDraw.Draw(glow)
gd.ellipse([150, 170, 380, 400], fill=(255, 138, 61, 90))
glow = glow.filter(ImageFilter.GaussianBlur(46))
img.alpha_composite(glow)
d = ImageDraw.Draw(img)
# Луч
d.line([(150, 360), (365, 140)], fill=(255, 157, 46, 255), width=34)
d.line([(150, 360), (365, 140)], fill=(255, 215, 140, 255), width=12)
# Наконечник и линза
d.ellipse([338, 112, 400, 174], outline=(255, 178, 82, 255), width=10)
d.ellipse([356, 130, 382, 156], fill=(255, 222, 170, 255))
# Мишень
d.arc([104, 314, 188, 398], 120, 290, fill=(90, 209, 255, 255), width=12)
d.ellipse([136, 346, 156, 366], fill=(90, 209, 255, 255))
# Точки-искры
for x, y, r in [(300, 330, 5), (240, 250, 4), (380, 260, 3), (200, 205, 3)]:
    d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 200, 130, 220))

img.save(out / 'icon.png')
sizes = [16, 24, 32, 48, 64, 128, 256]
img.save(out / 'icon.ico', sizes=[(s, s) for s in sizes])
print('icon written', (out / 'icon.ico').stat().st_size)
