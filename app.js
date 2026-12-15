// Crans-Montana 3D · Valski
// Relief swissALTI3D + photo SWISSIMAGE (© swisstopo), pistes et remontées OpenStreetMap (ODbL).
import * as THREE from './lib/three.min.js';
import { OrbitControls } from './lib/OrbitControls.js';
import { LineSegments2 } from './lib/LineSegments2.js';
import { LineSegmentsGeometry } from './lib/LineSegmentsGeometry.js';
import { LineMaterial } from './lib/LineMaterial.js';

const VERSION = document.querySelector('meta[name="version"]').content.replace('dev', Date.now());
const TACTILE = matchMedia('(pointer: coarse)').matches;
const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const COULEURS = { verte: 0x2fb35a, bleue: 0x2a7de1, rouge: 0xe53935, noire: 0x16161a, freeride: 0xf39c12 };
const NOMS_DIFF = { verte: 'Verte', bleue: 'Bleue', rouge: 'Rouge', noire: 'Noire', freeride: 'Freeride' };
const ICONES = { gondola: '🚡', cable_car: '🚠', chair_lift: '🪑', platter: '⛷️', 't-bar': '⛷️', magic_carpet: '▭', yes: '🚡' };

// ------------------------------------------------------------------ ambiance
const SOLEIL = new THREE.Vector3(-0.4, 0.5, 0.77).normalize(); // soleil au sud-sud-ouest, l'après-midi
const C_SOLEIL = new THREE.Color(1.0, 0.95, 0.88).multiplyScalar(2.2);
const C_CIEL = new THREE.Color(0.24, 0.36, 0.62);
const C_SOL = new THREE.Color(0.2, 0.2, 0.23);
const C_BRUME = new THREE.Color(0.6, 0.72, 0.9);
const BRUME = 0.000021;

// ------------------------------------------------------------------ chargement
const progres = { fait: 0, total: 6 };
function avance(texte) {
  progres.fait++;
  $('#barre-progres').style.width = (progres.fait / progres.total * 100) + '%';
  if (texte) $('#charge-texte').textContent = texte;
}
async function chargerImage(url) {
  const r = await fetch(url + VERSION);
  if (!r.ok) throw new Error(url);
  return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}
