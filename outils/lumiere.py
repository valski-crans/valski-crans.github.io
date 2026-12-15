"""Ombres des montagnes et occlusion (creux plus sombres), calculées sur le vrai relief
pour un soleil de fin d'après-midi, + sommets nommés autour du domaine.

Usage : python3 lumiere.py DOSSIER_ENTREES DOSSIER_DONNEES
Entrées : dem2m.npy, peaks.json (Overpass : node["natural"="peak"]["name"]["ele"])
Lit et complète : donnees/lointain.png (canal B = ombre), donnees/domaine.json (soleil, sommets)
Écrit : donnees/ombres.jpg (R = ombre portée, G = occlusion), 2048 x 2048
"""
import sys, json, math
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates, gaussian_filter
from pyproj import Transformer

IN, OUT = sys.argv[1], sys.argv[2]
T, EC, NC = 12000, 2604000, 1132000
L, LE0, LN0 = 100000, 2554000, 1082000

AZIMUT, ELEV = 232, 15  # soleil au sud-ouest, bas sur l'horizon
a, e = math.radians(AZIMUT), math.radians(ELEV)
# repère de la scène : x vers l'est, z vers le sud, y en haut ; vecteur vers le soleil
SOLEIL = [math.sin(a) * math.cos(e), math.sin(e), -math.cos(a) * math.cos(e)]
dx, dz = SOLEIL[0] / math.cos(e), SOLEIL[2] / math.cos(e)
TAN = math.tan(e)

# relief détaillé (2048) et lointain (1024)
dem = np.load(f'{IN}/dem2m.npy')
N = 2048
d2 = np.asarray(Image.fromarray(dem).resize((N, N), Image.BILINEAR)).astype(np.float64)
lp = np.asarray(Image.open(f'{OUT}/lointain.png').convert('RGB')).astype(np.float64)
loin = 300 + (lp[..., 0] * 256 + lp[..., 1]) / 10
NL = loin.shape[0]


def hauteur(x, z):
    """Altitude en (x, z) de la scène : relief détaillé dedans, lointain dehors."""
    c = (x + T / 2) / T * N - .5
    r = (z + T / 2) / T * N - .5
    dedans = (c >= 0) & (c <= N - 1) & (r >= 0) & (r <= N - 1)
    h = map_coordinates(d2, [np.clip(r, 0, N - 1), np.clip(c, 0, N - 1)], order=1)
    cl = (x + EC - LE0) / L * NL - .5
    rl = (LN0 + L - (NC - z)) / L * NL - .5
    hl = map_coordinates(loin, [np.clip(rl, 0, NL - 1), np.clip(cl, 0, NL - 1)], order=1)
    return np.where(dedans, h, hl)


def ombre(x, z, h0, dmax, d0):
    occl = np.full(x.shape, -1e9)
    d = d0
    while d < dmax:
        hr = h0 + d * TAN
        ht = hauteur(x + dx * d, z + dz * d)
        occl = np.maximum(occl, (ht - hr) / (d * 0.03 + 4))
        d *= 1.06
    return 1 - np.clip(occl + .5, 0, 1)


px = T / N
xs = -T / 2 + (np.arange(N) + .5) * px
X, Z = np.meshgrid(xs, xs)
om = ombre(X, Z, d2 + 1.5, 25000, px)
om = gaussian_filter(om, .8)
ao = 1 + (gaussian_filter(d2, 4) - d2) * 0.03 + (gaussian_filter(d2, 20) - d2) * 0.006
ao = np.clip(ao, .5, 1)
img = np.stack([om, ao, np.zeros_like(om)], -1)
Image.fromarray((img * 255).astype(np.uint8)).save(f'{OUT}/ombres.jpg', quality=90)
print('ombre domaine : part au soleil', float((om > .5).mean()))

# ombre du relief lointain (canal B de lointain.png)
pl = L / NL
xl = LE0 - EC + (np.arange(NL) + .5) * pl
zl = NC - (LN0 + L) + (np.arange(NL) + .5) * pl
XL, ZL = np.meshgrid(xl, zl)
oml = ombre(XL, ZL, loin + 10, 30000, pl)
lp2 = lp.copy()
lp2[..., 2] = oml * 255
Image.fromarray(lp2.astype(np.uint8)).save(f'{OUT}/lointain.png', optimize=True)

# sommets : les plus hauts, espacés (plus d'écart quand ils sont loin)
t = Transformer.from_crs(4326, 2056, always_xy=True)
pk = json.load(open(f'{IN}/peaks.json'))['elements']
exclus = ('Vorgipfel', 'Gendarme', 'Épaule', 'Pic Tyndall', 'Grenzgipfel', 'Schulter', 'Nordend', 'Zumstein', 'Dunant', 'Pointe ')
liste = []
for p in pk:
    nom = p['tags']['name']
    try:
        ele = float(p['tags']['ele'].replace(',', '.').split()[0])
    except ValueError:
        continue
    if any(m in nom for m in exclus):
        continue
    E, Nn = t.transform(p['lon'], p['lat'])
    x, z = E - EC, NC - Nn
    if abs(x) > L / 2 - 2000 or abs(z) > L / 2 - 2000:
        continue
    liste.append((ele, nom, x, z))
liste.sort(reverse=True)
gardes = []
for ele, nom, x, z in liste:
    dist = math.hypot(x, z)
    if dist < 6500 and ele < 2300:
        continue
    ecart = 2200 + dist * 0.12
    if all(math.hypot(x - g[2], z - g[3]) > ecart for g in gardes):
        gardes.append((ele, nom, x, z))
    if len(gardes) >= 34:
        break
dom = json.load(open(f'{OUT}/domaine.json'))
dom['soleil'] = [round(v, 4) for v in SOLEIL]
dom['sommets'] = [{'nom': n, 'alt': round(e), 'pos': [round(x), round(z)]} for e, n, x, z in gardes]
json.dump(dom, open(f'{OUT}/domaine.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print(len(gardes), 'sommets :', ', '.join(f'{n} {round(e)}' for e, n, _, _ in gardes))
