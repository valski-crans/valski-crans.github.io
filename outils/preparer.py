"""Prépare les fichiers du site à partir des données ouvertes.

Entrées (téléchargées à part, voir outils/LISEZMOI.md) :
  dem2m.npy     grille d'altitudes swissALTI3D 2 m (relief.py)
  ortho8k.jpg   photo aérienne SWISSIMAGE 8192 x 8192 (même zone)
  osm.json      pistes et remontées OpenStreetMap (réponse Overpass)

Sorties (dossier donnees/ du site) :
  relief.png    altitudes, 1025 x 1025, en décimètres : R*256 + G
  normales.jpg  orientation du terrain (éclairage fin), 4096 x 4096
  hiver.jpg     photo aérienne transformée en paysage d'hiver, 4096 x 4096
  foret.png     densité de forêt (pour placer les sapins), 2048 x 2048
  domaine.json  pistes, remontées, infos de la zone

Usage : python3 preparer.py DOSSIER_ENTREES DOSSIER_SORTIE
"""
import sys, json, math
import numpy as np
from PIL import Image, ImageFilter, ImageDraw
from pyproj import Transformer
from scipy.ndimage import gaussian_filter

IN, OUT = sys.argv[1], sys.argv[2]
E0, N0, TAILLE = 2598000, 1126000, 12000  # coin sud-ouest, côté en mètres
EC, NC = E0 + TAILLE / 2, N0 + TAILLE / 2  # centre de la scène

Image.MAX_IMAGE_PIXELS = None


def redim(a, n):
    """Redimensionne une grille float (moyenne)."""
    return np.asarray(Image.fromarray(a.astype(np.float32), 'F').resize((n, n), Image.BILINEAR))


# ---------------------------------------------------------------- relief
dem = np.load(f'{IN}/dem2m.npy')  # 6000 x 6000, ligne 0 = nord
HMIN = math.floor(float(dem.min())) - 1
N_REL = 1025
rel = redim(dem, N_REL)
dm = np.clip(np.round((rel - HMIN) * 10), 0, 65535).astype(np.uint32)
img = np.zeros((N_REL, N_REL, 3), np.uint8)
img[..., 0] = dm >> 8
img[..., 1] = dm & 255
Image.fromarray(img).save(f'{OUT}/relief.png', optimize=True)

# normales (à 4096) depuis le relief 2 m lissé
N_TEX = 4096
d4 = redim(dem, N_TEX)
px = TAILLE / N_TEX
gy, gx = np.gradient(d4, px)  # gy : vers le sud (ligne +1), gx : vers l'est
nx, nz, ny = -gx, -gy, np.ones_like(d4)
ln = np.sqrt(nx * nx + ny * ny + nz * nz)
nx, ny, nz = nx / ln, ny / ln, nz / ln
pente = np.degrees(np.arccos(ny))
nimg = np.stack([(nx * .5 + .5), (ny * .5 + .5), (nz * .5 + .5)], -1)
Image.fromarray((nimg * 255).astype(np.uint8)).save(f'{OUT}/normales.jpg', quality=88, optimize=True)

# ---------------------------------------------------------------- OSM
t = Transformer.from_crs(4326, 2056, always_xy=True)
osm = json.load(open(f'{IN}/osm.json'))
noeuds = {e['id']: e for e in osm['elements'] if e['type'] == 'node'}
chemins = {e['id']: e for e in osm['elements'] if e['type'] == 'way'}


def local(nid):
    n = noeuds[nid]
    e, nn = t.transform(n['lon'], n['lat'])
    return (round(e - EC, 1), round(NC - nn, 1))  # x vers l'est, z vers le sud


def alt(x, z):
    c = (x + TAILLE / 2) / 2 - .5
    r = (z + TAILLE / 2) / 2 - .5
    c = min(max(c, 0), 5998.999); r = min(max(r, 0), 5998.999)
    c0, r0 = int(c), int(r); fc, fr = c - c0, r - r0
    a = dem[r0, c0] * (1 - fc) + dem[r0, c0 + 1] * fc
    b = dem[r0 + 1, c0] * (1 - fc) + dem[r0 + 1, c0 + 1] * fc
    return float(a * (1 - fr) + b * fr)


def dedans(p):
    return abs(p[0]) < TAILLE / 2 - 5 and abs(p[1]) < TAILLE / 2 - 5


DIFF = {'novice': 'verte', 'easy': 'bleue', 'intermediate': 'rouge', 'advanced': 'noire',
        'expert': 'noire', 'freeride': 'freeride'}
REF_NOM = {}
for r in [e for e in osm['elements'] if e['type'] == 'relation']:
    for m in r.get('members', []):
        if m['type'] == 'way':
            REF_NOM[m['ref']] = r['tags']