function pixels(bmp) {
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  return ctx.getImageData(0, 0, bmp.width, bmp.height).data;
}
function texture(bmp, srgb) {
  const t = new THREE.Texture(bmp);
  t.flipY = false; // ImageBitmap : on gère le sens dans les UV
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

// ------------------------------------------------------------------ rendu
const canvas = $('#scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, TACTILE ? 1.5 : 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.66;
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(C_BRUME, BRUME);
const camera = new THREE.PerspectiveCamera(55, 1, 0.3, 120000);
const controles = new OrbitControls(camera, canvas);
controles.enableDamping = true;
controles.dampingFactor = 0.08;
controles.maxPolarAngle = Math.PI * 0.47;
controles.minDistance = 60;
controles.maxDistance = 22000;
controles.zoomToCursor = true;

function redim() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  for (const m of materiauxLignes) m.resolution.set(w, h);
}
const materiauxLignes = [];
addEventListener('resize', redim);
redim();

// ciel : dégradé + halo du soleil
{
  const geo = new THREE.SphereGeometry(100000, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { soleil: { value: SOLEIL }, horizon: { value: C_BRUME }, zenith: { value: new THREE.Color(0.06, 0.2, 0.55) } },
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position + cameraPosition, 1.);
      #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `#include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 soleil, horizon, zenith; varying vec3 vD;
      void main(){
        #include <logdepthbuf_fragment>
        float h = max(vD.y, 0.);
        vec3 c = mix(horizon, zenith, pow(h, 0.32));
        float s = max(dot(vD, soleil), 0.);
        c += vec3(1., .93, .8) * (pow(s, 900.) * 6. + pow(s, 12.) * .25);
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const ciel = new THREE.Mesh(geo, mat);
  ciel.frustumCulled = false;
  ciel.renderOrder = -1;
  scene.add(ciel);
}
scene.add(new THREE.HemisphereLight(C_CIEL, C_SOL, 1.0));
const lumiere = new THREE.DirectionalLight(C_SOLEIL, 1);
lumiere.position.copy(SOLEIL).multiplyScalar(1000);
scene.add(lumiere);

// ------------------------------------------------------------------ terrain
let DOM, T, M, G, PAS; // domaine, taille (m), points par côté, hauteurs du maillage, espacement

function sol(x, z) {
  let u = (x + T / 2) / PAS, v = (z + T / 2) / PAS;
  u = clamp(u, 0, M - 1.0001); v = clamp(v, 0, M - 1.0001);
  const i = u | 0, j = v | 0, fu = u - i, fv = v - j, k = j * M + i;
  // même découpage en triangles que le maillage
  if (fu + fv < 1) return G[k] + (G[k + 1] - G[k]) * fu + (G[k + M] - G[k]) * fv;
  return G[k + M + 1] + (G[k + M] - G[k + M + 1]) * (1 - fu) + (G[k + 1] - G[k + M + 1]) * (1 - fv);
}

function construireTerrain(relief, tHiver, tNormales) {
  const N = DOM.relief_n;
  const H = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) H[i] = DOM.hmin + (relief[i * 4] * 256 + relief[i * 4 + 1]) / 10;
  const pas = TACTILE ? 2 : 1;
  M = Math.floor((N - 1) / pas) + 1;
  PAS = T / (M - 1);
  G = new Float32Array(M * M);
  for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) G[j * M + i] = H[(j * pas) * N + i * pas];

  const pos = new Float32Array(M * M * 3), uv = new Float32Array(M * M * 2);
  for (let j = 0, k = 0; j < M; j++) for (let i = 0; i < M; i++, k++) {
    pos[k * 3] = -T / 2 + i * PAS; pos[k * 3 + 1] = G[k]; pos[k * 3 + 2] = -T / 2 + j * PAS;
    uv[k * 2] = i / (M - 1); uv[k * 2 + 1] = j / (M - 1);
  }
  const idx = new Uint32Array((M - 1) * (M - 1) * 6);
  for (let j = 0, n = 0; j < M - 1; j++) for (let i = 0; i < M - 1; i++) {
    const a = j * M + i;
    idx[n++] = a; idx[n++] = a + M; idx[n++] = a + 1;
    idx[n++] = a + 1; idx[n++] = a + M; idx[n++] = a + M + 1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeBoundingSphere();

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      carte: { value: tHiver }, normales: { value: tNormales },
      soleilDir: { value: SOLEIL }, soleilCoul: { value: C_SOLEIL }, cielCoul: { value: C_CIEL }, solCoul: { value: C_SOL },
      brumeCoul: { value: C_BRUME }, brumeDens: { value: BRUME }, demi: { value: T / 2 },
    },
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv; varying vec3 vW;
      void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `#include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D carte, normales; uniform vec3 soleilDir, soleilCoul, cielCoul, solCoul, brumeCoul;
      uniform float brumeDens, demi; varying vec2 vUv; varying vec3 vW;
      float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float bruit(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
      void main(){
        #include <logdepthbuf_fragment>
        vec3 n = normalize(texture2D(normales, vUv).xyz * 2. - 1.);
        vec3 alb = texture2D(carte, vUv).rgb;
        float d = distance(vW, cameraPosition);
        float proche = 1. - smoothstep(120., 1100., d);
        float blanc = smoothstep(.55, .8, dot(alb, vec3(.33)));
        // grain et ondulations de la neige près de la caméra
        vec2 fl = normalize(n.xz + 1e-4);                       // ligne de pente
        vec2 q = vec2(dot(vW.xz, vec2(-fl.y, fl.x)), dot(vW.xz, fl)); // (travers, long)
        float stries = bruit(vec2(q.x * 1.6, q.y * .04)) * .6 + bruit(vec2(q.x * 5., q.y * .12)) * .4;
        float det = bruit(vW.xz * .045) * .45 + bruit(vW.xz * .23) * .3 + bruit(vW.xz * 1.3) * .25;
        alb *= 1. + ((det - .5) * .16 + (stries - .5) * .1) * proche * blanc;
        vec2 e = vec2(.5, 0.);
        float b0 = bruit(vW.xz * .09) + bruit(vW.xz * .5) * .35;
        float bx = bruit((vW.xz + e.xy) * .09) + bruit((vW.xz + e.xy) * .5) * .35;
        float bz = bruit((vW.xz + e.yx) * .09) + bruit((vW.xz + e.yx) * .5) * .35;
        float sx = bruit(vec2((q.x + .3) * 1.6, q.y * .04)) - bruit(vec2(q.x * 1.6, q.y * .04));
        vec3 pert = vec3(b0 - bx, 0., b0 - bz) * 2.2 + vec3(-fl.y, 0., fl.x) * sx * .5;
        n = normalize(n + pert * proche * blanc);
        float dif = max(dot(n, soleilDir), 0.);
        vec3 amb = mix(solCoul, cielCoul, n.y * .5 + .5);
        vec3 c = alb * .9 * (soleilCoul * dif + amb);
        // reflets du soleil sur la neige
        vec3 v = normalize(cameraPosition - vW); vec3 hv = normalize(v + soleilDir);
        c += soleilCoul * pow(max(dot(n, hv), 0.), 60.) * .12 * blanc;
        float paillette = step(.996, h21(floor(vW.xz * 9.))) * (1. - smoothstep(8., 70., d)) * dif * blanc;
        c += paillette * 1.2 * soleilCoul;
        float f = 1. - exp(-pow(d * brumeDens, 2.));
        c = mix(c, brumeCoul, f);
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const terrain = new THREE.Mesh(geo, mat);
  scene.add(terrain);
  return terrain;
}

// relief lointain : les Alpes autour du domaine (100 x 100 km), couleurs calculées selon l'altitude et la pente
function construireLointain(px, larg) {
  const L = 100000, E0 = 2554000, N0 = 1082000, EC = 2604000, NC = 1132000;
  const pas = TACTILE ? 4 : 2, n = Math.floor((larg - 1) / pas) + 1, d = L / larg * pas;
  const x0 = E0 - EC + L / larg / 2, z0 = NC - (N0 + L) + L / larg / 2;
  const pos = new Float32Array(n * n * 3);
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) {
    const q = ((j * pas) * larg + i * pas) * 4;
    let h = 300 + (px[q] * 256 + px[q + 1]) / 10;
    const x = x0 + i * d, z = z0 + j * d;
    // sous le relief détaillé : on enfonce, avec une transition à l'extérieur
    const e = Math.max(Math.abs(x), Math.abs(z)) - T / 2;
    if (e < 0) h -= 25;
    pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z;
  }
  const idx = new Uint32Array((n - 1) * (n - 1) * 6);
  for (let j = 0, m = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i;
    idx[m++] = a; idx[m++] = a + n; idx[m++] = a + 1; idx[m++] = a + 1; idx[m++] = a + n; idx[m++] = a + n + 1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mat = new THREE.ShaderMaterial({
    uniforms: { soleilDir: { value: SOLEIL }, soleilCoul: { value: C_SOLEIL }, cielCoul: { value: C_CIEL }, solCoul: { value: C_SOL },
      brumeCoul: { value: C_BRUME }, brumeDens: { value: BRUME } },
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vW, vN;
      void main(){ vN = normal; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `#include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 soleilDir, soleilCoul, cielCoul, solCoul, brumeCoul; uniform float brumeDens; varying vec3 vW, vN;
      float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float bruit(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
      void main(){
        #include <logdepthbuf_fragment>
        vec3 n = normalize(vN);
        float alt = vW.y, pente = 1. - n.y, b = bruit(vW.xz * .004) * .6 + bruit(vW.xz * .02) * .4;
        vec3 neige = vec3(.86, .9, .95), roche = vec3(.24, .23, .24), foret = vec3(.07, .1, .085), vallee = vec3(.15, .16, .11);
        vec3 c = neige;
        float tache = smoothstep(.35, .65, bruit(vW.xz * .006) * .6 + bruit(vW.xz * .03) * .4);
        float f = smoothstep(2050., 1800., alt + b * 200.) * (1. - smoothstep(.3, .5, pente)) * tache;
        c = mix(c, foret, f * .8);
        c = mix(c, roche, smoothstep(.32, .5, pente + b * .12) * .85);
        c = mix(c, vallee, smoothstep(950., 750., alt + b * 120.));
        float dif = max(dot(n, soleilDir), 0.);
        vec3 col = c * (soleilCoul * dif + mix(solCoul, cielCoul, n.y * .5 + .5));
        float d = distance(vW, cameraPosition);
        col = mix(col, brumeCoul, 1. - exp(-pow(d * brumeDens, 2.)));
        gl_FragColor = vec4(col, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = -0.5;
  scene.add(m);
}

// ------------------------------------------------------------------ sapins
function geoSapin(detail) {
  const parts = [];
  const vert = new THREE.Color(0.05, 0.13, 0.08), vert2 = new THREE.Color(0.09, 0.2, 0.12), neige = new THREE.Color(0.82, 0.87, 0.93);
  const tronc = new THREE.Color(0.22, 0.15, 0.1);
  function ajoute(g, haut, bas, y0, y1) {
    g = g.toNonIndexed();
    const p = g.attributes.position, col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const t = clamp((p.getY(i) - y0) / (y1 - y0), 0, 1);
      const c = bas.clone().lerp(haut, t);
      col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(g);
  }
  if (detail) {
    const t = new THREE.CylinderGeometry(0.025, 0.035, 0.2, 5); t.translate(0, 0.1, 0);
    ajoute(t, tronc, tronc, 0, 1);
    const etages = [[0.3, 0.42, 0.33], [0.24, 0.36, 0.53], [0.17, 0.3, 0.71], [0.09, 0.22, 0.88]];
    for (const [r, h, y] of etages) {
      const c = new THREE.ConeGeometry(r, h, 7, 1); c.translate(0, y, 0);
      ajoute(c, neige, vert, y - h / 2, y + h / 2);
    }
  } else {
    const c = new THREE.ConeGeometry(0.27, 0.9, 5, 1); c.translate(0, 0.55, 0);
    ajoute(c, vert2, vert, 0.1, 1);
  }
  const n = parts.reduce((s, g) => s + g.attributes.position.count, 0);
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  for (const g of parts) {
    g.computeVertexNormals();
    pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); col.set(g.attributes.color.array, o * 3);
    o += g.attributes.position.count;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

const blocsSapins = [];
function planterSapins(foret, larg) {
  const cible = TACTILE ? 45000 : 160000;
  let somme = 0;
  for (let i = 0; i < larg * larg; i++) { const d = foret[i * 4] / 255; if (d > 0.3) somme += d; }
  const p = Math.min(1, cible / Math.max(somme, 1));
  let graine = 12345;
  const alea = () => ((graine = (graine * 16807) % 2147483647) / 2147483647);
  const B = 12, cote = T / B, cases = Array.from({ length: B * B }, () => []);
  const px = T / larg;
  for (let j = 0; j < larg; j++) for (let i = 0; i < larg; i++) {
    const d = foret[(j * larg + i) * 4] / 255;
    if (d <= 0.3 || alea() > d * p) continue;
    const x = -T / 2 + (i + alea()) * px, z = -T / 2 + (j + alea()) * px;
    const bi = clamp(Math.floor((x + T / 2) / cote), 0, B - 1), bj = clamp(Math.floor((z + T / 2) / cote), 0, B - 1);
    cases[bj * B + bi].push(x, z, 9 + alea() * 13 * (0.6 + d * 0.4), alea());
  }
  const gProche = geoSapin(true), gLoin = geoSapin(false);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), v = new THREE.Vector3(), col = new THREE.Color();
  for (let b = 0; b < B * B; b++) {
    const a = cases[b], n = a.length / 4;
    if (!n) continue;
    const proche = new THREE.InstancedMesh(gProche, mat, n), loin = new THREE.InstancedMesh(gLoin, mat, n);
    for (let k = 0; k < n; k++) {
      const x = a[k * 4], z = a[k * 4 + 1], h = a[k * 4 + 2], r = a[k * 4 + 3];
      q.setFromAxisAngle(v.set(0, 1, 0), r * 6.28);
      sc.set(h * (0.85 + r * 0.3), h, h * (0.85 + r * 0.3));
      m4.compose(v.set(x, sol(x, z) - 0.3, z), q, sc);
      proche.setMatrixAt(k, m4);
      col.setScalar(0.8 + r * 0.4);
      proche.setColorAt(k, col);
    }
    loin.instanceMatrix = proche.instanceMatrix;
    loin.instanceColor = proche.instanceColor;
    proche.computeBoundingSphere(); loin.computeBoundingSphere();
    const centre = new THREE.Vector3(-T / 2 + (b % B + 0.5) * cote, 0, -T / 2 + (Math.floor(b / B) + 0.5) * cote);
    centre.y = sol(centre.x, centre.z);
    scene.add(proche, loin);
    blocsSapins.push({ proche, loin, centre });
  }
}
function majSapins() {
  for (const b of blocsSapins) {
    const d = b.centre.distanceTo(camera.position);
    b.proche.visible = d < 2600;
    b.loin.visible = d >= 2600 && d < 14000;
  }
}

// ------------------------------------------------------------------ pistes
function densifier(pts, pas) {
  const res = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / pas));
    for (let k = 0; k < n; k++) res.push([x0 + (x1 - x0) * k / n, z0 + (z1 - z0) * k / n]);
  }
  res.push(pts[pts.length - 1]);
  return res;
}
function lignes(liste, epaisseur, opacite, couleurFixe) {
  const pos = [], col = [];
  const c = new THREE.Color();
  for (const p of liste) {
    const pts = densifier(p.pts, 12);
    c.set(couleurFixe ?? COULEURS[p.diff]);
    if (p.diff === 'noire' && couleurFixe == null) c.set(0x050508);
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
      pos.push(x0, sol(x0, z0) + 3, z0, x1, sol(x1, z1) + 3, z1);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
  }
  const g = new LineSegmentsGeometry();
  g.setPositions(pos);
  g.setColors(col);
  const m = new LineMaterial({ vertexColors: true, linewidth: epaisseur, transparent: opacite < 1, opacity: opacite, worldUnits: false });
  m.resolution.set(innerWidth, innerHeight);
  materiauxLignes.push(m);
  const l = new LineSegments2(g, m);
  l.computeLineDistances?.();
  l.frustumCulled = false;
  return l;
}
let groupeTraces, surbrillance = null;
function construirePistes() {
  groupeTraces = new THREE.Group();
  groupeTraces.add(lignes(DOM.autres, 2, 0.8));
  groupeTraces.add(lignes(DOM.pistes, 3, 0.95));
  scene.add(groupeTraces);
}
function surligner(piste) {
  if (surbrillance) { scene.remove(surbrillance); surbrillance.children.forEach((l) => { l.geometry.dispose(); materiauxLignes.splice(materiauxLignes.indexOf(l.material), 1); }); surbrillance = null; }
  if (!piste) return;
  surbrillance = new THREE.Group();
  const blanc = lignes([piste], 11, 1, 0xffd60a), coul = lignes([piste], 5, 1);
  blanc.renderOrder = 3; coul.renderOrder = 4; coul.position.y = 2;
  surbrillance.add(blanc, coul);
  scene.add(surbrillance);
}

