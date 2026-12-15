# Valski — Crans-Montana 3D

Le domaine skiable de Crans-Montana en 3D réaliste, dans le navigateur : vrai relief suisse,
paysage d'hiver, sapins, 57 pistes nommées et 26 remontées. On choisit une piste, on la survole
ou on la descend (chrono, record).

Site : https://valski-crans.github.io

## Contenu

| Fichier / dossier | Rôle |
|---|---|
| `index.html`, `style.css` | la page et son apparence |
| `app.js` | le moteur 3D (terrain, sapins, pistes, remontées, skieur) |
| `lib/` | three.js 0.187 (licence MIT, voir `lib/LICENSE-three.txt`) |
| `donnees/` | relief, textures et pistes déjà préparés (générés par `outils/`) |
| `outils/` | scripts Python qui fabriquent `donnees/` à partir des données ouvertes |
| `.github/workflows/publier.yml` | publication automatique sur GitHub Pages à chaque merge sur `main` |

## Sources des données

- Relief **swissALTI3D** et photos aériennes **SWISSIMAGE** © swisstopo (données ouvertes, usage commercial autorisé avec mention de la source).
- Pistes et remontées © **OpenStreetMap** contributors, licence ODbL.
- Montagnes autour du domaine : AWS Terrain Tiles (SRTM, swissALTI3D…).

Projet indépendant, sans lien officiel avec Crans-Montana Mountain Resort.
