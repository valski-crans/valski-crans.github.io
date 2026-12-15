"""Relief lointain (100 x 100 km autour du domaine) depuis les tuiles « terrarium »
(AWS Terrain Tiles : SRTM, swissALTI3D, etc.), reprojeté en LV95.

Usage : python3 lointain.py DOSSIER_CACHE sortie.png
Sortie : 1024 x 1024, altitude en décimètres = R*256 + G (comme relief.png), décalage HMIN.
"""
import sys, os, math, io, urllib.request
import numpy as np
from PIL import Image
from pyproj import Transformer

CACHE, SORTIE = sys.argv[1], sys.argv[2]
Z = 11
E0, N0, COTE, N = 2554000, 1082000, 100000, 1024
HMIN = 300
os.makedirs(CACHE, exist_ok=True)

def tuile(x, y):
    f = f'{CACHE}/{Z}_{x}_{y}.png'
    if not os.path.exists(f):
        u = f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{x}/{y}.png'
        open(f, 'wb').write(urllib.request.urlopen(u, timeout=60).read())
    a = np.asarray(Image.open(f).convert('RGB')).astype(np.float64)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

t = Transformer.from_crs(2056, 4326, always_xy=True)
px = COTE / N
cols = E0 + (np.arange(N) + .5) * px
rows = N0 + COTE - (np.arange(N) + .5) * px
EE, NN = np.meshgrid(cols, rows)
lon, lat = t.transform(EE, NN)
n = 2 ** Z
fx = (lon + 180) / 360 * n * 256
fy = (1 - np.log(np.tan(np.radians(lat)) + 1 / np.cos(np.radians(lat))) / math.pi) / 2 * n * 256
tx0, tx1 = int(fx.min() // 256), int(fx.max() // 256)
ty0, ty1 = int(fy.min() // 256), int(fy.max() // 256)
mos = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256))
for ty in range(ty0, ty1 + 1):
    for tx in range(tx0, tx1 + 1):
        mos[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = tuile(tx, ty)
lx, ly = fx - tx0 * 256 - .5, fy - ty0 * 256 - .5
x0, y0 = np.clip(np.floor(lx).astype(int), 0, mos.shape[1] - 2), np.clip(np.floor(ly).astype(int), 0, mos.shape[0] - 2)
ax, ay = lx - x0, ly - y0
h = (mos[y0, x0] * (1 - ax) + mos[y0, x0 + 1] * ax) * (1 - ay) + (mos[y0 + 1, x0] * (1 - ax) + mos[y0 + 1, x0 + 1] * ax) * ay
print('tuiles', (tx1 - tx0 + 1) * (ty1 - ty0 + 1), 'alt', h.min(), h.max())
dm = np.clip(np.round((h - HMIN) * 10), 0, 65535).astype(np.uint32)
img = np.zeros((N, N, 3), np.uint8); img[..., 0] = dm >> 8; img[..., 1] = dm & 255
Image.fromarray(img).save(SORTIE, optimize=True)