// piquets de bord de piste (en mode ski)
let piquets = null;
function poserPiquets(piste) {
  if (piquets) { scene.remove(piquets); piquets.dispose(); piquets = null; }
  const pts = densifier(piste.pts, 4), mats = [];
  let dist = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    dist += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (dist < 36) continue;
    dist = 0;
    const dx = pts[i + 1][0] - pts[i - 1][0], dz = pts[i + 1][1] - pts[i - 1][1], l = Math.hypot(dx, dz) || 1;
    for (const s of [-1, 1]) {
      const x = pts[i][0] - dz / l * 15 * s, z = pts[i][1] + dx / l * 15 * s;
      mats.push(new THREE.Matrix4().makeTranslation(x, sol(x, z), z));
    }
  }
  const geo = new THREE.CylinderGeometry(0.035, 0.035, 1.7, 5); geo.translate(0, 0.85, 0);
  const col = new Float32Array(geo.attributes.position.count * 3), c = new THREE.Color(COULEURS[piste.diff]), o = new THREE.Color(0xff8c00);
  for (let i = 0; i < geo.attributes.position.count; i++) (geo.attributes.position.getY(i) > 1.4 ? o : c).toArray(col, i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  piquets = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }), Math.max(1, mats.length));
  mats.forEach((m, i) => piquets.setMatrixAt(i, m));
  piquets.computeBoundingSphere();
  scene.add(piquets);
}

