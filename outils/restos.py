"""Restaurants et cabanes d'altitude (OpenStreetMap) → étiquettes dans domaine.json (clé « restos »).

Usage : python3 restos.py DOSSIER_ENTREES DOSSIER_DONNEES
Entrées : dem2m.npy, bat.json (bâtiments Overpass, out geom) et, si présent,
poi.json (Overpass : nwr["amenity"~"restaurant|cafe|bar"] + nwr["tourism"~"alpine_hut"]; out center;)
Seuls les lieux au-dessus de 1450 m sont gardés (restaurants sur les pistes, pas ceux des villages).
"""
import sys, json, os
import numpy as np
from pyproj import Transformer

IN, OUT = sys.argv[1], sys.argv[2]
T, EC, NC = 12000, 2604000, 1132000
dem = np.load(f'{IN}/dem2m.npy')
t = Transformer.from_crs(4326, 2056, always_xy=True)


def alt(x, z):
    c = int(np.clip((x + T / 2) / 2, 0, 5999)); r = int(np.clip((z + T / 2) / 2, 0, 5999))
    return float(dem[r, c])


def centre(e):
    if 'lat' in e:
        return e['lon'], e['lat']
    if 'center' in e:
        return e['center']['lon'], e['center']['lat']
    g = e.get('geometry') or []
    if not g:
        return None
    return sum(p['lon'] for p in g) / len(g), sum(p['lat'] for p in g) / len(g)


elements = []
for f in ('bat.json', 'poi.json'):
    if os.path.exists(f'{IN}/{f}'):
        elements += json.load(open(f'{IN}/{f}'))['elements']

restos = {}
for e in elements:
    tg = e.get('tags', {})
    nom = tg.get('name')
    if not nom or not (tg.get('amenity') in ('restaurant', 'cafe', 'bar') or tg.get('tourism') in ('alpine_hut', 'wilderness_hut')):
        continue
    c = centre(e)
    if not c:
        continue
    est, nord = t.transform(*c)
    x, z = est - EC, NC - nord
    if abs(x) > T / 2 - 50 or abs(z) > T / 2 - 50 or alt(x, z) < 1450:
        continue
    restos.setdefault(nom, [nom, round(x), round(z)])

dom = json.load(open(f'{OUT}/domaine.json'))
dom['restos'] = sorted(restos.values())
json.dump(dom, open(f'{OUT}/domaine.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print(len(restos), 'restaurants :', ', '.join(restos))