troncons = []
for w in chemins.values():
    tg = w.get('tags', {})
    if tg.get('piste:type') != 'downhill':
        continue
    rel_tags = REF_NOM.get(w['id'], {})
    nom = tg.get('piste:name') or tg.get('name') or rel_tags.get('name') or ''
    ref = tg.get('piste:ref') or tg.get('ref') or rel_tags.get('ref') or ''
    diff = DIFF.get(tg.get('piste:difficulty') or rel_tags.get('piste:difficulty'), 'rouge')
    pts = [local(i) for i in w['nodes'] if i in noeuds]
    if len(pts) < 2 or not any(dedans(p) for p in pts):
        continue
    zone = tg.get('area') == 'yes'
    if not zone and alt(*pts[0]) < alt(*pts[-1]):
        pts = pts[::-1]  # toujours dans le sens de la descente
    troncons.append({'nom': nom, 'ref': ref, 'diff': diff, 'zone': zone, 'pts': pts})


def longueur(pts):
    return sum(math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1))


# une piste nommée = ses tronçons enchaînés de haut en bas (le plus long enchaînement)
pistes = []
groupes = {}
for tr in troncons:
    if tr['zone']:
        continue
    cle = tr['nom'] or tr['ref']
    if cle:
        groupes.setdefault((cle, tr['diff']), []).append(tr)
for (cle, diff), trs in groupes.items():
    restants = sorted(trs, key=lambda t: -alt(*t['pts'][0]))
    meilleur = None
    for depart in restants:
        chaine = list(depart['pts']); utilises = {id(depart)}
        while True:
            fin = chaine[-1]; suivant = None; dmin = 40
            for t2 in restants:
                if id(t2) in utilises:
                    continue
                d = math.dist(fin, t2['pts'][0])
                if d < dmin:
                    dmin, suivant = d, t2
            if not suivant:
                break
            utilises.add(id(suivant)); chaine += suivant['pts'][1:]
        if meilleur is None or longueur(chaine) > longueur(meilleur):
            meilleur = chaine
    L = longueur(meilleur)
    if L < 150:
        continue
    h = [alt(*p) for p in meilleur]
    # pente max sur 30 m
    pmax = 0
    cum = [0]
    for i in range(1, len(meilleur)):
        cum.append(cum[-1] + math.dist(meilleur[i - 1], meilleur[i]))
    j = 0
    for i in range(len(meilleur)):
        while j < len(meilleur) - 1 and cum[j] - cum[i] < 30:
            j += 1
        if cum[j] - cum[i] >= 25:
            pmax = max(pmax, (h[i] - h[j]) / (cum[j] - cum[i]))
    t0 = trs[0]
    pistes.append({'nom': t0['nom'] or f"Piste {t0['ref']}", 'ref': t0['ref'], 'diff': diff,
                   'longueur': round(L), 'haut': round(max(h)), 'bas': round(min(h)),
                   'pente_max': round(pmax * 100), 'pts': meilleur})
pistes.sort(key=lambda p: ['verte', 'bleue', 'rouge', 'noire', 'freeride'].index(p['diff']) * 1e6 - p['longueur'])

TYPES = {'gondola': 'Télécabine', 'cable_car': 'Téléphérique', 'chair_lift': 'Télésiège',
         'platter': 'Téléski', 't-bar': 'Téléski', 'drag_lift': 'Téléski', 'magic_carpet': 'Tapis',
         'mixed_lift': 'Télémix', 'yes': 'Remontée'}
remontees = []
for w in chemins.values():
    tg = w.get('tags', {})
    a = tg.get('aerialway')
    if a not in TYPES or 'Militär' in tg.get('name', '') or 'Iffigenalp' in tg.get('name', ''):
        continue
    pts = [local(i) for i in w['nodes'] if i in noeuds]
    if len(pts) < 2 or not all(dedans(p) for p in pts):
        continue
    if alt(*pts[0]) > alt(*pts[-1]):
        pts = pts[::-1]
    hs = [alt(*p) for p in pts]
    remontees.append({'nom': tg.get('name') or TYPES[a], 'type': a, 'genre': TYPES[a],
                      'pts': pts, 'h': [round(v, 1) for v in hs],
                      'longueur': round(longueur(pts)), 'denivele': round(hs[-1] - hs[0])})

zones = [{'diff': z['diff'], 'pts': z['pts']} for z in troncons if z['zone']]
autres = [{'diff': z['diff'], 'pts': z['pts']} for z in troncons if not z['zone']]

# ---------------------------------------------------------------- texture d'hiver
ortho = Image.open(f'{IN}/ortho8k.jpg').convert('RGB').resize((N_TEX, N_TEX), Image.LANCZOS)
o = np.asarray(ortho).astype(np.float32) / 255
r, g, b = o[..., 0], o[..., 1], o[..., 2]
lum = .3 * r + .59 * g + .11 * b
lum_flou = gaussian_filter(lum, 6)