// ------------------------------------------------------------------ remontées
const cabines = []; // { chemin: [{x,y,z,l}], total, n, mesh, i0 }
function construireRemontees() {
  const gPylone = new THREE.CylinderGeometry(0.35, 0.55, 1, 6); gPylone.translate(0, 0.5, 0);
  const gTraverse = new THREE.BoxGeometry(7, 0.5, 0.6);
  const gGare = new THREE.BoxGeometry(1, 1, 1); gGare.translate(0, 0.5, 0);
  const pylones = [], traverses = [], gares = [];
  const cables = [];
  const matCable = new THREE.LineBasicMaterial({ color: 0x3b4048, transparent: true, opacity: 0.85 });
  const gCabine = new THREE.BoxGeometry(2.2, 2.4, 2.2); gCabine.translate(0, -2.6, 0);
  const gSiege = new THREE.BoxGeometry(3.2, 0.6, 1); gSiege.translate(0, -2.3, 0);
  const gTige = new THREE.BoxGeometry(0.12, 2.3, 0.12); gTige.translate(0, -1.15, 0);
  const matCabine = new THREE.MeshLambertMaterial({ color: 0xd62828 });
  const matSiege = new THREE.MeshLambertMaterial({ color: 0x222a33 });

  for (const r of DOM.remontees) {
    const surface = ['platter', 't-bar', 'drag_lift', 'magic_carpet'].includes(r.type);
    if (r.type === 'magic_carpet') continue;
    const pts = r.pts;
    const hautPyl = surface ? 4.5 : (r.type === 'chair_lift' ? 11 : 16);
    // appuis : gares aux extrémités, pylônes aux nœuds intermédiaires (au moins tous les 250 m)
    const appuis = [];
    for (let i = 0; i < pts.length; i++) {
      if (i > 0) {
        const [x0, z0] = pts[i - 1], [x1, z1] = pts[i], l = Math.hypot(x1 - x0, z1 - z0);
        const n = Math.floor(l / (surface ? 90 : 250));
        for (let k = 1; k <= n; k++) { const t = k / (n + 1); appuis.push({ x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t, gare: false }); }
      }
      appuis.push({ x: pts[i][0], z: pts[i][1], gare: i === 0 || i === pts.length - 1 });
    }
    for (const a of appuis) a.y = sol(a.x, a.z) + (a.gare ? (surface ? 2.5 : 6) : hautPyl);
    const dir = new THREE.Vector2(pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1]).normalize();
    const ecart = surface ? 0 : (r.type === 'chair_lift' ? 2.6 : 3.2);
    const nx = -dir.y * ecart, nz = dir.x * ecart;
    const angle = Math.atan2(dir.x, dir.y);
    for (const a of appuis) {
      if (a.gare) {
        const l = surface ? 4 : 18, w = surface ? 3 : 14, h = surface ? 3 : 8;
        gares.push(new THREE.Matrix4().compose(new THREE.Vector3(a.x, sol(a.x, a.z) - 1, a.z),
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle), new THREE.Vector3(w, h, l)));
      } else {
        const y0 = sol(a.x, a.z) - 0.5;
        pylones.push(new THREE.Matrix4().compose(new THREE.Vector3(a.x, y0, a.z), new THREE.Quaternion(),
          new THREE.Vector3(surface ? 0.6 : 1, a.y - y0 + 0.6, surface ? 0.6 : 1)));
        if (!surface) traverses.push(new THREE.Matrix4().compose(new THREE.Vector3(a.x, a.y + 0.4, a.z),
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle), new THREE.Vector3(ecart / 3.2, 1, 1)));
      }
    }
    // câbles (montée à droite, descente à gauche) avec une légère flèche
    for (const cote of surface ? [0] : [1, -1]) {
      const chemin = [];
      for (let i = 0; i < appuis.length - 1; i++) {
        const a = appuis[i], b = appuis[i + 1], l = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(2, Math.ceil(l / 15));
        for (let k = 0; k < n; k++) {
          const t = k / n, x = a.x + (b.x - a.x) * t + nx * cote, z = a.z + (b.z - a.z) * t + nz * cote;
          let y = a.y + (b.y - a.y) * t - 4 * t * (1 - t) * l * 0.012;
          y = Math.max(y, sol(x, z) + (surface ? 2.2 : 5));
          chemin.push(new THREE.Vector3(x, y, z));
        }
      }
      const z = appuis[appuis.length - 1];
      chemin.push(new THREE.Vector3(z.x + nx * cote, z.y, z.z + nz * cote));
      cables.push(new THREE.Line(new THREE.BufferGeometry().setFromPoints(chemin), matCable));
      if (!surface) {
        const ch = cote === 1 ? chemin : chemin.slice().reverse();
        let total = 0; const cum = [0];
        for (let i = 1; i < ch.length; i++) { total += ch[i].distanceTo(ch[i - 1]); cum.push(total); }
        const espace = r.type === 'chair_lift' ? 24 : (r.type === 'cable_car' ? total / 1.01 : 55);
        const n = Math.max(1, Math.floor(total / espace));
        const siege = r.type === 'chair_lift';
        const mesh = new THREE.InstancedMesh(siege ? gSiege : gCabine, siege ? matSiege : matCabine, n);
        const tiges = new THREE.InstancedMesh(gTige, matSiege, n);
        scene.add(mesh, tiges);
        cabines.push({ ch, cum, total, n, mesh, tiges, vitesse: siege ? 4.5 : 5.5, angle: angle + (cote === 1 ? 0 : Math.PI) });
      }
    }
  }
  const matPyl = new THREE.MeshLambertMaterial({ color: 0x8a939c });
  const matGare = new THREE.MeshLambertMaterial({ color: 0x6b5848 });
  for (const [geo, mat, liste] of [[gPylone, matPyl, pylones], [gTraverse, matPyl, traverses], [gGare, matGare, gares]]) {
    if (!liste.length) continue;
    const im = new THREE.InstancedMesh(geo, mat, liste.length);
    liste.forEach((m, i) => im.setMatrixAt(i, m));
    im.computeBoundingSphere();
    scene.add(im);
  }
  for (const c of cables) scene.add(c);
}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _haut = new THREE.Vector3(0, 1, 0);
function majCabines(t) {
  for (const c of cabines) {
    if (c.mesh.position.distanceToSquared(camera.position) > 9e8 && false) continue;
    let i = 0;
    for (let k = 0; k < c.n; k++) {
      const s = ((t * c.vitesse + k * c.total / c.n) % c.total);
      while (i > 0 && c.cum[i] > s) i--;
      while (i < c.cum.length - 2 && c.cum[i + 1] < s) i++;
      const a = c.ch[i], b = c.ch[i + 1], f = (s - c.cum[i]) / Math.max(c.cum[i + 1] - c.cum[i], 1e-6);
      _v.lerpVectors(a, b, f);
      _q.setFromAxisAngle(_haut, c.angle);
      _m.compose(_v, _q, _s);
      c.mesh.setMatrixAt(k, _m); c.tiges.setMatrixAt(k, _m);
    }
    c.mesh.instanceMatrix.needsUpdate = true; c.tiges.instanceMatrix.needsUpdate = true;
    c.mesh.computeBoundingSphere(); c.tiges.computeBoundingSphere();
  }
}

