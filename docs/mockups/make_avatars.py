"""临时制作头像圆章素材（尚未接入游戏正式代码）。
把四张上传图的米色纸底去掉，截取头部，缩放并放进与深色 UI 融合的小圆章里。
"""
from PIL import Image, ImageDraw, ImageFilter, ImageEnhance
import numpy as np
import os

SRC = os.path.join(os.path.dirname(__file__), 'source')
OUT = os.path.dirname(__file__)
AV = os.path.join(OUT, 'avatars')
os.makedirs(AV, exist_ok=True)

SPECS = [
    # key, source, accent ring, backdrop tint
    ('orange', 'orange-warrior.jpg', (231, 177, 92), (38, 53, 49)),
    ('black', 'black-assassin.jpg', (154, 135, 232), (56, 52, 84)),
    ('white', 'white-priest.jpg', (126, 197, 234), (32, 51, 60)),
    ('boss', 'boss-rat-king.jpg', (214, 173, 99), (43, 42, 41)),
]

SENTINEL = (255, 0, 255)


def cutout(src_path, key):
    im = Image.open(src_path).convert('RGB')
    w, h = im.size
    flood = im.copy()
    # 从四角向内泛洪去除与纸底连通的米色背景
    for xy in [(2, 2), (w - 3, 2), (2, h - 3), (w - 3, h - 3), (w // 2, 2), (2, h // 2)]:
        if flood.getpixel(xy) != SENTINEL:
            ImageDraw.floodfill(flood, xy, SENTINEL, thresh=28)
    arr = np.asarray(flood)
    bg = np.all(arr == np.array(SENTINEL), axis=2)
    alpha = np.where(bg, 0, 255).astype('uint8')
    rgba = np.dstack([np.asarray(im), alpha])
    cut = Image.fromarray(rgba, 'RGBA')
    # 轻微羽化边缘，避免硬切
    a = cut.getchannel('A').filter(ImageFilter.GaussianBlur(1.1))
    cut.putalpha(a)
    # 去掉右下角水印区域：裁掉底部 6%（水印在画布最右下）
    cut = cut.crop((0, 0, w, int(h * 0.93)))
    # 裁剪到头部边界
    bbox = cut.getbbox()
    cut = cut.crop(bbox)
    # 去掉可能的孤立噪点：保留最大连通块较复杂，这里直接按非零像素的 0.5%-99.5% 分位裁边
    cut.save(os.path.join(AV, f'{key}-cutout.png'))
    return cut


def radial_backdrop(size, center_rgb, edge_rgb, tint_accent=None):
    w = h = size
    yy, xx = np.mgrid[0:w, 0:w].astype('float32')
    cx = cy = (size - 1) / 2
    dist = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / (size / 2)
    t = np.clip(dist, 0, 1)[..., None]
    c = np.array(center_rgb, dtype='float32') * (1 - t) + np.array(edge_rgb, dtype='float32') * t
    if tint_accent is not None:
        glow = np.exp(-((dist / 0.55) ** 2))[..., None]
        c = c + (np.array(tint_accent, dtype='float32') - c) * glow * 0.16
    rgba = np.dstack([np.clip(c, 0, 255).astype('uint8'), np.full((w, h), 0, dtype='uint8')])
    return Image.fromarray(rgba, 'RGBA')


def make_tile(key, accent, tint, cutout):
    SIZE = 128
    canvas = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
    # 外发光
    glow = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((1, 1, SIZE - 2, SIZE - 2), fill=(*accent, 70))
    glow = glow.filter(ImageFilter.GaussianBlur(5))
    canvas.alpha_composite(glow)

    # 深色圆形底盘
    disc = radial_backdrop(SIZE, tuple(min(255, c + 14) for c in tint), tint, accent)
    mask = Image.new('L', (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).ellipse((4, 4, SIZE - 5, SIZE - 5), fill=255)
    disc.putalpha(mask)
    canvas.alpha_composite(disc)

    # 头像切图：按比例适配到圆内
    target = 104
    cw, ch = cutout.size
    scale = min(target / cw, target / ch)
    nw, nh = max(1, round(cw * scale)), max(1, round(ch * scale))
    head = cutout.resize((nw, nh), Image.LANCZOS)
    # 头部略靠上居中
    px = (SIZE - nw) // 2
    py = round((SIZE - nh) / 2) - 1
    canvas.alpha_composite(head, (px, py))

    # 画圆环（压在头像边缘之上）
    d = ImageDraw.Draw(canvas)
    d.ellipse((4, 4, SIZE - 5, SIZE - 5), outline=(*accent, 235), width=3)
    d.ellipse((8, 8, SIZE - 9, SIZE - 9), outline=(9, 20, 25, 120), width=2)
    canvas.save(os.path.join(AV, f'{key}.png'))
    return canvas


tiles = {}
for key, fname, accent, tint in SPECS:
    cut = cutout(os.path.join(SRC, fname), key)
    if key == 'black':
        # 黑猫本身是深色毛发，略微提亮并抬高圆章底色，保证小尺寸仍能辨认
        cut = ImageEnhance.Brightness(cut).enhance(1.18)
    tiles[key] = make_tile(key, accent, tint, cut)

# 预览表：大图 128 + 40px 实际大小，放在与游戏面板同色的底上
W, H = 4 * 176 + 40, 360
sheet = Image.new('RGBA', (W, H), (19, 34, 42, 255))
d = ImageDraw.Draw(sheet)
for i, (key, _, _, _) in enumerate(SPECS):
    x = 40 + i * 176
    tile = tiles[key]
    sheet.alpha_composite(tile, (x, 40))
    small = tile.resize((40, 40), Image.LANCZOS)
    sheet.alpha_composite(small, (x + 44, 200))
    d.text((x, 258), key, fill=(195, 211, 219, 255))
sheet.convert('RGB').save(os.path.join(AV, 'preview-sheet.png'))
print('saved avatars + preview sheet to', AV)