# forêt : sombre et plutôt verte, en tenant compte de la luminosité locale (ombres)
vert = g - np.maximum(r, b) * .92
foret = np.clip((0.30 - lum) / 0.10, 0, 1) * np.clip((vert + 0.02) / 0.05, 0, 1)
foret = np.asarray(Image.fromarray((foret * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(5))
                   .filter(ImageFilter.GaussianBlur(1.2))).astype(np.float32) / 255

# pistes : couloirs damés (sans arbres)
masque = Image.new('L', (N_TEX, N_TEX), 0)
dr = ImageDraw.Draw(masque)
k = N_TEX / TAILLE


def vers_px(p):
    return ((p[0] + TAILLE / 2) * k, (p[1] + TAILLE / 2) * k)


for tr in troncons:
    if tr['zone']:
        dr.polygon([vers_px(p) for p in tr['pts']], fill=255)
    else:
        dr.line([vers_px(p) for p in tr['pts']], fill=255, width=max(3, int(32 * k)), joint='curve')
masque = masque.filter(ImageFilter.GaussianBlur(2))
damé = np.asarray(masque).astype(np.float32) / 255
foret *= (1 - damé)

# roche : pentes fortes où la neige ne tient pas
roche = np.clip((pente - 38) / 14, 0, 1) * (1 - damé)

# neige : blanc légèrement bleuté, garde un peu le détail de la photo
detail = np.clip((lum - lum_flou) * 1.4, -.12, .12)
neige = np.stack([.91 + detail, .94 + detail, .985 + detail], -1)
# côté ombre : un peu plus bleu (dépend de l'orientation)
expo = np.clip(-nz * 0.6 + nx * 0.25, -1, 1)[..., None]
neige = neige * (1 - 0.05 * np.clip(expo, 0, 1)) + np.array([0, .005, .02]) * np.clip(expo, 0, 1)
# pistes damées : plus lisses et plus blanches
neige_damee = np.stack([.95 + detail * .3, .965 + detail * .3, .99 + detail * .3], -1)
neige = neige * (1 - damé[..., None]) + neige_damee * damé[..., None]

couleur_foret = o * np.array([.78, .86, .82]) * .85 + np.array([.02, .035, .03])
couleur_foret = couleur_foret * .72 + neige * .28  # neige sur les branches et au sol entre les arbres
couleur_roche = (o * .65 + lum[..., None] * .35) * 1.05
couleur_roche = couleur_roche * .7 + neige * .3 * (1 - np.clip(pente[..., None] - 55, 0, 15) / 15)

hiver = neige
hiver = hiver * (1 - foret[..., None]) + couleur_foret * foret[..., None]
hiver = hiver * (1 - roche[..., None]) + couleur_roche * roche[..., None]
# fond de la vallée du Rhône (< 900 m) : pas de neige
bas = np.clip((900 - d4) / 150, 0, 1)[..., None]
hiver = hiver * (1 - bas) + o * bas
Image.fromarray((np.clip(hiver, 0, 1) * 255).astype(np.uint8)).save(f'{OUT}/hiver.jpg', quality=84, optimize=True, progressive=True)

f2 = np.asarray(Image.fromarray((foret * 255).astype(np.uint8)).resize((2048, 2048), Image.BILINEAR))
f2 = (f2 * (1 - np.asarray(Image.fromarray((bas[..., 0] * 255).astype(np.uint8)).resize((2048, 2048))) / 255))
Image.fromarray(f2.astype(np.uint8)).save(f'{OUT}/foret.png', optimize=True)

# ---------------------------------------------------------------- lieux
lieux = [
    ('Crans', 2602350, 1129150), ('Montana', 2603900, 1128700), ('Aminona', 2607400, 1129300),
    ('Plaine Morte', 2604600, 1136400), ("Cry d'Er", 2602250, 1132000), ('Les Violettes', 2604500, 1132050),
    ('Chetzeron', 2601700, 1131000), ('Bellalui', 2601200, 1132900), ('Lac de Tseuzier', 2599650, 1134050),
]
dom = {
    'taille': TAILLE, 'hmin': HMIN, 'relief_n': N_REL,
    'pistes': pistes, 'autres': autres, 'zones': zones, 'remontees': remontees,
    'lieux': [{'nom': n, 'pos': [round(e - EC), round(NC - nn)]} for n, e, nn in lieux],
    'sources': '© swisstopo (swissALTI3D, SWISSIMAGE) · © OpenStreetMap contributors (ODbL)',
}
json.dump(dom, open(f'{OUT}/domaine.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print(len(pistes), 'pistes nommées,', len(remontees), 'remontées,', len(autres), 'autres tronçons')
for p in pistes:
    print(f"  {p['diff']:8} {p['nom']:28} {p['longueur']:5} m  {p['haut']}→{p['bas']}  {p['pente_max']}%")