// ------------------------------------------------------------------ étiquettes
const etiquettes = [];
function ajouterEtiquette(texte, x, z, classe, dy = 40) {
  const el = document.createElement('div');
  el.className = 'etiq ' + (classe || '');
  el.textContent = texte;
  $('#etiquettes').appendChild(el);
  etiquettes.push({ el, p: new THREE.Vector3(x, sol(x, z) + dy, z) });
}
function majEtiquettes() {
  const cache = mode === 'ski';
  for (const e of etiquettes) {
    const d = e.p.distanceTo(camera.position);
    _v.copy(e.p).project(camera);
    const vis = !cache && _v.z < 1 && Math.abs(_v.x) < 1.1 && Math.abs(_v.y) < 1.1 && d < 11000;
    e.el.style.display = vis ? '' : 'none';
    if (vis) {
      e.el.style.left = ((_v.x + 1) / 2 * innerWidth) + 'px';
      e.el.style.top = ((1 - _v.y) / 2 * innerHeight) + 'px';
      e.el.style.opacity = clamp(1.6 - d / 7000, 0.35, 1);
    }
  }
}

// ------------------------------------------------------------------ skieur
function creerSkieur() {
  const g = new THREE.Group();
  const lam = (c) => new THREE.MeshLambertMaterial({ color: c, emissive: new THREE.Color(c).multiplyScalar(0.28) });
  const veste = lam(0xe63946), pantalon = lam(0x1d2b3a), casque = lam(0xf1f1f1), noir = lam(0x111111), ski = lam(0xff7b00), peau = lam(0xe0b59a);
  const box = (w, h, d, m, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); g.add(o); return o; };
  const corps = new THREE.Group(); g.add(corps);
  // skis
  box(0.1, 0.04, 1.75, ski, -0.13, 0.02, 0.05); box(0.1, 0.04, 1.75, ski, 0.13, 0.02, 0.05);
  // jambes
  const jambe = (x) => { const o = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.85, 0.2), pantalon); o.position.set(x, 0.48, 0); corps.add(o); };
  jambe(-0.13); jambe(0.13);
  const buste = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.42, 4, 8), veste); buste.position.set(0, 1.18, -0.06); buste.rotation.x = 0.35; corps.add(buste);
  const tete = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), peau); tete.position.set(0, 1.62, -0.2); corps.add(tete);
  const c = new THREE.Mesh(new THREE.SphereGeometry(0.145, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.6), casque); c.position.copy(tete.position).y += 0.02; corps.add(c);
  const masque = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.07, 0.05), lam(0xffb703)); masque.position.set(0, 1.63, -0.33); corps.add(masque);
  for (const s of [-1, 1]) {
    const bras = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.5, 3, 6), veste); bras.position.set(s * 0.27, 1.12, -0.18); bras.rotation.set(-0.9, 0, s * 0.25); corps.add(bras);
    const baton = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.25, 4), noir); baton.position.set(s * 0.36, 0.65, 0.05); baton.rotation.x = 0.55; corps.add(baton);
  }
  g.userData.corps = corps;
  g.visible = false;
  scene.add(g);
  return g;
}

// gerbe de neige
function creerNeige() {
  const n = 400;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  const mat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.18, transparent: true, opacity: 0.85, depthWrite: false });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.userData = { v: new Float32Array(n * 3), vie: new Float32Array(n), i: 0, n };
  scene.add(pts);
  return pts;
}

const ski = {
  piste: null, x: 0, z: 0, y: 0, vx: 0, vz: 0, cap: 0, temps: 0, parti: false, fini: false, auto: true,
  idx: 0, vmax: 0, gauche: false, droite: false, frein: false, inclin: 0, hors: false, manuelJusqua: 0,
};
let skieur, neige;

