"""Bâtiments OpenStreetMap → boîtes orientées avec toit à deux pans (style chalet).

Usage : python3 batiments.py DOSSIER_ENTREES DOSSIER_DONNEES
Entrées : dem2m.npy, bat.json (Overpass : way["building"](bbox); out geom;)
Écrit : donnees/batiments.json : liste [x, z, sol, longueur, largeur, angle, hauteur murs, hauteur toit, type]
"""
import sys, json, math
import numpy as np
from pyproj import Transformer
from shapely.geometry import Polygon

IN, OUT = sys.argv[1], sys.argv[2]
T, EC, NC = 12000, 2604000, 1132000
dem = np.load(f'{IN}/dem2m.npy')
t = Transformer.from_crs(4326, 2056, always_xy=True)


def alt(x, z):
    c = int(np.clip((x + T / 2) / 2, 0, 5999)); r = int(np.clip((z + T / 2) / 2, 0, 5999))
    return float(dem[r, c])


TYPES = {'house': 0, 'detached': 0, 'chalet': 0, 'residential': 1, 'apartments': 1, 'hotel': 1,
         'church': 2, 'chapel': 2, 'industrial': 3, 'warehouse': 3, 'garage': 3, 'service': 3}
res = []
for b in json.load(open(f'{IN}/bat.json'))['elements']:
    tg = b.get('tags', {})
    if tg.get('building') in ('roof', 'construction', 'ruins') or len(b.get('geometry', [])) < 4:
        continue
    pts = []
    for g in b['geometry']:
        e, n = t.transform(g['lon'], g['lat'])
        pts.append((e - EC, NC - n))
    if not all(abs(x) < T / 2 - 20 and abs(z) < T / 2 - 20 for x, z in pts):
        continue
    poly = Polygon(pts)
    if not poly.is_valid or poly.area < 12:
        continue
    rect = list(poly.minimum_rotated_rectangle.exterior.coords)[:4]
    l1, l2 = math.dist(rect[0], rect[1]), math.dist(rect[1], rect[2])
    if l1 >= l2:
        long_, larg, (ax, az), (bx, bz) = l1, l2, rect[0], rect[1]
    else:
        long_, larg, (ax, az), (bx, bz) = l2, l1, rect[1], rect[2]
    angle = math.atan2(bx - ax, bz - az)  # direction du faîte
    cx, cz = poly.centroid.x, poly.centroid.y
    typ = TYPES.get(tg.get('building'), 1 if poly.area > 350 else 0)
    try:
        niv = float(tg.get('building:levels', 0))
    except ValueError:
        niv = 0
    murs = niv * 2.9 + 1.5 if niv else (5.5 + min(poly.area, 300) / 60 if typ == 0 else 9 + min(poly.area, 1500) / 150)
    if typ == 3:
        murs = min(murs, 6)
    toit = 0.0 if typ == 3 else min(larg * 0.38, 6)
    sols = [alt(x, z) for x, z in pts]
    res.append([round(cx, 1), round(cz, 1), round(min(sols), 1), round(long_, 1), round(larg, 1), round(angle, 3),
                round(murs, 1), round(toit, 1), typ])
json.dump(res, open(f'{OUT}/batiments.json', 'w'), separators=(',', ':'))
print(len(res), 'bâtiments')
