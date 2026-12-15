# Refaire les données (`donnees/`)

Il faut Python 3 avec : `pip install rasterio pyproj numpy pillow scipy`.

1. **Relief swissALTI3D 2 m** (zone E 2'598'000–2'610'000, N 1'126'000–1'138'000) : télécharger les 144 tuiles GeoTIFF
   depuis https://data.geo.admin.ch (collection `ch.swisstopo.swissalti3d`, résolution 2 m) dans un dossier `alti/`, puis
   `python3 relief.py alti dem2m.npy`.
2. **Photo aérienne** : 16 images WMS `ch.swisstopo.swissimage` (3 × 3 km chacune, 2048 px) assemblées en `ortho8k.jpg` (8192 px, nord en haut).
3. **Pistes et remontées** : requête Overpass (OpenStreetMap) enregistrée dans `osm.json` :
   `(way["piste:type"="downhill"](46.285,7.42,46.40,7.58); relation["piste:type"="downhill"](…); way["aerialway"](…);); (._;>;); out;`
4. `python3 preparer.py DOSSIER_ENTREES ../donnees` → `relief.png`, `normales.jpg`, `hiver.jpg`, `foret.png`, `domaine.json`.
5. `python3 lointain.py cache ../donnees/lointain.png` → les Alpes autour (100 × 100 km).
6. **Lumière** : `python3 lumiere.py DOSSIER_ENTREES ../donnees` → `ombres.jpg` (ombres portées des montagnes et occlusion,
   soleil de fin d'après-midi), ombre du relief lointain dans `lointain.png`, et les sommets dans `domaine.json`
   (entrée `peaks.json` : Overpass `node["natural"="peak"]["name"]["ele"]` autour du Valais).
7. **Bâtiments** : Overpass `way["building"](46.285,7.42,46.40,7.58); out geom;` → `bat.json`, puis
   `python3 batiments.py DOSSIER_ENTREES ../donnees` → `batiments.json`.
8. **Restaurants d'altitude** : `python3 restos.py DOSSIER_ENTREES ../donnees` (lit `bat.json` et, si présent, `poi.json` :
   Overpass `nwr["amenity"~"restaurant|cafe|bar"]` + `nwr["tourism"~"alpine_hut"]`, `out center;`) → clé `restos` de `domaine.json`.