function demarrerSki(piste) {
  ski.piste = piste;
  ski.pts = densifier(piste.pts, 4);
  ski.cum = [0];
  for (let i = 1; i < ski.pts.length; i++) ski.cum.push(ski.cum[i - 1] + Math.hypot(ski.pts[i][0] - ski.pts[i - 1][0], ski.pts[i][1] - ski.pts[i - 1][1]));
  [ski.x, ski.z] = ski.pts[0];
  const [x2, z2] = ski.pts[Math.min(5, ski.pts.length - 1)];
  ski.cap = Math.atan2(x2 - ski.x, z2 - ski.z);
  ski.vx = Math.sin(ski.cap) * 2; ski.vz = Math.cos(ski.cap) * 2;
  Object.assign(ski, { temps: 0, parti: false, fini: false, auto: true, idx: 0, vmax: 0, inclin: 0, hors: false });
  ski.y = sol(ski.x, ski.z);
  skieur.visible = true;
  mode = 'ski';
  controles.enabled = false;
  camera.near = 0.3; camera.updateProjectionMatrix();
  camCible.set(ski.x - Math.sin(ski.cap) * 10, ski.y + 4, ski.z - Math.cos(ski.cap) * 10);
  camera.position.copy(camCible);
  groupeTraces.visible = false;
  surligner(null);
  poserPiquets(piste);
  $('#hud').classList.remove('cache');
  $('#fiche').classList.add('cache');
  $('#arrivee').classList.add('cache');
  $('#panneau').classList.add('ferme');
  $('#entete').classList.add('cache');
  $('.hud-piste .pt').className = 'pt ' + piste.diff;
  $('.hud-piste span').textContent = piste.nom;
  majModeTexte();
}
function quitterSki() {
  mode = 'survol';
  skieur.visible = false;
  controles.enabled = true;
  groupeTraces.visible = $('#btn-lignes').classList.contains('actif');
  if (piquets) { scene.remove(piquets); piquets.dispose(); piquets = null; }
  if (pisteChoisie) surligner(pisteChoisie);
  $('#hud').classList.add('cache');
  $('#arrivee').classList.add('cache');
  $('#entete').classList.remove('cache');
  controles.target.set(ski.x, ski.y, ski.z);
  voler(new THREE.Vector3(ski.x + 400, ski.y + 500, ski.z + 700), new THREE.Vector3(ski.x, ski.y, ski.z));
}
function majModeTexte() {
  $('#hud-mode').innerHTML = (ski.auto ? '<b>Pilote auto</b>' : '<b>Manuel</b>') +
    ' · <kbd>←</kbd><kbd>→</kbd> tourner · <kbd>↓</kbd> freiner · <kbd>Espace</kbd> pilote auto';
  document.querySelector('#tactile [data-t="auto"]').classList.toggle('appuye', ski.auto);
}
const VCIBLE = { verte: 10, bleue: 13, rouge: 16, noire: 19, freeride: 15 };
function physique(dt) {
  const g = 9.81, e = 1.5;
  const hx = (sol(ski.x + e, ski.z) - sol(ski.x - e, ski.z)) / (2 * e);
  const hz = (sol(ski.x, ski.z + e) - sol(ski.x, ski.z - e)) / (2 * e);
  const k = 1 / (1 + hx * hx + hz * hz);
  let ax = -g * hx * k, az = -g * hz * k;

  // suivi de la piste
  const P = ski.pts;
  let best = ski.idx, dmin = Infinity;
  for (let i = Math.max(0, ski.idx - 10); i < Math.min(P.length, ski.idx + 40); i++) {
    const d = (P[i][0] - ski.x) ** 2 + (P[i][1] - ski.z) ** 2;
    if (d < dmin) { dmin = d; best = i; }
  }
  if (Math.sqrt(dmin) > 120) { // perdu : on cherche partout
    for (let i = 0; i < P.length; i++) { const d = (P[i][0] - ski.x) ** 2 + (P[i][1] - ski.z) ** 2; if (d < dmin) { dmin = d; best = i; } }
  }
  ski.idx = best;
  ski.hors = Math.sqrt(dmin) > 45;

  const v = Math.hypot(ski.vx, ski.vz);
  const manuel = ski.gauche || ski.droite || performance.now() < ski.manuelJusqua;
  let virage = 0;
  if (ski.gauche) virage += 1;
  if (ski.droite) virage -= 1;
  let freine = ski.frein;
  if (ski.auto && !manuel) {
    const vise = P[Math.min(P.length - 1, best + Math.round(clamp(6 + v * 0.9, 6, 22) / 4) + 2)];
    const capVise = Math.atan2(vise[0] - ski.x, vise[1] - ski.z);
    let d = capVise - ski.cap; d = Math.atan2(Math.sin(d), Math.cos(d));
    virage = clamp(d * 2.2, -1, 1);
    if (v > VCIBLE[ski.piste.diff] + 1) freine = true;
  }
  ski.cap += virage * (1.9 - clamp(v / 40, 0, 0.9)) * dt;
  const fx = Math.sin(ski.cap), fz = Math.cos(ski.cap);
  // vitesse dans l'axe des skis et en travers
  let vf = ski.vx * fx + ski.vz * fz, vl = ski.vx * fz - ski.vz * fx;
  const af = ax * fx + az * fz;
  vf += af * dt;
  vl *= Math.exp(-(freine ? 3 : 7) * dt); // les carres accrochent
  const frott = 0.045 * g + 0.0055 * vf * vf + (freine ? 5.5 : 0);
  if (vf > 0) vf = Math.max(0, vf - frott * dt); else vf = Math.min(0, vf + frott * dt);
  if (vf < 3 && !freine && (ski.auto || ski.haut)) vf += 2.2 * dt; // pas de patineur sur le plat
  ski.vx = fx * vf + fz * vl; ski.vz = fz * vf - fx * vl;
  ski.x = clamp(ski.x + ski.vx * dt, -T / 2 + 20, T / 2 - 20);
  ski.z = clamp(ski.z + ski.vz * dt, -T / 2 + 20, T / 2 - 20);
  ski.y = sol(ski.x, ski.z);
  ski.inclin += (clamp(virage * v / 14, -0.7, 0.7) - ski.inclin) * Math.min(1, dt * 6);
  ski.vit = Math.hypot(ski.vx, ski.vz);
  ski.vmax = Math.max(ski.vmax, ski.vit);
  ski.pente = { hx, hz };
  ski.freine = freine;
  if (!ski.parti && ski.vit > 1) ski.parti = true;
  if (ski.parti && !ski.fini) ski.temps += dt;
  const fin = P[P.length - 1];
  if (!ski.fini && best >= P.length - 3 && Math.hypot(fin[0] - ski.x, fin[1] - ski.z) < 30) arrivee();
}
function arrivee() {
  ski.fini = true;
  const cle = 'valski-record-' + ski.piste.nom + '-' + ski.piste.diff;
  const ancien = parseFloat(localStorage.getItem(cle));
  const record = !ancien || ski.temps < ancien;
  if (record) localStorage.setItem(cle, ski.temps);
  $('.arrivee-temps').textContent = chrono(ski.temps);
  $('.arrivee-details').innerHTML = `${ski.piste.nom} · vitesse max ${Math.round(ski.vmax * 3.6)} km/h<br>` +
    (record ? (ancien ? '🏆 Nouveau record !' : '🏆 Premier temps enregistré') : `Record : ${chrono(ancien)}`);
  $('#arrivee').classList.remove('cache');
}
function chrono(s) {
  const m = Math.floor(s / 60), r = s - m * 60;
  return m + ':' + (r < 10 ? '0' : '') + r.toFixed(1);
}
const camCible = new THREE.Vector3(), regard = new THREE.Vector3();
function majSkieur(dt) {
  const subs = Math.ceil(dt / 0.01);
  for (let i = 0; i < subs; i++) if (!ski.fini || ski.vit > 0.3) physique(dt / subs);
  if (ski.fini) { ski.frein = true; }
  // pose
  const { hx, hz } = ski.pente;
  skieur.position.set(ski.x, ski.y, ski.z);
  const pente = -(hx * Math.sin(ski.cap) + hz * Math.cos(ski.cap));
  skieur.rotation.set(0, 0, 0);
  skieur.rotation.order = 'YXZ';
  skieur.rotation.y = ski.cap + Math.PI;
  skieur.rotation.x = Math.atan(pente);
  skieur.rotation.z = -ski.inclin;
  const corps = skieur.userData.corps;
  corps.scale.y = 1 - clamp(ski.vit / 30, 0, 0.18);
  // caméra qui suit
  const fx = Math.sin(ski.cap), fz = Math.cos(ski.cap);
  const recul = 7.5 + clamp(ski.vit * 0.12, 0, 4);
  camCible.set(ski.x - fx * recul, 0, ski.z - fz * recul);
  camCible.y = Math.max(ski.y + 3.2, sol(camCible.x, camCible.z) + 2.2);
  camera.position.lerp(camCible, 1 - Math.exp(-dt * 5));
  regard.set(ski.x + fx * 6, ski.y + 1.2, ski.z + fz * 6);
  camera.lookAt(regard);
  // HUD
  $('.hud-chrono').textContent = chrono(ski.temps);
  $('#hud-vitesse').textContent = Math.round(ski.vit * 3.6);
  $('#hud-alt').textContent = Math.round(ski.y);
  $('#hud-reste').textContent = Math.max(0, Math.round(ski.cum[ski.cum.length - 1] - ski.cum[ski.idx]));
  $('#hud-hors').classList.toggle('cache', !ski.hors || ski.fini);
  // neige soulevée
  const N = neige.userData, pos = neige.geometry.attributes.position.array;
  const intens = (Math.abs(ski.inclin) * 1.4 + (ski.freine ? 0.8 : 0)) * clamp(ski.vit / 10, 0, 1);
  const nouv = Math.floor(intens * 12);
  for (let k = 0; k < nouv; k++) {
    const i = N.i = (N.i + 1) % N.n;
    pos[i * 3] = ski.x + (Math.random() - .5) * .6; pos[i * 3 + 1] = ski.y + 0.1; pos[i * 3 + 2] = ski.z + (Math.random() - .5) * .6;
    const s = Math.sign(ski.inclin || 1);
    N.v[i * 3] = ski.vx * 0.5 + fz * s * 3 * Math.random() + (Math.random() - .5) * 2;
    N.v[i * 3 + 1] = 1.5 + Math.random() * 2.5;
    N.v[i * 3 + 2] = ski.vz * 0.5 - fx * s * 3 * Math.random() + (Math.random() - .5) * 2;
    N.vie[i] = 0.6 + Math.random() * 0.5;
  }
  for (let i = 0; i < N.n; i++) {
    if (N.vie[i] <= 0) { pos[i * 3 + 1] = -1e4; continue; }
    N.vie[i] -= dt; N.v[i * 3 + 1] -= 9.81 * dt;
    pos[i * 3] += N.v[i * 3] * dt; pos[i * 3 + 1] += N.v[i * 3 + 1] * dt; pos[i * 3 + 2] += N.v[i * 3 + 2] * dt;
  }
  neige.geometry.attributes.position.needsUpdate = true;
}

// ------------------------------------------------------------------ caméra : vols et survols
let mode = 'survol', vol = null;
function voler(pos, cible, duree = 1.8) {
  vol = { t: 0, duree, p0: camera.position.clone(), c0: controles.target.clone(), p1: pos, c1: cible };
}
function majVol(dt) {
  if (!vol) return;
  vol.t += dt;
  const f = clamp(vol.t / vol.duree, 0, 1), e = f < .5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2;
  camera.position.lerpVectors(vol.p0, vol.p1, e);
  controles.target.lerpVectors(vol.c0, vol.c1, e);
  if (f >= 1) vol = null;
}
function cadrerPiste(p) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of p.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, cy = sol(cx, cz), taille = Math.max(x1 - x0, z1 - z0, 400);
  voler(new THREE.Vector3(cx + taille * 0.25, cy + taille * 0.75, cz + taille * 1.05), new THREE.Vector3(cx, cy, cz));
}
let survol = null;
function demarrerSurvol(p) {
  const pts = densifier(p.pts, 5);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  survol = { pts, cum, s: 0 };
  mode = 'cine';
  controles.enabled = false;
}
function pointA(s, pts, cum) {
  let i = 0;
  while (i < cum.length - 2 && cum[i + 1] < s) i++;
  const f = clamp((s - cum[i]) / Math.max(cum[i + 1] - cum[i], 1e-6), 0, 1);
  return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f];
}
function majSurvol(dt) {
  const { pts, cum } = survol;
  survol.s += dt * 45;
  const L = cum[cum.length - 1];
  if (survol.s >= L) {
    mode = 'survol'; controles.enabled = true; survol = null; return;
  }
  const [ax, az] = pointA(Math.max(0, survol.s - 120), pts, cum), [bx, bz] = pointA(Math.min(L, survol.s + 60), pts, cum);
  camCible.set(ax, Math.max(sol(ax, az) + 70, sol(bx, bz) + 50), az);
  camera.position.lerp(camCible, 1 - Math.exp(-dt * 2));
  regard.set(bx, sol(bx, bz), bz);
  controles.target.lerp(regard, 1 - Math.exp(-dt * 3));
  camera.lookAt(controles.target);
}

// ------------------------------------------------------------------ interface
let pisteChoisie = null, filtre = 'tout', onglet = 'pistes';
function remplirListe() {
  const q = $('#recherche').value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const ul = $('#liste');
  ul.innerHTML = '';
  if (onglet === 'pistes') {
    for (const p of DOM.pistes) {
      if (filtre !== 'tout' && p.diff !== filtre) continue;
      if (q && !p.nom.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(q)) continue;
      const li = document.createElement('li');
      li.innerHTML = `<i class="pt ${p.diff}"></i><div class="nom"><b></b><small>${(p.longueur / 1000).toFixed(2).replace('.', ',')} km · ↓ ${p.haut - p.bas} m · max ${p.pente_max} %</small></div>`;
      li.querySelector('b').textContent = p.nom;
      if (p === pisteChoisie) li.classList.add('choisi');
      li.onclick = () => choisirPiste(p, true);
      ul.appendChild(li);
    }
  } else {
    for (const r of [...DOM.remontees].sort((a, b) => b.longueur - a.longueur)) {
      if (q && !r.nom.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(q)) continue;
      const li = document.createElement('li');
      li.innerHTML = `<span class="lift-ico">${ICONES[r.type] || '🚡'}</span><div class="nom"><b></b><small>${r.genre} · ${r.longueur} m · ↑ ${r.denivele} m</small></div>`;
      li.querySelector('b').textContent = r.nom;
      li.onclick = () => {
        const [a, b] = [r.pts[0], r.pts[r.pts.length - 1]];
        cadrerPiste({ pts: [a, b] });
        if (innerWidth < 640) $('#panneau').classList.add('ferme');
      };
      ul.appendChild(li);
    }
  }
  $('#filtres').style.display = onglet === 'pistes' ? '' : 'none';
}
function choisirPiste(p, cadrer) {
  pisteChoisie = p;
  surligner(p);
  const f = $('#fiche');
  f.querySelector('.pt').className = 'pt ' + p.diff;
  f.querySelector('h2').textContent = p.nom;
  f.querySelector('.fiche-chiffres').innerHTML =
    `<div><b>${(p.longueur / 1000).toFixed(2).replace('.', ',')} km</b><small>longueur</small></div>` +
    `<div><b>${p.haut - p.bas} m</b><small>dénivelé</small></div>` +
    `<div><b>${p.pente_max} %</b><small>pente max</small></div>` +
    `<div><b>${p.haut} m</b><small>départ</small></div>` +
    `<div><b>${p.bas} m</b><small>arrivée</small></div>` +
    `<div><b>${NOMS_DIFF[p.diff]}</b><small>difficulté</small></div>`;
  const rec = parseFloat(localStorage.getItem('valski-record-' + p.nom + '-' + p.diff));
  $('#fiche-record').textContent = rec ? `🏆 Ton record : ${chrono(rec)}` : '';
  f.classList.remove('cache');
  if (cadrer) cadrerPiste(p);
  if (innerWidth < 640) $('#panneau').classList.add('ferme');
  remplirListe();
}

function brancherInterface() {
  $('#btn-pistes').onclick = () => { $('#panneau').classList.toggle('ferme'); };
  $('#fermer-panneau').onclick = () => $('#panneau').classList.add('ferme');
  $('#fermer-fiche').onclick = () => { $('#fiche').classList.add('cache'); surligner(null); pisteChoisie = null; remplirListe(); };
  $('#btn-vue').onclick = vueEnsemble;
  $('#btn-lignes').onclick = (e) => { e.currentTarget.classList.toggle('actif'); groupeTraces.visible = e.currentTarget.classList.contains('actif'); };
  $('#btn-skier').onclick = () => pisteChoisie && demarrerSki(pisteChoisie);
  $('#btn-survol').onclick = () => pisteChoisie && demarrerSurvol(pisteChoisie);
  $('#btn-quitter').onclick = quitterSki;
  $('#btn-rejouer').onclick = () => demarrerSki(ski.piste);
  $('#btn-autre').onclick = () => { quitterSki(); $('#panneau').classList.remove('ferme'); };
  $('#recherche').oninput = remplirListe;
  document.querySelectorAll('#filtres button').forEach((b) => b.onclick = () => {
    filtre = b.dataset.diff;
    document.querySelectorAll('#filtres button').forEach((x) => x.classList.toggle('actif', x === b));
    remplirListe();
  });
  document.querySelectorAll('.onglets [data-onglet]').forEach((b) => b.onclick = () => {
    onglet = b.dataset.onglet;
    document.querySelectorAll('.onglets [data-onglet]').forEach((x) => x.classList.toggle('actif', x === b));
    remplirListe();
  });
  // clavier
  const touches = (e, bas) => {
    if (mode !== 'ski') return;
    const k = e.key;
    if (k === 'ArrowLeft' || k === 'a' || k === 'q') ski.gauche = bas;
    else if (k === 'ArrowRight' || k === 'd') ski.droite = bas;
    else if (k === 'ArrowDown' || k === 's') ski.frein = bas;
    else if (k === 'ArrowUp' || k === 'w' || k === 'z') ski.haut = bas;
    else if (k === ' ' && bas) { ski.auto = !ski.auto; majModeTexte(); }
    else if (k === 'Escape' && bas) quitterSki();
    else return;
    if (k.startsWith('Arrow') && bas) ski.manuelJusqua = performance.now() + 1200;
    e.preventDefault();
  };
  addEventListener('keydown', (e) => touches(e, true));
  addEventListener('keyup', (e) => touches(e, false));
  // boutons tactiles
  document.querySelectorAll('#tactile button').forEach((b) => {
    const t = b.dataset.t;
    const on = (e) => { e.preventDefault(); b.classList.add('appuye');
      if (t === 'auto') { ski.auto = !ski.auto; majModeTexte(); return; }
      ski[t === 'gauche' ? 'gauche' : t === 'droite' ? 'droite' : 'frein'] = true; ski.manuelJusqua = performance.now() + 1200; };
    const off = (e) => { e.preventDefault(); if (t !== 'auto') b.classList.remove('appuye');
      if (t !== 'auto') ski[t === 'gauche' ? 'gauche' : t === 'droite' ? 'droite' : 'frein'] = false; };
    b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointerleave', off); b.addEventListener('pointercancel', off);
  });
  // clic sur la carte : piste la plus proche
  let bas = null;
  canvas.addEventListener('pointerdown', (e) => { bas = [e.clientX, e.clientY]; });
  canvas.addEventListener('pointerup', (e) => {
    if (mode !== 'survol' || !bas || Math.hypot(e.clientX - bas[0], e.clientY - bas[1]) > 6) return;
    const p = viser(e.clientX, e.clientY);
    if (!p) return;
    let meilleur = null, dmin = 90 + camera.position.distanceTo(p) * 0.02;
    for (const pi of DOM.pistes) for (const q of densifier(pi.pts, 10)) {
      const d = Math.hypot(q[0] - p.x, q[1] - p.z);
      if (d < dmin) { dmin = d; meilleur = pi; }
    }
    if (meilleur) choisirPiste(meilleur, false);
  });
}
const _ray = new THREE.Raycaster();
function viser(cx, cy) {
  _ray.setFromCamera(new THREE.Vector2(cx / innerWidth * 2 - 1, -cy / innerHeight * 2 + 1), camera);
  const o = _ray.ray.origin, d = _ray.ray.direction;
  let t = 0, pas = 8, avant = o.y - sol(o.x, o.z);
  for (let i = 0; i < 4000 && t < 30000; i++) {
    t += pas;
    const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
    const h = y - sol(x, z);
    if (h < 0) {
      let a = t - pas, b = t;
      for (let k = 0; k < 20; k++) { const m = (a + b) / 2; if (o.y + d.y * m - sol(o.x + d.x * m, o.z + d.z * m) < 0) b = m; else a = m; }
      return new THREE.Vector3(o.x + d.x * b, o.y + d.y * b, o.z + d.z * b);
    }
    pas = clamp(h * 0.4, 4, 200);
    avant = h;
  }
  return null;
}
function vueEnsemble() {
  if (mode === 'cine') { survol = null; mode = 'survol'; controles.enabled = true; }
  voler(new THREE.Vector3(1800, 3600, 7400), new THREE.Vector3(-500, 2100, -1200), 2.2);
}

// ------------------------------------------------------------------ boucle
let tAnim = 0, tPrec = performance.now();
function boucle() {
  const now = performance.now(), dt = Math.min((now - tPrec) / 1000, 0.05);
  tPrec = now;
  tAnim += dt;
  if (mode === 'ski') majSkieur(dt);
  else if (mode === 'cine') majSurvol(dt);
  else {
    majVol(dt);
    controles.update();
    // pas sous le sol, et on reste au-dessus de la zone
    const h = sol(camera.position.x, camera.position.z) + 25;
    if (camera.position.y < h) camera.position.y = h;
    controles.target.x = clamp(controles.target.x, -T / 2, T / 2);
    controles.target.z = clamp(controles.target.z, -T / 2, T / 2);
  }
  if (mode !== 'ski' && camera.near !== 2) { camera.near = 2; camera.updateProjectionMatrix(); }
  majCabines(tAnim);
  majSapins();
  majEtiquettes();
  renderer.render(scene, camera);
  requestAnimationFrame(boucle);
}

// ------------------------------------------------------------------ démarrage
async function demarrer() {
  try {
    DOM = await (await fetch('donnees/domaine.json' + VERSION)).json();
    T = DOM.taille;
    avance('Chargement du relief…');
    const [bRelief, bHiver, bNormales, bForet, bLoin] = await Promise.all([
      chargerImage('donnees/relief.png').then((b) => { avance('Chargement de la photo aérienne…'); return b; }),
      chargerImage('donnees/hiver.jpg').then((b) => { avance('Chargement de l\'éclairage…'); return b; }),
      chargerImage('donnees/normales.jpg').then((b) => { avance('Plantation des sapins…'); return b; }),
      chargerImage('donnees/foret.png'),
      chargerImage('donnees/lointain.png').then((b) => { avance('Les Alpes valaisannes…'); return b; }),
    ]);
    construireTerrain(pixels(bRelief), texture(bHiver, true), texture(bNormales, false));
    construireLointain(pixels(bLoin), bLoin.width);
    planterSapins(pixels(bForet), bForet.width);
    construirePistes();
    construireRemontees();
    for (const l of DOM.lieux) ajouterEtiquette(l.nom, l.pos[0], l.pos[1], 'lieu', 60);
    skieur = creerSkieur();
    neige = creerNeige();
    brancherInterface();
    remplirListe();
    camera.position.set(1500, 6200, 12000);
    controles.target.set(-600, 1900, -600);
    vueEnsemble();
    avance('Prêt !');
    $('#chargement').classList.add('fini');
    if (innerWidth >= 900) $('#panneau').classList.remove('ferme');
    window.valski = { DOM, sol, camera, controles, demarrerSki, choisirPiste, ski, renderer, scene, quitterSki };
    boucle();
  } catch (err) {
    console.error(err);
    $('#charge-texte').textContent = 'Oups, le chargement a échoué. Recharge la page.';
  }
}
demarrer();
