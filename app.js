import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { awake, isAwake } from './awake.js';
import { Lens } from './lens.js';
import { Glass } from './glass.js';
import { weld } from './weld.js';
import { Sharp, fullSize } from './sharp.js';
import { unpack, modelsOf, assets, dress, toGlb, extOf, baseOf } from './pack.js';
import { Parts, halves } from './parts.js';
import { Noise, Grid } from './noise.js';
import { Rescue } from './rescue.js';
import { Mirror } from './mirror.js';
import { Shade } from './shade.js';
import { makeStudio, faceStudio } from './studio.js';
import { gridTexture, gridLabels, stepFor, unitFor, fadeTexture } from './grid.js';
import { recall, store } from './memory.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';

const $ = id => document.getElementById(id);
const here = p => new URL(p, document.baseURI).href;
const tick = () => new Promise(r => setTimeout(r, 40));
const say = (t, to = '') => { $('msg').dataset.to = to; $('msg').textContent = t || ''; }; // to: id ustawienia, do którego prowadzi link w tekście

/* ---------- scena ---------- */
const canvas = $('view');
const noCard = 'Grafika 3D jest teraz zablokowana, zwykle po zbyt ciężkim renderze. Zamknij całkiem aplikację (także z listy ostatnich) i otwórz ją ponownie.';
// Strona nie dostała grafiki 3D: co można zrobić na tym urządzeniu, od najprostszego kroku.
function noGraphics() {
  const ua = navigator.userAgent, box = $('msg'), el = (tag, text, into = box) => { const e = document.createElement(tag); e.textContent = text; into.append(e); return e; };
  const fire = /Firefox/.test(ua), win = /Windows/.test(ua), linux = /Linux|X11/.test(ua), mobile = /Android|iPhone|iPad|Mobile/.test(ua) || navigator.maxTouchPoints > 1 && /Mac/.test(ua);
  say(''); box.classList.add('help'); $('name').textContent = 'Brak grafiki 3D'; el('b', 'Przeglądarka nie udostępniła grafiki 3D (WebGL 2)'); const list = el('ol', ''), step = t => el('li', t, list);
  step(mobile ? 'Zamknij całkiem aplikację, także z listy ostatnich, i otwórz ją ponownie. Grafika bywa blokowana po zbyt ciężkim renderze.' : 'Zamknij całkiem przeglądarkę i otwórz ją ponownie. Grafika bywa blokowana po zbyt ciężkim renderze.');
  if (mobile) step('Zaktualizuj przeglądarkę lub aplikację, w której otwierasz tę stronę, a potem uruchom telefon ponownie.');
  else {
    step(fire ? 'W Firefoksie otwórz Ustawienia, Ogólne, Wydajność. Wyłącz zalecane ustawienia wydajności i włącz korzystanie ze sprzętowego przyspieszenia. Uruchom Firefoksa ponownie.' : 'W Chrome lub Edge otwórz Ustawienia, a w nich System. Włącz akcelerację sprzętową (graficzną) i uruchom przeglądarkę ponownie.');
    step('Zaktualizuj przeglądarkę i sterownik karty graficznej. Grafika wbudowana w procesor też wystarczy.');
    if (!fire) step('Otwórz tę stronę w Firefoksie. Czasem działa tam, gdzie Chrome odmawia.');
    if (win || linux) {
      const li = step('Bez żadnej karty graficznej: uruchom osobne okno Chrome, w którym grafikę liczy procesor. ' + (win ? 'Naciśnij Windows + R, wklej to polecenie i zatwierdź:' : 'Wklej to polecenie w terminalu:'));
      const line = (win ? 'chrome --enable-unsafe-swiftshader --user-data-dir="%TEMP%\\chrome-3d"' : 'google-chrome --enable-unsafe-swiftshader --user-data-dir=/tmp/chrome-3d'), code = el('code', line, li), copy = el('button', 'Kopiuj polecenie', li);
      copy.onclick = async () => { try { await navigator.clipboard.writeText(line); copy.textContent = 'Skopiowane'; } catch { getSelection().selectAllChildren(code); copy.textContent = 'Zaznaczone, skopiuj ręcznie'; } };
      el('p', 'Uwaga: ten tryb osłabia zabezpieczenia Chrome. Otwieraj w tym oknie tylko tę stronę i zamknij je po pracy. Render będzie dużo wolniejszy.', li);
    }
  }
  el('button', 'Spróbuj ponownie').onclick = () => location.reload();
}
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true }); }
catch (e) { noGraphics(); throw e; }
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 200);
camera.position.set(3, 2, 4);
const orbit = new OrbitControls(camera, canvas);
orbit.enableDamping = true;

// pivot obraca model, holder go centruje i skaluje do 2 jednostek
const pivot = new THREE.Group(), holder = new THREE.Group();
pivot.add(holder); scene.add(pivot);

const gizmo = new TransformControls(camera, canvas);
gizmo.setMode('rotate');
// pierścienie na cały podgląd; wygrywa ten, którego widoczna linia jest najbliżej palca, z dużym zapasem
function gizmoFit() { const w = canvas.clientWidth, h = canvas.clientHeight; if (w && h) gizmo.setSize(Math.min(w, h) * 0.86 / h / 1.9 / 0.75 * 4); }
const nearest = new THREE.Vector3(); let reach = 12;
canvas.addEventListener('pointerdown', e => { reach = e.pointerType === 'mouse' ? 12 : 30; }, true);
gizmo.pointerHover = to => {
  if (!gizmo.object || gizmo.dragging || !to) return; const w = canvas.clientWidth / 2, h = canvas.clientHeight / 2, x = to.x * w, y = to.y * h; let axis = null, best = reach, wide = 0;
  const c = nearest.setFromMatrixPosition(pivot.matrixWorld).project(camera), cx = c.x * w, cy = c.y * h;
  for (const ring of gizmo.getHelper().children.find(o => o.gizmo).gizmo.rotate.children) {
    const p = ring.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) { nearest.fromBufferAttribute(p, i).applyMatrix4(ring.matrixWorld).project(camera); const px = nearest.x * w, py = nearest.y * h; if (ring.name === 'XYZE') wide = Math.max(wide, Math.hypot(px - cx, py - cy)); else { const d = Math.hypot(px - x, py - y); if (d < best) { best = d; axis = ring.name; } } }
  }
  gizmo.axis = axis || (Math.hypot(x - cx, y - cy) < wide / 2 ? 'XYZE' : null);
};
gizmo.addEventListener('change', () => touch());
gizmo.addEventListener('dragging-changed', e => { orbit.enabled = !e.value; if (e.value) keepTurn(); else { const u = model?.turns.at(-1); if (u && u.q.angleTo(pivot.quaternion) < 1e-4) { model.turns.pop(); turnUi(); } else turned(); } });

const floorMats = {
  grid: new THREE.MeshPhysicalMaterial({ roughness: 0.8, metalness: 0 }), scale: new THREE.MeshPhysicalMaterial({ roughness: 0.8, metalness: 0 })
};
const floor = new THREE.Mesh(new THREE.CircleGeometry(4, 96).rotateX(-Math.PI / 2), floorMats.grid);
floor.position.y = -0.002; floor.receiveShadow = true; scene.add(floor);
const studio = makeStudio(); scene.add(studio);
const grounds = () => [floor, studio].filter(m => m.visible);
// liczby na kratce ze skalą, tuż nad podłożem
const ticks = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshPhysicalMaterial({ metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })); ticks.position.y = -0.0012; ticks.receiveShadow = true; ticks.visible = false; ticks.name = 'skala'; scene.add(ticks);

/* ---------- oświetlenie: mapy otoczenia liczone na miejscu ---------- */
const envs = {};
function makeEnv(kind) {
  if (envs[kind]) return envs[kind];
  const W = 1024, H = 512, d = new Uint16Array(W * H * 4), half = THREE.DataUtils.toHalfFloat;
  const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  // lampy: azymut, wysokość, pół szerokości, pół wysokości (stopnie), moc
  const lamps = { studio: [[50, 35, 24, 20, 9], [185, 25, 12, 34, 6], [290, 45, 30, 12, 7], [120, 78, 60, 7, 5]], dark: [[40, 25, 5, 40, 22], [160, 40, 26, 5, 16], [265, 20, 4, 38, 20]], day: [] }[kind];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const az = x / W * 360, el = (y + 0.5) / H * 180 - 90, i = (y * W + x) * 4;
    let r, g, b;
    if (kind === 'day') {
      const up = sm(0, 70, el), hz = sm(-2, 1, el);
      r = (0.95 - 0.75 * up) * hz + 0.3 * (1 - hz); g = (1.05 - 0.62 * up) * hz + 0.28 * (1 - hz); b = (1.15 - 0.15 * up) * hz + 0.24 * (1 - hz);
      const a = Math.acos(Math.min(1, Math.sin(el * Math.PI / 180) * Math.sin(0.75) + Math.cos(el * Math.PI / 180) * Math.cos(0.75) * Math.cos((az - 55) * Math.PI / 180))) * 57.3;
      const s = 260 * (1 - sm(2.2, 3.2, a)) + 1.6 * Math.exp(-a / 9); r += s; g += s * 0.93; b += s * 0.8;
    } else {
      const base = kind === 'studio' ? 0.22 + 0.5 * sm(-30, 80, el) : 0.015 + 0.04 * sm(-10, 60, el);
      r = g = b = base;
      for (const [a, e, w, h, p] of lamps) {
        const da = Math.abs(((az - a + 540) % 360) - 180), de = Math.abs(el - e);
        const v = p * (1 - sm(w - 1, w + 1, da)) * (1 - sm(h - 1, h + 1, de)); r += v; g += v * 0.98; b += v * 0.95;
      }
    }
    d[i] = half(r); d[i + 1] = half(g); d[i + 2] = half(b); d[i + 3] = half(1);
  }
  return envs[kind] = envTexture(d, W, H);
}
function envTexture(d, W, H) {
  const t = new THREE.DataTexture(d, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  t.mapping = THREE.EquirectangularReflectionMapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = THREE.RepeatWrapping; t.needsUpdate = true;
  return t;
}
const rooms = ['pokoj', 'salon', 'pusty', 'biuro', 'lazienka', 'sala', 'palac', 'kruzganek', 'magazyn', 'garaz', 'fotostudio', 'softboxy']; // zdjęcia HDRI wnętrz z folderu hdri
let litBy = 'studio'; // oświetlenie, które już widać; wnętrze pobiera się dopiero po wybraniu
async function loadRoom(kind) {
  if (envs[kind]) return envs[kind];
  const res = await fetch(here(`hdri/${kind}.txt`)); if (!res.ok) throw new Error('HTTP ' + res.status);
  const { gunzipSync } = await import('three/addons/libs/fflate.module.js');
  const b = gunzipSync(Uint8Array.from(atob(await res.text()), c => c.charCodeAt(0))), W = b[0] | b[1] << 8, H = b[2] | b[3] << 8, n = W * H, p = b.subarray(4);
  for (let i = 0; i < p.length; i++) if (i % W) p[i] = p[i] + p[i - 1]; // zapisane są różnice między sąsiadami
  const d = new Uint16Array(n * 4), half = THREE.DataUtils.toHalfFloat, one = half(1);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const s = (H - 1 - y) * W + x, i = (y * W + x) * 4, k = p[3 * n + s] ? 2 ** (p[3 * n + s] - 136) : 0;
    d[i] = half(p[s] * k); d[i + 1] = half(p[n + s] * k); d[i + 2] = half(p[2 * n + s] * k); d[i + 3] = one;
  }
  return envs[kind] = envTexture(d, W, H);
}
// Barwy otoczenia bez jasności (1, 1, 1 to neutralna). light: barwa światła padającego na podłoże, look: barwa
// pomieszczenia widziana okiem, w której lampy i okna nie zagłuszają ścian.
function tintOf(t) {
  if (t.userData.tint) return t.userData.tint;
  const { data: d, width: W, height: H } = t.image, f = THREE.DataUtils.fromHalfFloat, light = [0, 0, 0], look = [0, 0, 0], px = [];
  for (let y = 2; y < H; y += 4) for (let x = 2; x < W; x += 4) { const i = (y * W + x) * 4, c = [f(d[i]), f(d[i + 1]), f(d[i + 2])]; px.push([((y + 0.5) / H - 0.5) * Math.PI, 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], c]); }
  const mid = Math.max(1e-4, px.map(p => p[1]).sort((a, b) => a - b)[px.length >> 1]);
  for (const [el, l, c] of px) for (let k = 0; k < 3; k++) { light[k] += Math.max(0, Math.sin(el)) * Math.cos(el) * c[k]; look[k] += Math.cos(el) * c[k] / (1 + l / mid); }
  const pure = c => { const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; return c.map(v => l > 0 ? Math.max(0.05, v / l) : 1); };
  return t.userData.tint = { light: pure(light), look: pure(look) };
}
// 0%: kolor kratki znosi barwę światła, więc zostaje szara. 100%: kratka ma barwę otoczenia, wyżej mocniejszą. Jasność i cienie są te same.
const dusk = () => document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
let own = {}; // kolory kratki wybrane przez użytkownika; bez nich zależą od motywu
const gridColor = which => own[which] || (dusk() ? { light: '#6b6e72', dark: '#434649' } : { light: '#c6c8cb', dark: '#7f8388' })[which];
let zeroPick = 'mc'; // punkt obrysu z zerem skali: rząd (b tył, m środek, f przód) i kolumna (l, c, r)
function zeroAt() {
  const [row, col] = zeroPick; if (zeroPick === 'mc' || !model) return { x: 0, z: 0, sx: 1, sz: 1 };
  const b = boxOf(), c = b.getCenter(new THREE.Vector3());
  return { x: { l: b.min.x, c: c.x, r: b.max.x }[col], z: { b: b.min.z, m: c.z, f: b.max.z }[row], sx: col === 'r' ? -1 : 1, sz: row === 'b' ? -1 : 1, left: col === 'l', back: row === 'b' };
}
const spots = { bl: 'róg lewy tylny', bc: 'środek tyłu', br: 'róg prawy tylny', ml: 'środek lewego boku', mc: 'środek podstawy', mr: 'środek prawego boku', fl: 'róg lewy przedni', fc: 'środek przodu', fr: 'róg prawy przedni' };
$('f-zero').innerHTML = Object.entries(spots).map(([k, t]) => `<button type="button" data-z="${k}" aria-label="${t}" title="${t}"></button>`).join('');
$('f-zero').onclick = e => { const b = e.target.closest('button'); if (b) { zeroPick = b.dataset.z; applyScene(); changed(true); saveScene(); } };
function zeroUi() { // rzut podstawy z góry w proporcjach modelu
  if (model) { const s = boxOf().getSize(new THREE.Vector3()), k = Math.min(3, Math.max(1 / 1.3, s.x / (s.z || 1))), w = Math.min(220, 130 * k); $('f-zero').style.width = w + 'px'; $('f-zero').style.height = w / k + 'px'; }
  for (const b of $('f-zero').children) b.setAttribute('aria-pressed', b.dataset.z === zeroPick); $('zero-name').textContent = spots[zeroPick];
}
// Zanikanie brzegu. Podłoże zostaje wśród nieprzezroczystych, żeby było widać je przez szkło, a mieszanie z tłem włącza własny tryb blending.
const faded = () => [...Object.values(floorMats), ticks.material]; let fadeNow = -1, fadeMap = null;
function fadeFloor() {
  const f = $('ffade').value / 100; $('ffade-out').textContent = f ? $('ffade').value + '%' : 'brak'; $('l-fade').hidden = ['none', 'studio'].includes($('floor').value); if (f === fadeNow) return;
  fadeNow = f; fadeMap?.dispose(); fadeMap = f ? fadeTexture(f) : null;
  for (const m of faded()) { Object.assign(m, { alphaMap: fadeMap, blending: f ? THREE.CustomBlending : THREE.NormalBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor }); m.needsUpdate = true; }
  floor.renderOrder = 1; ticks.renderOrder = 2;
}
// Odbicie: jak mocno podłoże odbija, od zera do lustra. Matowość: jak bardzo to odbicie jest rozmyte.
// Pierwsze 10% to zwykły połysk farby, dalej powierzchnia robi się metaliczna; lustro jest jaśniejsze, ale wzór na nim zostaje.
function polish(m, color) {
  const t = $('frefl').value / 100, metal = Math.max(0, (t - 0.1) / 0.9), c = new THREE.Color(color);
  m.specularIntensity = Math.min(1, t * 10); m.metalness = metal; m.roughness = $('fmat').value / 100; m.color.multiplyScalar(1 + metal * (0.9 / Math.max(0.05, c.r, c.g, c.b) - 1));
}
function paintGrid() {
  fadeFloor();
  const kind = $('floor').value, on = kind === 'grid' || kind === 'scale'; $('f-more').hidden = !on; $('l-zero').hidden = kind !== 'scale'; ticks.visible = kind === 'scale' && !!model; if (!on) return;
  const k = $('ftint').value / 100, e = envs[litBy], light = gridColor('light'), dark = gridColor('dark'); $('ftint-out').textContent = k ? Math.round(k * 100) + '%' : 'brak';
  $('f-light').value = light; $('f-dark').value = dark; $('f-reset').hidden = !own.light && !own.dark;
  const mm = model?.mm || 10, mine = $('f-auto').checked ? 0 : Math.max(0, parseFloat($('f-step').value) || 0), { step, every } = stepFor(mm, mine), m = floorMats[kind], zero = zeroAt(), look = [step, step / mm, every, light, dark, zeroPick, zero.x.toFixed(4), zero.z.toFixed(4)].join(); // obie kratki mają te same oczka
  if (m.userData.look !== look) {
    m.userData.look = look; m.map?.dispose(); m.map = gridTexture(step / mm, every, light, dark, kind === 'scale', zero); m.needsUpdate = true;
    if (kind === 'scale') { const l = gridLabels(step / mm, every, step, zero); ticks.geometry.dispose(); ticks.geometry = l.geometry; ticks.userData.text = l.text; }
  }
  $('f-scale').textContent = 'Jedno oczko to ' + unitFor(step).text + '.' + (mine && step > mine * 1.01 ? ' Przy tak dużym modelu ' + unitFor(mine).text + ' zlałoby się w jedną plamę.' : '') + (model?.vague || ''); if (kind === 'scale') zeroUi();
  const c = [1, 1, 1]; if (e) { const t = tintOf(e); t.look.forEach((v, i) => { c[i] = v ** k / t.light[i]; }); const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; c.forEach((v, i) => { c[i] = v / l; }); }
  m.color.setRGB(...c); polish(m, light); ticks.material.color.set(dark).multiplyScalar(0.45); ticks.material.color.r *= c[0]; ticks.material.color.g *= c[1]; ticks.material.color.b *= c[2];
  ticks.material.roughness = m.roughness; ticks.material.specularIntensity = m.specularIntensity;
}
function saveScene() { try { localStorage.setItem('scena', JSON.stringify({ env: litBy, bg: $('bg').checked, floor: $('floor').value, turn: +$('turn').value, glow: +$('glow').value, ftint: +$('ftint').value, frefl: +$('frefl').value, fmat: +$('fmat').value, own, zero: zeroPick, step: $('f-step').value, stepAuto: $('f-auto').checked, ffade: +$('ffade').value, stColor: $('st-color').value, stLight: $('st-light').value, stPower: +$('st-power').value })); } catch { /* bez pamięci też działa */ } }
function recallScene() { // światło, tło i podłoże z poprzedniego razu
  let c = null; try { c = JSON.parse(localStorage.getItem('scena')); } catch { /* brak zapisanych ustawień */ }
  if (!c) return; const has = (id, v) => [...$(id).options].some(o => o.value === v);
  if (Math.abs(c.turn) <= 180) turnLight(c.turn);
  if (Math.abs(c.glow) <= 3) $('glow').value = c.glow;
  if (c.ftint >= 0) $('ftint').value = c.ftint; if (c.frefl >= 0) $('frefl').value = c.frefl; if (c.fmat >= 0) $('fmat').value = c.fmat;
  if (c.fgloss >= 0) { const t = c.fgloss / 100; $('frefl').value = 10 + 90 * THREE.MathUtils.smoothstep(t, 0.35, 1); $('fmat').value = 95 * (1 - t) ** 1.2; } // dawny jeden suwak
  if (c.stColor) $('st-color').value = c.stColor; if (c.stLight) $('st-light').value = c.stLight; if (c.stPower >= 0) $('st-power').value = c.stPower;
  if (c.ffade >= 0) $('ffade').value = c.ffade;
  if (+c.step > 0) $('f-step').value = c.step; $('f-auto').checked = c.stepAuto !== false; $('l-step').hidden = $('f-auto').checked;
  if (spots[c.zero]) zeroPick = c.zero;
  for (const w of ['light', 'dark']) if (/^#[0-9a-f]{6}$/i.test(c.own?.[w])) own[w] = c.own[w];
  $('bg').checked = !!c.bg; if (has('floor', c.floor)) $('floor').value = c.floor;
  if (has('env', c.env)) { $('env').value = c.env; if (rooms.includes(c.env)) pickEnv(); else litBy = c.env; }
}
async function pickEnv() {
  const kind = $('env').value;
  if (rooms.includes(kind) && !envs[kind]) {
    say('Wczytuję oświetlenie…');
    try { await loadRoom(kind); } catch (e) { console.warn(e); if ($('env').value === kind) { $('env').value = litBy; lightUi(); say('Nie udało się wczytać oświetlenia. Sprawdź internet i spróbuj jeszcze raz.'); } return; }
    if ($('env').value !== kind) return; // w międzyczasie wybrano inne
    say('');
  }
  litBy = kind; applyScene(); changed(); saveScene();
  for (const k of rooms) if (k !== kind && envs[k]) { envs[k].dispose(); delete envs[k]; } // w pamięci telefonu zostaje tylko używane wnętrze
}
function turnLight(deg) { // obraca otoczenie, odbicia, cienie i tło wokół pionowej osi
  const a = THREE.MathUtils.degToRad(deg); $('turn').value = deg; $('turn-out').textContent = Math.round(deg) + '°';
  scene.environmentRotation.y = scene.backgroundRotation.y = a;
}
// lista oświetleń z gotowymi podglądami na trzech kulkach (img/lights.jpg, wiersze w kolejności opcji)
function lightList() {
  const row = o => { const b = document.createElement('button'), i = document.createElement('i'); b.type = 'button'; b.className = 'light'; b.dataset.v = o.value; i.className = 'balls'; i.style.setProperty('--i', o.index); b.append(i, o.text); return b; };
  $('lights-list').append(...[...$('env').children].flatMap(c => c.tagName === 'OPTGROUP' ? [Object.assign(document.createElement('h3'), { textContent: c.label }), ...[...c.children].map(row)] : [row(c)]));
  $('env-open').onclick = () => { $('lights').showModal(); const b = $('lights').querySelector('[aria-pressed=true]'); b?.scrollIntoView({ block: 'center' }); b?.focus({ preventScroll: true }); };
  $('lights-x').onclick = () => $('lights').close(); $('lights').onclick = e => { if (e.target === $('lights')) $('lights').close(); };
  $('lights-list').onclick = e => { const b = e.target.closest('.light'); if (!b) return; $('env').value = b.dataset.v; $('lights').close(); lightUi(); $('env').onchange(); };
}
function lightUi() {
  const o = $('env').selectedOptions[0]; $('env-name').textContent = o.text; $('env-open').firstChild.style.setProperty('--i', o.index);
  for (const b of $('lights-list').querySelectorAll('.light')) b.setAttribute('aria-pressed', b.dataset.v === o.value);
}
function applyScene() {
  const kind = litBy;
  scene.environment = makeEnv(kind);
  const glow = 2 ** $('glow').value; $('glow-out').textContent = Math.round(glow * 100) + '%'; // suwak chodzi co dziesiątą część przysłony
  scene.backgroundIntensity = glow; scene.environmentIntensity = kind === 'studio' ? 0.62 : kind === 'day' ? 0.75 : { garaz: 0.55, sala: 0.8, softboxy: 1.5 }[kind] ?? 1; // światło z sufitu daje różną jasność podłoża
  scene.environmentIntensity *= glow;
  const stage = getComputedStyle($('stage')).backgroundColor;
  scene.background = $('bg').checked ? scene.environment : new THREE.Color(kind === 'dark' ? '#0c0d0f' : stage);
  paintGrid();
  floor.visible = !['none', 'studio'].includes($('floor').value); studio.visible = $('floor').value === 'studio'; $('f-studio').hidden = !studio.visible;
  $('frefl-out').textContent = { 0: 'brak', 100: 'lustro' }[$('frefl').value] || $('frefl').value + '%'; $('fmat-out').textContent = { 0: 'gładkie', 100: 'mat' }[$('fmat').value] || $('fmat').value + '%'; $('l-refl').hidden = $('l-mat').hidden = $('floor').value === 'none';
  studio.material.color.set($('st-color').value); polish(studio.material, $('st-color').value); studio.material.emissive.set($('st-light').value); studio.material.emissiveIntensity = 0.9 * ($('st-power').value / 100) ** 1.5 * glow; $('st-power-out').textContent = +$('st-power').value ? $('st-power').value + '%' : 'brak';
  if (floor.visible) floor.material = floorMats[$('floor').value];
}

/* ---------- materiały ---------- */
const presets = {
  orig: { label: 'Oryginalny', css: 'conic-gradient(#d8453b,#e8b23a,#3a9a5b,#3b76d8,#d8453b)' },
  glass: { label: 'Szkło', css: 'radial-gradient(circle at 30% 28%,#fff 0 9%,#ffffff55 12%,#bcd3dc55 60%,#6d8c99aa)', p: { color: '#ffffff', roughness: 0, metalness: 0, transmission: 1, ior: 1.5 } },
  frost: { label: 'Szkło mleczne', css: 'radial-gradient(circle at 35% 30%,#fff,#dbe5e8 55%,#a9bbc2)', p: { color: '#ffffff', roughness: 0.4, metalness: 0, transmission: 1, ior: 1.5 } },
  mirror: { label: 'Lustro', css: 'linear-gradient(#f4f6f8 0 44%,#4b4f55 48%,#c3c7cc 80%)', p: { color: '#f5f6f7', roughness: 0, metalness: 1 } },
  steel: { label: 'Stal', css: 'linear-gradient(115deg,#8b9096,#e6e8ea 45%,#83888e)', p: { color: '#b9bdc2', roughness: 0.3, metalness: 1 } },
  gold: { label: 'Złoto', css: 'linear-gradient(115deg,#a86f12,#ffe08a 45%,#b67a18)', p: { color: '#f2b84b', roughness: 0.14, metalness: 1 } },
  plastic: { label: 'Plastik', css: 'radial-gradient(circle at 32% 28%,#fff 0 6%,#3d7fd6 22%,#1d4f94)', keep: true, p: { roughness: 0.4, metalness: 0 } },
  lacquer: { label: 'Lakier', css: 'radial-gradient(circle at 32% 26%,#fff 0 11%,#c8251f 14%,#6d0f0c)', keep: true, p: { roughness: 0.55, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.02 } },
  rubber: { label: 'Guma', css: 'radial-gradient(circle at 35% 30%,#5a5d61,#26282b)', keep: true, p: { roughness: 0.95, metalness: 0 } }
};
$('mats').innerHTML = Object.entries(presets).map(([k, m]) => `<button data-m="${k}" aria-pressed="false"><i style="background:${m.css}"></i>${m.label}</button>`).join('');
const first = m => Array.isArray(m) ? m[0] : m;

function depthOf(mesh) { // grubość szkła w podglądzie, w jednostkach siatki
  const g = mesh.geometry; if (!g.boundingBox) g.computeBoundingBox();
  const s = g.boundingBox.getSize(new THREE.Vector3()); return Math.max(1e-6, Math.min(s.x, s.y, s.z) * 0.6 || Math.max(s.x, s.y, s.z) * 0.02);
}
function buildMat(mesh, set) {
  const def = presets[set.key], o = first(mesh.userData.orig), p = { ...def.p };
  if (def.keep) { if (o.color) p.color = o.color.clone(); if (o.map) p.map = o.map; if (o.vertexColors) p.vertexColors = true; }
  if (o.normalMap && !p.transmission) { p.normalMap = o.normalMap; p.normalScale = o.normalScale.clone(); }
  if (set.color) p.color = set.color; if (set.rough != null) p.roughness = set.rough; if (set.ior != null) p.ior = set.ior;
  if (p.transmission) p.thickness = depthOf(mesh); else p.side = o.side ?? THREE.FrontSide;
  p.flatShading = !!o.flatShading;
  return new THREE.MeshPhysicalMaterial(p);
}
function setMat(mesh, set) {
  if (mesh.userData.set) mesh.material.dispose();
  mesh.userData.set = set && set.key !== 'orig' ? set : null;
  mesh.material = mesh.userData.set ? buildMat(mesh, set) : mesh.userData.orig;
  mesh.castShadow = !first(mesh.material).transmission;
}
const byName = [[/mirror|lustr|spiegel/i, 'mirror'], [/glass|szk[lł]|szyb|glas\b|lens|soczew/i, 'glass'], [/chrom|inox|stainless/i, 'steel']];
const guess = s => (byName.find(([re]) => re.test(s)) || [])[1];

/* ---------- wczytywanie ---------- */
let model = null; // { kind, name, root, meshes, clips, bones, skeleton, mixer, undo, sel }
let loadId = 0;

async function stepObject(buf) {
  const get = async (p, how) => { const r = await fetch(here(p)); if (!r.ok) throw new Error('Nie udało się pobrać modułu STEP.'); return r[how](); };
  const [lib, own, wasm] = await Promise.all([get('lib/occt/occt-import-js.js', 'text'), get('step-worker.js', 'text'), get('lib/occt/occt-import-js.wasm', 'arrayBuffer')]);
  const url = URL.createObjectURL(new Blob([lib, '\n', own], { type: 'text/javascript' }));
  const w = new Worker(url);
  const r = await new Promise((ok, no) => { w.onmessage = e => ok(e.data); w.onerror = e => no(new Error(e.message || 'Moduł STEP nie wystartował.')); w.postMessage({ file: buf, wasm }, [wasm]); }).finally(() => { w.terminate(); URL.revokeObjectURL(url); });
  if (r.error) throw new Error(r.error);
  const mats = new Map();
  // OpenCascade oddaje kolory liniowo; przezroczystość odczytuje step-worker.js. Przezroczysta ściana bryły (thin) nie załamuje światła.
  const mat = (c, alpha = 1, thin = null) => {
    const clear = alpha < 0.9, k = (c ? c.join() : '') + (clear ? '|' + (thin ? 'ściana' : thickOf) : ''); if (mats.has(k)) return mats.get(k);
    const m = new THREE.MeshPhysicalMaterial({ color: c ? new THREE.Color().setRGB(...c) : '#b4b9bf', roughness: 0.42, metalness: 0.15, side: THREE.DoubleSide });
    if (clear) Object.assign(m, { roughness: 0.05, metalness: 0, transmission: 1, ior: 1.5, thickness: thin ? 0 : thickOf, side: thin ? THREE.DoubleSide : THREE.FrontSide }); mats.set(k, m); return m;
  };
  let thickOf = 0;
  const make = (m, label) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3)); g.setIndex(new THREE.BufferAttribute(m.idx, 1));
    if (m.nor) g.setAttribute('normal', new THREE.BufferAttribute(m.nor, 3)); else g.computeVertexNormals();
    thickOf = depthOf({ geometry: g }); let material = mat(m.color, m.alpha);
    if (m.faces?.some(f => f.color && (f.color.join() !== (m.color || []).join() || (f.alpha ?? 1) !== (m.alpha ?? 1)))) { // kolory pojedynczych ścian
      const list = []; let last = null;
      for (const f of m.faces) {
        const mm = f.color ? mat(f.color, f.alpha, true) : mat(m.color, m.alpha); let i = list.indexOf(mm); if (i < 0) i = list.push(mm) - 1;
        const s = f.first * 3, n = (f.last - f.first + 1) * 3;
        if (last && last.materialIndex === i && last.start + last.count === s) last.count += n; else { g.addGroup(s, n, i); last = g.groups.at(-1); }
      }
      material = list;
    }
    const o = new THREE.Mesh(g, material); o.name = m.name || label; return o;
  };
  const walk = n => { const g = new THREE.Group(); g.name = n.name; n.meshes.forEach(i => g.add(make(r.meshes[i], n.name))); n.children.forEach(c => g.add(walk(c))); return g; };
  return { root: walk(r.root), clips: [] };
}

const plainImages = manager => parser => { parser.textureLoader = new THREE.TextureLoader(manager); return { name: 'plain-images' }; };
let gltf;
async function glbObject(buf, extra) {
  const { checkGlb, finishGlb } = await import(here('gltf.js')), odd = checkGlb(buf);
  if (!gltf) {
    const [{ GLTFLoader }, { DRACOLoader }, { KTX2Loader }, { MeshoptDecoder }] = await Promise.all(['loaders/GLTFLoader.js', 'loaders/DRACOLoader.js', 'loaders/KTX2Loader.js', 'libs/meshopt_decoder.module.js'].map(p => import('three/addons/' + p)));
    gltf = new GLTFLoader(new THREE.LoadingManager()).setDRACOLoader(new DRACOLoader().setDecoderPath(here('lib/draco/'))).setKTX2Loader(new KTX2Loader().setTranscoderPath(here('lib/basis/')).detectSupport(renderer)).setMeshoptDecoder(MeshoptDecoder);
    gltf.register(plainImages(gltf.manager)); gltf.manager.setURLModifier(u => gltf.pack && !/^(blob|data):/.test(u) ? gltf.pack.manager.resolveURL(u) : u);
  }
  const pack = gltf.pack = await assets(extra), g = await gltf.parseAsync(buf, ''), found = await dress(g.scene, pack, false), hints = await finishGlb(g); pack.free(); gltf.pack = null;
  if (found.length) hints.push('Tekstury dopasowane po nazwie: ' + found.slice(0, 4).join(', ') + (found.length > 4 ? ' i inne' : '') + '.');
  if (odd.length) hints.unshift('Pominięte, nieznane rozszerzenia pliku: ' + odd.join(', ') + '.');
  return { root: g.scene, clips: g.animations, hints, missing: [...pack.missing] };
}

async function fbxObject(buf, extra) {
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const pack = await assets(extra), root = new FBXLoader(pack.manager).parse(buf, ''); await pack.wait();
  toPhysical(root); const found = await dress(root, pack, true); pack.free();
  return { root, clips: root.animations || [], missing: found.length ? [] : [...pack.missing], unit: root.userData.unitScaleFactor || 1 };
}

// FBX i 3MF opisują materiały po staremu (Phong); zamiana na fizyczne, żeby odbijały i załamywały światło
function toPhysical(root) {
  const cache = new Map();
  const conv = (m, mesh) => {
    if (m.isMeshStandardMaterial) return m;
    if (!cache.has(m)) {
      const p = { name: m.name, side: m.side, vertexColors: m.vertexColors, flatShading: m.flatShading, roughness: Math.min(1, Math.max(0.12, Math.sqrt(2 / ((m.shininess ?? 10) + 2)))), metalness: 0 };
      for (const k of ['color', 'map', 'normalMap', 'normalScale', 'bumpMap', 'bumpScale', 'aoMap', 'emissive', 'emissiveMap', 'emissiveIntensity', 'alphaMap', 'opacity', 'transparent', 'alphaTest']) if (m[k] != null) p[k] = m[k];
      if (m.opacity < 0.95 && !m.map && !m.alphaMap) Object.assign(p, { opacity: 1, transparent: false, transmission: 1, roughness: 0, ior: 1.5, side: THREE.FrontSide, thickness: depthOf(mesh) });
      cache.set(m, new THREE.MeshPhysicalMaterial(p));
    }
    return cache.get(m);
  };
  root.traverse(o => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(m => conv(m, o)) : conv(o.material, o); });
}

// wypisuje w konsoli, jaki materiał wczytał każdy obiekt 3MF; zwraca liczbę siatek z materiałem PBR
function list3mf(root) {
  let pbr = 0; const map = t => t && (t.image ? `mapa ${t.image.width}×${t.image.height}` : 'mapa niewczytana');
  root.traverse(o => {
    if (!o.isMesh) return;
    const m = o.material, g = o.parent, name = o.name || g?.name || 'bez nazwy', id = g?.userData.objectId, num = v => +v.toFixed(3);
    if (m.isMeshStandardMaterial) { pbr++; m.userData.pbr = true; }
    const color = m.map ? 'kolor z tekstury ' + map(m.map) : m.vertexColors ? 'kolory z grupy' : 'kolor #' + m.color.getHexString();
    const same = m.metalnessMap && m.metalnessMap === m.roughnessMap;
    const how = m.transmission ? `przezroczysty, współczynnik załamania ${num(m.ior)}, chropowatość ${num(m.roughness)}, pochłanianie ${(m.userData.perMetre || []).join(' ')} na metr`
      : !m.isMeshStandardMaterial ? 'bez danych PBR'
      : `PBR, metaliczność ${num(m.metalness)}${m.metalnessMap ? ` × ${map(m.metalnessMap)} (${same ? 'kanał niebieski' : 'osobna'})` : ''}, chropowatość ${num(m.roughness)}${m.roughnessMap ? ` × ${map(m.roughnessMap)} (${same ? 'kanał zielony' : 'osobna'})` : ''}`;
    console.info(`3MF: obiekt „${name}”${id ? ` (id ${id})` : ''}: materiał „${m.name || 'bez nazwy'}”, ${how}, ${color}`);
  });
  return pbr;
}

// Przezroczystość i maski w 3MF: przezroczysty kolor to szkło albo ciecz, kanał alfa tekstury wycina kształt, a zupełnie
// przezroczyste trójkąty służą tylko za tło i znikają.
function clear3mf(root, mm) {
  const all = []; root.updateMatrixWorld(true); root.traverse(o => { if (o.isMesh) all.push(o); });
  const box = o => new THREE.Box3().setFromObject(o), rgb = c => new THREE.Color().setStyle(c.slice(0, 7), THREE.SRGBColorSpace);
  for (const o of all) {
    const m = o.material; if (Array.isArray(m)) continue;
    if (m.opacity === 0 && !m.map && all.some(x => x !== o && x.parent)) { o.removeFromParent(); continue; }
    if (m.map && seeThrough(m.map.image)) { Object.assign(m, { transparent: true, alphaTest: 0.01 }); m.userData.mask = true; }
    else if (m.isMeshStandardMaterial && !m.transmission && !m.map && m.opacity < 0.9 && m.metalness < 0.5) { // bryła bez pustego wnętrza z inną częścią w środku to butelka zapisana bez grubości ścianki
      const b = box(o), s = b.getSize(new THREE.Vector3()), hollow = volumeOf(o) / (s.x * s.y * s.z) < 0.4, holds = all.some(x => x !== o && b.containsBox(box(x)));
      o.material = new THREE.MeshPhysicalMaterial({ name: m.name, color: m.color, roughness: m.roughness, metalness: 0, transmission: 1, ior: 1.5, thickness: !hollow && holds ? 0 : depthOf(o) });
    }
    const a = m.userData.perMetre, top = a && Math.max(...a), c = m.userData.display;
    if (top > 0 && c) { // pochłanianie tak słabe, że barwny płyn byłby jak woda: plik ma je w złej jednostce, więc barwa bierze się z koloru podglądu
      const s = box(o).getSize(new THREE.Vector3()).toArray().sort((x, y) => x - y)[1] * mm / 1000, k = rgb(c).toArray(), shown = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
      if (Math.exp(-top * s) > 0.9 && Math.max(...shown) - Math.min(...shown) > 40) { m.userData.perMetre = k.map(v => -Math.log(Math.min(0.99, Math.max(0.01, v))) / s); console.info(`3MF: „${m.name}”: pochłanianie w pliku jest prawie zerowe, barwa z koloru podglądu ${c}`); }
    }
  }
}
function seeThrough(img) { // czy tekstura ma przezroczyste miejsca
  if (!img?.width) return false; const k = document.createElement('canvas'), w = k.width = Math.min(256, img.width), h = k.height = Math.min(256, img.height), g = k.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data; for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true; return false;
}
function volumeOf(o) { // objętość bryły w jednostkach sceny
  const p = o.geometry.attributes.position, ix = o.geometry.index, n = ix ? ix.count : p.count, [a, b, c] = [0, 1, 2].map(() => new THREE.Vector3()); let v = 0;
  for (let i = 0; i < n; i += 3) { [a, b, c].forEach((x, j) => x.fromBufferAttribute(p, ix ? ix.getX(i + j) : i + j).applyMatrix4(o.matrixWorld)); v += a.dot(b.cross(c)) / 6; } return Math.abs(v);
}

async function mfObject(buf) {
  const [{ ThreeMFLoader }, { toCreasedNormals }, { unzipSync, strFromU8 }] = await Promise.all(['loaders/3MFLoader.js', 'utils/BufferGeometryUtils.js', 'libs/fflate.module.js'].map(p => import('three/addons/' + p)));
  const manager = new THREE.LoadingManager(); let waiting = false; manager.onStart = () => { waiting = true; };
  const done = new Promise(r => { manager.onLoad = r; });
  const root = new ThreeMFLoader(manager).parse(buf);
  if (waiting) await Promise.race([done, new Promise(r => setTimeout(r, 20000))]);
  // loader pomija jednostkę zapisaną w pliku, więc odczytujemy ją osobno
  const part = Object.values(unzipSync(new Uint8Array(buf), { filter: f => /^\/?3D\/[^/]+\.model$/i.test(f.name) }))[0];
  const unit = part && /<model[^>]*\sunit="(\w+)"/.exec(strFromU8(part.subarray(0, 4000)))?.[1];
  // 3MF nie zapisuje normalnych: gładkie łuki, ostre krawędzie
  const geos = new Map();
  root.traverse(o => {
    if (!o.isMesh) return;
    const g = o.geometry;
    if (!geos.has(g)) { const n = (g.index || g.attributes.position).count / 3; let k; if (n < 4e5) k = toCreasedNormals(g, 0.5); else { k = g.index ? g.toNonIndexed() : g; k.computeVertexNormals(); } geos.set(g, weld(k)); }
    o.geometry = geos.get(g); for (const m of [o.material].flat()) m.flatShading = false;
  });
  const mm = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 }[unit] || 1; clear3mf(root, mm);
  const pbr = list3mf(root); toPhysical(root);
  return { root, pbr, clips: [], unit: mm };
}

function demoObject() {
  const root = new THREE.Group();
  const add = (name, geo, x, z, color, k, extra) => { const h = (geo.computeBoundingBox(), -geo.boundingBox.min.y); const m = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ color, roughness: 0.5 })); m.name = name; m.position.set(x, h, z); if (k) m.userData.start = { key: k, ...extra }; root.add(m); return m; };
  add('Szklana kula', new THREE.SphereGeometry(0.5, 96, 64), -0.65, 0.55, '#ffffff', 'glass');
  add('Lustrzana kula', new THREE.SphereGeometry(0.62, 96, 64), 0.6, -0.1, '#ffffff', 'mirror');
  add('Zielone szkło', new THREE.CylinderGeometry(0.22, 0.22, 0.8, 64), 0.35, 1.0, '#8fd6b0', 'glass', { color: '#a9e6c6' });
  add('Złoty węzeł', new THREE.TorusKnotGeometry(0.3, 0.1, 220, 32), -1.45, -0.35, '#f2b84b', 'gold');
  add('Lakierowany sześcian', new THREE.BoxGeometry(0.6, 0.6, 0.6), -0.55, -0.85, '#c8251f', 'lacquer').rotation.y = 0.5;
  add('Mleczne szkło', new THREE.BoxGeometry(0.42, 0.7, 0.42), 1.45, 0.75, '#ffffff', 'frost').rotation.y = -0.4;
  return { root, clips: [] };
}

function clear() {
  if (!model) return;
  gizmo.detach(); model.mixer?.stopAllAction(); if (model.skeleton) { scene.remove(model.skeleton); model.skeleton.dispose(); }
  const tex = new Set();
  model.root.traverse(o => {
    if (o.isMesh || o.isLine) { o.geometry.dispose(); for (const m of [o.material, o.userData.orig].flat()) if (m) { for (const v of Object.values(m)) if (v?.isTexture) tex.add(v); m.dispose(); } }
  });
  tex.forEach(t => t.dispose()); holder.clear(); model = null; focus = null;
}

// keep: { file } plik użytkownika, { ex } przykład, { slot, layout } powrót do zapisanej sceny; bez keep scena nie jest zapamiętywana
// Skany mają tekstury 8192 na 8192, a jedna zajmuje na karcie ponad 350 MB. Zmniejsza je, gdy razem nie mieszczą się w budżecie.
function slim(meshes) {
  const all = new Map(); for (const o of meshes) for (const m of [o.material].flat()) for (const t of Object.values(m)) if (t?.isTexture && !t.isCompressedTexture && !t.isDataTexture && t.image?.width) (all.get(t.source) || all.set(t.source, new Set()).get(t.source)).add(t);
  const size = most => [...all.keys()].reduce((s, q) => { const { width: w, height: h } = q.data, k = Math.min(1, most / Math.max(w, h)); return s + w * h * k * k * 5.34; }, 0);
  let most = Math.min(phone ? 4096 : 8192, renderer.capabilities.maxTextureSize); while (most > 1024 && size(most) > (phone ? 400e6 : 1000e6)) most /= 2;
  for (const [q, set] of all) {
    const d = q.data, k = most / Math.max(d.width, d.height);
    if (k < 1) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(d.width * k)); c.height = Math.max(1, Math.round(d.height * k)); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(d, 0, 0, c.width, c.height); q.data = c; if (d instanceof HTMLImageElement) q.full = d; /* spakowany oryginał zostaje dla renderu, sharp.js */ else d.close?.(); q.needsUpdate = true; }
    for (const t of set) { if (Math.max(q.data.width, q.data.height) > 1024 && t.minFilter === THREE.LinearFilter) { t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; } if (k < 1) t.needsUpdate = true; } // bez mniejszych kopii gęsta tekstura migocze z daleka
  }
}
async function load(kind, name, read, extra = [], keep = null) {
  const id = ++loadId; say(kind === 'step' ? 'Przeliczam bryły STEP na siatkę. Duże złożenia mogą potrwać kilka minut…' : 'Wczytuję ' + name + '…');
  await tick();
  try {
    const buf = read ? await read() : null;
    const got = await { step: stepObject, glb: b => glbObject(b, extra), obj: async b => { const got = await (await import(here('obj.js'))).readObj(b, extra); got.root.traverse(o => { if (o.isMesh) for (const m of [o.material].flat()) if (m.userData.clear) m.thickness = depthOf(o); }); return got; }, fbx: b => fbxObject(b, extra), '3mf': mfObject, demo: demoObject }[kind](buf);
    if (id !== loadId) return;
    const meshes = []; got.root.traverse(o => { if (o.isMesh) meshes.push(o); });
    if (!meshes.length) throw new Error('W pliku nie ma żadnej siatki do pokazania.');
    slim(meshes);
    clear(); say('');
    slot = null; show(kind, name, got, meshes);
    if (keep?.slot) { try { if (keep.layout) arrange(keep.layout); } catch (e) { console.warn(e); } slot = keep.slot; ownUi(); } else if (keep) remember(kind, name, buf, extra, keep.ex); else ownUi();
    return true;
  } catch (e) {
    console.error(e); if (id !== loadId) return;
    say('Nie udało się otworzyć „' + name + '”. ' + (e.message || e)); if (!model) $('name').textContent = 'Brak modelu';
  }
}

// render czyta kolory wierzchołków tylko jako cztery liczby zmiennoprzecinkowe; inne zapisy wychodziły czarne
function wideColors(g) {
  const c = g.attributes.color; if (!c || (c.itemSize === 4 && c.array instanceof Float32Array && !c.isInterleavedBufferAttribute)) return;
  const d = new Float32Array(c.count * 4);
  for (let i = 0; i < c.count; i++) { d[i * 4] = c.getX(i); d[i * 4 + 1] = c.getY(i); d[i * 4 + 2] = c.getZ(i); d[i * 4 + 3] = c.itemSize > 3 ? c.getW(i) : 1; }
  g.setAttribute('color', new THREE.BufferAttribute(d, 4));
}

function show(kind, name, got, meshes) {
  $('others-box').hidden = true;
  const bones = new Set(); let tris = 0, guessed = 0;
  got.root.traverse(o => { if (o.isBone) bones.add(o); });
  for (const m of meshes) {
    tris += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3 * (m.isInstancedMesh ? m.count : 1);
    wideColors(m.geometry);
    m.receiveShadow = true; m.castShadow = !first(m.material).transmission && !first(m.material).userData.mask; m.userData.orig = m.material; m.userData.set = null;
    if (m.isSkinnedMesh) m.frustumCulled = false;
    for (const x of [m.material].flat()) if (x.userData.perMetre) x.thickness = depthOf(m);
    let k = m.userData.start?.key;
    if ((kind === 'step' && ![m.material].flat().some(x => x.transmission)) || ((kind === 'fbx' || kind === '3mf' || kind === 'obj') && !first(m.material).transmission && !first(m.material).map && !first(m.material).userData.pbr)) { k = guess([m.name, m.parent?.name, ...[m.material].flat().map(x => x.name)].join(' ')); if (k) guessed++; }
    if (k) setMat(m, m.userData.start || { key: k });
  }
  holder.scale.setScalar(1); holder.position.set(0, 0, 0); pivot.position.set(0, 0, 0); pivot.rotation.set(0, 0, 0);
  holder.add(got.root); pivot.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(got.root), size = box.getSize(new THREE.Vector3()), s = 2 / (Math.max(size.x, size.y, size.z) || 1);
  holder.scale.setScalar(s); holder.position.copy(box.getCenter(new THREE.Vector3())).multiplyScalar(-s);
  model = { tris, kind, name, root: got.root, meshes, clips: got.clips, bones: bones.size, undo: [], turns: [], sel: null, base: kind === 'step' || kind === '3mf' ? -Math.PI / 2 : 0, playing: false };
  pivot.rotation.x = model.base; // STEP i 3MF mają zwykle oś Z do góry

  if (bones.size) { const k = new THREE.SkeletonHelper(got.root); k.material.depthTest = false; k.visible = false; scene.add(k); model.skeleton = k; }
  if (got.clips.length) { model.mixer = new THREE.AnimationMixer(got.root); model.mixer.addEventListener('finished', () => { model.playing = false; animUi(); }); }

  const f = n => n.toLocaleString('pl-PL', { maximumFractionDigits: n < 10 ? 2 : n < 100 ? 1 : 0 });
  const most = Math.max(size.x, size.y, size.z), k = kind === 'glb' ? 100 : kind === 'obj' ? (most < 5 ? 100 : 0.1) : got.unit || 1, u = kind === 'step' || kind === '3mf' ? 'mm' : 'cm';
  model.mm = k * (u === 'cm' ? 10 : 1) / s; // ile milimetrów ma jednostka sceny
  // barwa szkła i cieczy z 3MF: pochłanianie na metr przeliczone na jednostki sceny
  for (const m of new Set(meshes.flatMap(o => o.userData.orig))) { const a = m.userData.perMetre, top = a && Math.max(...a); if (top > 0) { m.attenuationDistance = 1000 / top / model.mm; m.attenuationColor.setRGB(...a.map(v => Math.exp(-v / top))); } }
  model.vague = kind === 'demo' ? ' W przykładzie skala jest umowna.' : kind === 'fbx' && !got.root.userData.unitScaleFactor ? ' Plik nie podaje jednostki, więc przyjmuję centymetry.' : kind === 'glb' ? ' Przyjmuję metry, bo tak zapisuje GLB.' : kind === 'obj' ? ' OBJ nie podaje jednostki, więc przyjmuję ' + (most < 5 ? 'metry' : 'milimetry') + '.' : '';
  $('name').textContent = name; paintGrid();
  $('info').textContent = [kind !== 'demo' && [size.x, size.y, size.z].map(v => f(v * k)).join(' × ') + ' ' + u, 'elementy: ' + meshes.length, 'trójkąty: ' + f(Math.round(tris)), bones.size && 'kości: ' + bones.size, got.clips.length && 'animacje: ' + got.clips.length].filter(Boolean).join(', ');
  // GLB podaje pochłanianie szkła i zasięg lamp w metrach, a model jest pomniejszony lub powiększony do wielkości sceny
  if (kind === 'glb') { for (const m of new Set(meshes.flatMap(o => o.userData.orig))) if (Number.isFinite(m.attenuationDistance)) m.attenuationDistance *= s; got.root.traverse(o => { if (o.isPointLight || o.isSpotLight) { o.intensity *= s * s; o.distance *= s; } }); }
  const notes = [...(got.hints || [])];
  if (bones.size && !got.clips.length) notes.push('Postać ma szkielet, ale w pliku nie ma zapisanej animacji.');
  if (guessed) notes.push('Szkło, lustro lub stal rozpoznane po nazwie: ' + guessed + '. Możesz to zmienić niżej.');
  else if (got.pbr) notes.push((meshes.some(m => first(m.material).userData.perMetre) ? 'Szkło i ciecze' : 'Metaliczność i chropowatość') + ' wczytane z pliku.');
  else if (kind === 'step' || kind === '3mf') notes.push((kind === 'step' ? 'STEP' : '3MF') + ' zapisuje kolory, ale nie to, co jest szkłem, a co lustrem. Kliknij część i wybierz materiał.');
  if (got.missing?.length) notes.push('Brakuje tekstur: ' + got.missing.slice(0, 5).join(', ') + (got.missing.length > 5 ? ' i innych' : '') + '. Zaznacz je razem z modelem przy otwieraniu albo spakuj wszystko do jednego ZIP.');
  $('note').textContent = notes.join(' '); $('note').hidden = !notes.length;

  $('edges').checked = kind === 'step' && tris < 6e5; $('wire').checked = $('gizmo').checked = $('bones').checked = false; $('find').value = '';
  $('l-bones').hidden = !bones.size; 
  drawEdges(); settle(true); clipUi(); resize(); look('iso'); select(null); drawParts(); turnUi(); changed(true);
}

/* ---------- ustawienie modelu i kamery ---------- */
const fresh = m => { if (m.isSkinnedMesh) { m.skeleton.update(); m.computeBoundingBox(); } }; // obrys w bieżącej pozie
const boxOf = () => { pivot.updateMatrixWorld(true); model.meshes.forEach(fresh); const b = new THREE.Box3(); for (const m of model.meshes) if (m.visible) b.union(new THREE.Box3().setFromObject(m, m.geometry.attributes.position.count < 2e5 && !m.isSkinnedMesh)); return b.isEmpty() ? new THREE.Box3().setFromObject(pivot) : b; };
function settle() { // postaw model na podłożu
  if (!model) return; pivot.position.y -= boxOf().min.y; pivot.updateMatrixWorld(true); marker(); if (['grid', 'scale'].includes($('floor').value)) applyScene(); changed(true);
}

/* obracanie obiektu: cofanie i grawitacja (gravity.js) */
function turnUi() { $('rback').disabled = !model?.turns.length; }
function keepTurn() { if (!model) return; falling++; model.turns.push({ q: pivot.quaternion.clone(), p: pivot.position.clone(), t: performance.now() }); if (model.turns.length > 50) model.turns.shift(); turnUi(); }
function backTurn() { const u = model?.turns.pop(); if (!u) return; falling++; pivot.quaternion.copy(u.q); pivot.position.copy(u.p); settle(); turnUi(); if (framed) look(); }
let falling = 0; // numer ostatniego obrotu; nowy obrót przerywa spadanie po poprzednim
async function turned(aim, only) { // po obrocie: postaw na podłodze albo pozwól opaść; only: samo włączenie grawitacji
  const id = falling, m = model; settle(); if (aim && !$('fall').checked) look(); if (!$('fall').checked) return;
  try {
    const { weigh, shell, tumble } = await import('./gravity.js'); if (id !== falling || m !== model) return; pivot.updateMatrixWorld(true); m.meshes.forEach(fresh);
    const w = weigh(m.meshes.filter(x => x.visible), pivot.matrixWorld.clone().invert()), hull = w && shell(w.points); if (!w) return;
    const steps = tumble(hull, w.center, new THREE.Vector3(0, -1, 0).applyQuaternion(pivot.quaternion.clone().invert())); if (only && !steps.length) { m.turns.pop(); turnUi(); }
    const q = [pivot.quaternion.clone()], down = new THREE.Vector3(0, -1, 0); for (const d of steps) { const was = q.at(-1); q.push(new THREE.Quaternion().setFromUnitVectors(d.clone().applyQuaternion(was), down).multiply(was)); }
    // spada coraz szybciej, jak ciało obracające się wokół podparcia
    const far = [0]; for (let i = 1; i < q.length; i++) far.push(far[i - 1] + q[i].angleTo(q[i - 1])); const all = far.at(-1), time = 250 + 350 * Math.sqrt(all), start = performance.now(), p = new THREE.Vector3();
    while (all > 1e-3) {
      const s = Math.min(1, (performance.now() - start) / time), at = all * s * s; let i = 1; while (i < q.length - 1 && far[i] < at) i++;
      pivot.quaternion.slerpQuaternions(q[i - 1], q[i], Math.min(1, Math.max(0, (at - far[i - 1]) / (far[i] - far[i - 1] || 1)))); let low = Infinity; for (const x of hull) low = Math.min(low, p.copy(x).applyQuaternion(pivot.quaternion).y); pivot.position.y = -low; touch();
      if (s >= 1) break; await new Promise(requestAnimationFrame); if (id !== falling || m !== model) return;
    }
  } catch (e) { console.warn(e); }
  settle(); if (aim) look();
}
const dirs = { iso: [0.75, 0.5, 1], front: [0, 0.02, 1], side: [1, 0.02, 0], top: [0, 1, 0.001] };
let framed = false; // kadr dobrany automatycznie, dopóki użytkownik go nie ruszy
orbit.addEventListener('start', () => { framed = false; });
orbit.addEventListener('end', () => { if (rendering && studio.visible) changed(true); }); // tło obraca się za kamerą, więc render musi wczytać je w nowym miejscu
function look(v) {
  if (!model) return;
  const b = boxOf(), size = b.getSize(new THREE.Vector3()), r = size.length() / 2, dir = (v ? new THREE.Vector3(...dirs[v]) : camera.position.clone().sub(orbit.target)).normalize();
  const bar = rendering || $('anim').hidden || $('s-ratio').value !== 'view' ? 0 : ($('anim').offsetHeight + 16) / $('stage').clientHeight; // miejsce zajęte przez pasek animacji
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize(), up = new THREE.Vector3().crossVectors(dir, right);
  const tv = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), th = tv * camera.aspect, p = new THREE.Vector3(); let far = 0;
  for (let i = 0; i < 8; i++) { // odległość, z której mieszczą się wszystkie rogi obrysu
    p.set(i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5).multiply(size);
    far = Math.max(far, p.dot(dir) + Math.max(Math.abs(p.dot(right)) / (th * 0.88), Math.abs(p.dot(up)) / (tv * (0.86 - bar))));
  }
  b.getCenter(orbit.target); orbit.target.addScaledVector(up, -bar * tv * far); camera.position.copy(orbit.target).addScaledVector(dir, far);
  camera.near = r / 100; camera.far = r * 60; camera.updateProjectionMatrix(); orbit.update(); framed = true; touch(); tracerCamera();
}

/* ---------- krawędzie i zaznaczenie ---------- */
const edgeMat = new THREE.LineBasicMaterial({ color: '#15171a', transparent: true, opacity: 0.55 });
function drawEdges() {
  const on = $('edges').checked;
  for (const m of model.meshes) {
    if (m.isSkinnedMesh || m.isInstancedMesh) continue;
    if (on && !m.userData.edge) { const l = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 28), edgeMat); l.raycast = () => {}; m.add(l); m.userData.edge = l; }
    if (m.userData.edge) m.userData.edge.visible = on;
  }
  touch();
}
const mark = new THREE.Box3Helper(new THREE.Box3(), '#ff4f00'); mark.visible = false; scene.add(mark);
function marker() { mark.visible = !!model?.sel && !rendering; if (mark.visible) { if (model.sel.geometry.attributes.position.count < 5e4) fresh(model.sel); mark.box.setFromObject(model.sel); } }

function select(m) {
  model.sel = m; marker();
  $('target').textContent = m ? 'Zaznaczono: ' + label(m) : 'Kliknij element na modelu albo na liście.';
  if (!m && model.meshes.length === 1) { select(model.meshes[0]); mark.visible = false; return; }
  for (const li of $('parts').children) li.firstChild.setAttribute('aria-pressed', model.meshes[li.dataset.i] === m);
  matUi(); touch();
}
const label = m => m.name || m.parent?.name || 'Element ' + (model.meshes.indexOf(m) + 1);
function targets() {
  const s = $('scope').value; if (s === 'all') return model.meshes; if (!model.sel) return [];
  return s === 'one' ? [model.sel] : model.meshes.filter(m => first(m.userData.orig) === first(model.sel.userData.orig));
}
function matUi() {
  const t = targets()[0], set = t?.userData.set, key_ = t ? set?.key || 'orig' : '';
  for (const b of $('mats').children) { b.disabled = !t; b.setAttribute('aria-pressed', b.dataset.m === key_); }
  const m = set && t.material;
  $('f-color').hidden = $('f-rough').hidden = !m; $('f-ior').hidden = !m?.transmission;
  if (m) { $('color').value = '#' + m.color.getHexString(); $('rough').value = m.roughness; $('ior').value = m.ior; }
  $('undo').disabled = !model.undo.length;
}
function assign(fn, merge) {
  const list = targets(); if (!list.length) return;
  const last = model.undo.at(-1);
  if (!(merge && last?.merge === merge)) { model.undo.push({ t: performance.now(), merge, was: list.map(m => [m, m.userData.set]) }); if (model.undo.length > 50) model.undo.shift(); }
  for (const m of list) { const s = fn(m.userData.set); if (s !== undefined) setMat(m, s); }
  wire(); matUi(); changed(true);
}
function undo() { const u = model?.undo.pop(); if (!u) return; for (const [m, s] of u.was) setMat(m, s); wire(); matUi(); changed(true); }
function wire() { const on = $('wire').checked; for (const m of model.meshes) for (const x of [m.material].flat()) x.wireframe = on; touch(); }

function drawParts() {
  const q = $('find').value.trim().toLowerCase(), hit = model.meshes.map((m, i) => [m, i]).filter(([m]) => label(m).toLowerCase().includes(q));
  $('parts').replaceChildren(...hit.slice(0, 300).map(([m, i]) => {
    const li = document.createElement('li'), a = document.createElement('button'), b = document.createElement('button');
    li.dataset.i = i; li.className = m.visible ? '' : 'off'; a.textContent = a.title = label(m); a.setAttribute('aria-pressed', m === model.sel); b.textContent = m.visible ? 'Ukryj' : 'Pokaż'; li.append(a, b); return li;
  }));
  $('more').textContent = hit.length > 300 ? 'Pokazuję 300 z ' + hit.length + '. Zawęź wyszukiwaniem.' : hit.length ? '' : 'Nic nie pasuje.';
  $('showall').hidden = model.meshes.every(m => m.visible);
}

/* ---------- animacja ---------- */
function clipUi() {
  $('clip').replaceChildren(...[...model.clips.map((c, i) => new Option((c.name || 'Animacja ' + (i + 1)).split('|').pop(), i)), new Option('Poza wyjściowa', -1)]);
  if (model.clips.length) startClip(0); animUi();
}
function startClip(i) {
  const old = model.action; model.action = null;
  if (i < 0) { model.mixer.stopAllAction(); model.playing = false; }
  else {
    const a = model.mixer.clipAction(model.clips[i]); a.reset(); a.setLoop($('loop').checked ? THREE.LoopRepeat : THREE.LoopOnce, Infinity); a.clampWhenFinished = true; a.play();
    if (old && old !== a) { if (rendering) old.stop(); else old.crossFadeTo(a, 0.25); }
    model.action = a; model.playing = !rendering; if (rendering || !old) model.mixer.update(0); // od razu właściwa poza, więc i właściwy kadr
  }
  $('clip').value = i; animUi(); changed(true);
}
function animUi() {
  const has = !!model?.clips.length; $('anim').hidden = !has || (rendering && !has); if (!has) return;
  $('play').textContent = model.playing ? 'Pauza' : 'Odtwórz'; $('seek').disabled = !model.action; timeUi();
}
function timeUi() {
  const a = model.action, d = a?.getClip().duration || 0, t = a?.time || 0, n = x => x.toFixed(1).replace('.', ',');
  $('time').textContent = n(t) + ' / ' + n(d) + ' s'; if (document.activeElement !== $('seek') || model.playing) $('seek').value = d ? t / d : 0;
}
function togglePlay() {
  if (!model?.clips.length) return; if (!model.action) return startClip(0); // z pozy wyjściowej rusza pierwsza animacja
  if (rendering) setMode(false);
  model.playing = !model.playing; const a = model.action; if (model.playing && !a.isRunning()) { a.reset(); a.play(); }
  animUi(); touch();
}

/* ---------- render: śledzenie promieni ---------- */
let sharp = null, sharpTimer = 0, builds = 0, parts = null, rendering = false, tracer = null, denoiser = null, noise = null, probe = null, broken = '', timer = 0, ready = false, modeId = 0;
const quality = [{ n: 12, b: 4 }, { n: 50, b: 7 }, { n: 250, b: 12 }];
const phone = matchMedia('(pointer: coarse)').matches, maxSide = Math.min(4096, renderer.capabilities.maxTextureSize);
const cfg = { tex: 'all', texel: 2048, w: 1280, h: 720, n: 50, b: 7, smooth: phone, level: 0, block: 16, tile: 0, order: 'mid', split: phone ? 544 : 448 }; // ostatnio zatwierdzone ustawienia renderu; split: największy bok części, na które dzieli się cały obraz, wielokrotność 64 poniżej 500 px
const bigTile = phone ? 544 : 2000; // największy bok w polu „Bok kafelka”

/* okno ustawień */
const num = (id, lo, hi, def) => { const v = parseFloat($(id).value.replace(',', '.')); return Number.isFinite(v) && v > 0 ? Math.min(hi, Math.max(lo, v)) : def; };
const fields = ['s-ratio', 's-rw', 's-rh', 's-long', 's-q', 's-n', 's-b'];
// prawdziwe piksele ekranu; przeglądarka podaje rozmiar zaokrąglony, więc krótszy bok dociągamy do typowych szerokości
function screenPx() {
  const px = [screen.width, screen.height].map(v => { const p = Math.round(v * devicePixelRatio), t = [720, 1080, 1170, 1179, 1206, 1220, 1260, 1290, 1320, 1344, 1440, 1600, 2160].find(x => Math.abs(x - p) <= 2); return t || p - p % 2; });
  const k = Math.min(1, maxSide / Math.max(...px)); return px.map(v => Math.round(v * k));
}
const onScreen = () => $('s-ratio').value === 'screen' && +$('s-long').value === Math.max(...screenPx());
let viewAspect = 1; // proporcje całego okna podglądu
function ratio() {
  const r = $('s-ratio').value, [a, b] = r === 'view' ? [viewAspect, 1] : r === 'screen' ? screenPx() : r === 'own' ? [num('s-rw', 0.01, 1e4, 1), num('s-rh', 0.01, 1e4, 1)] : r.split(':').map(Number);
  return Math.min(10, Math.max(0.1, a / b));
}
function sizeOf() {
  if (onScreen()) return screenPx();
  const k = ratio(), long = Math.round(num('s-long', 64, maxSide, 960));
  return k >= 1 ? [long, Math.max(1, Math.round(long / k))] : [Math.max(1, Math.round(long * k)), long];
}
$('s-sizes').innerHTML = '<button type="button" data-l="screen"></button>' + [720, 1080, 1920, 2560, 3840].filter(v => v <= maxSide).map(v => `<button type="button" data-l="${v}">${v}</button>`).join('');
function setupUi(e) {
  if (e?.target.id === 's-q' && $('s-q').value !== 'own') { const q = quality[$('s-q').value]; $('s-n').value = q.n; $('s-b').value = q.b; }
  if (e?.target.id === 's-n' || e?.target.id === 's-b') { const i = quality.findIndex(q => q.n === +$('s-n').value && q.b === +$('s-b').value); $('s-q').value = i < 0 ? 'own' : i; }
  $('s-smooth').disabled = $('s-turbo').checked; $('s-tile-more').hidden = !$('s-tile').checked; { const v = tileOf(); $('s-tnote').textContent = !$('s-tsize').value || v === +$('s-tsize').value ? '' : 'Użyję ' + v + ' px: ' + (+$('s-tsize').value > bigTile ? 'to największy bok na tym urządzeniu.' : v <= 32 || !$('s-noise').checked ? 'to najmniejszy możliwy bok.' : 'to wielokrotność kafelka pomiaru szumu.'); } $('s-inf').disabled = $('s-tile').checked && !$('s-noise').checked; $('s-n').disabled = $('s-inf').checked && !$('s-inf').disabled; $('s-noise-more').hidden = !$('s-noise').checked; $('s-kill').textContent = rendering ? 'Test przerwie trwający render.' : '';
  if (e?.target.id === 's-tex' && $('s-tex').value === 'view' && $('s-texel').value === '2048') $('s-texel').value = 'full';
  $('s-texnote').textContent = texNote();
  $('s-own').hidden = $('s-ratio').value !== 'own';
  const [w, h] = sizeOf(), long = +$('s-long').value;
  $('s-size').textContent = w + ' × ' + h + ' px';
  $('s-from').textContent = 'Proporcje: ' + ($('s-ratio').value === 'own' ? $('s-rw').value + ':' + $('s-rh').value : $('s-ratio').selectedOptions[0].text) + '. Zmienisz je w zakładce Kamera.';
  $('s-warn').textContent = long > maxSide ? 'Najdłuższy możliwy bok to ' + maxSide + ' px.' : long < 64 ? 'Najkrótszy możliwy dłuższy bok to 64 px.' : phone && w * h > 3e6 ? 'To dużo jak na telefon. Policzy się w częściach, ale długo.' : '';
  for (const b of $('s-sizes').children) b.setAttribute('aria-pressed', b.dataset.l === 'screen' ? onScreen() : +b.dataset.l === long && !onScreen());
  $('s-sizes').firstChild.textContent = (phone ? 'Ekran telefonu ' : 'Ekran ') + screenPx().join(' × ');
  try { localStorage.setItem('render', JSON.stringify([...fields.map(f => $(f).value), $('s-clean').checked, $('s-inf').checked, $('s-smooth').checked, +$('pick-r').dataset.own || 0 /* bok kwadratu do testu szumu */, +$('s-bloom').value, +$('s-bsize').value, 2, +$('s-bedge').value, $('s-noise').checked, $('s-level').value, $('s-block').value, $('s-turbo').checked, $('s-tile').checked, $('s-tsize').value, $('s-order').value, $('s-tex').value, $('s-texel').value])); } catch { /* bez pamięci przeglądarki też działa */ }
}
{
  let old = null; try { old = JSON.parse(localStorage.getItem('render')); } catch { /* brak zapisanych ustawień */ }
  try { if (old && !localStorage.getItem('kadr') && old[0] === 'screen') old[0] = 'view'; } catch { /* jw. */ } // dawna wartość domyślna
  try { localStorage.setItem('kadr', 1); } catch { /* bez pamięci też działa */ }
  const start = ['1:1', '5', '4', 1080, '2', 250, 12]; // ustawienia domyślne, wybrane na telefonie
  fields.forEach((f, i) => { $(f).value = old?.[i] || start[i]; if (!$(f).value) $(f).value = start[i]; });
  $('s-smooth').checked = old?.[fields.length + 2] ?? false; setBloom(old ? old[fields.length + 4] || 0 : 46); setBloom(old?.[fields.length + 5] || (old ? 30 : 69), 'bsize'); setBloom(old?.[fields.length + 7] ?? (old ? 50 : 78), 'bedge');
  if (old?.[fields.length + 3] >= 32) $('pick-r').dataset.own = old[fields.length + 3];
  if (old) { $('s-clean').checked = old[fields.length] !== false; $('s-inf').checked = old[fields.length + 1] === true; $('s-noise').checked = old[fields.length + 8] === true; if (old[fields.length + 9] > 0) $('s-level').value = old[fields.length + 9]; if ([8, 16, 32, 64].includes(+old[fields.length + 10])) $('s-block').value = old[fields.length + 10]; }
  else { $('s-noise').checked = true; $('s-level').value = 1.7; $('s-block').value = 64; $('s-tsize').value = 64; $('s-order').value = 'down'; }
  $('s-turbo').checked = $('turbo').checked = old ? old[fields.length + 11] === true : true;
  $('s-tile').checked = old?.[fields.length + 12] === true; if (+old?.[fields.length + 13] > 0) $('s-tsize').value = old[fields.length + 13]; if ([...$('s-order').options].some(o => o.value === old?.[fields.length + 14])) $('s-order').value = old[fields.length + 14];
  $('s-tex').value = old?.[fields.length + 15] === 'view' ? 'view' : 'all'; $('s-texel').value = ['2048', '4096', 'full'].includes(old?.[fields.length + 16]) ? old[fields.length + 16] : phone ? '2048' : '4096';
  setupUi();
}
let resume = false;
function setBloom(v, name = 'bloom') { for (const i of [name, 's-' + name]) { $(i).value = v; $(i + '-out').textContent = $(i).value + '%'; } $('bloom-more').hidden = $('s-bloom-more').hidden = !+$('bloom').value; }
function setTurbo(on) { cfg.turbo = $('turbo').checked = $('s-turbo').checked = on; }
$('turbo').onchange = e => { setTurbo(e.target.checked); setupUi(); };
function openSetup() { if (!model) return; resume = rendering && !stopped; if (resume) stop(true); $('s-clean').checked = rendering ? $('clean').checked : $('s-clean').checked; setupUi(); $('setup').showModal(); $('s-ok').focus(); }
$('setup').addEventListener('close', () => { if (resume && rendering && stopped) stop(false); resume = false; });
$('setup-f').addEventListener('input', setupUi);
for (const f of ['s-ratio', 's-rw', 's-rh']) $(f).addEventListener('input', () => { setupUi(); resize(); });
$('s-sizes').onclick = e => { const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.l === 'screen') { $('s-ratio').value = 'screen'; $('s-long').value = Math.max(...screenPx()); } else $('s-long').value = b.dataset.l;
  setupUi(); resize(); };
$('s-cancel').onclick = () => $('setup').close();
// Bok kafelka w pikselach obrazu. Przy liczeniu do poziomu szumu musi się w nim mieścić całkowita liczba kafelków pomiaru.
function tileOf() { const s = $('s-noise').checked ? +$('s-block').value : 1, low = Math.max(32, s), top = Math.floor(bigTile / s) * s; return Math.min(top, Math.max(low, Math.round(num('s-tsize', 1, 1e5, 256) / s) * s)); }
// Co wybrane ustawienie tekstur znaczy dla otwartego modelu.
function texNote() {
  const all = new Map(); if (model) for (const o of model.meshes) for (const m of [o.material].flat()) for (const t of Object.values(m)) if (t?.isTexture && t.image?.width) all.set(t.source.uuid + t.colorSpace, Math.max(...fullSize(t)));
  if (!all.size) return model ? 'Ten model nie ma tekstur.' : ''; const top = Math.max(...all.values()), view = $('s-tex').value === 'view', cap = +$('s-texel').value || 1e5, n = all.size + 2, start = 'Największa tekstura modelu ma ' + top + ' px. ';
  if (view) return start + (top <= 2048 || cap <= 2048 ? 'Ten tryb zmienia obraz dopiero powyżej 2048 px.' : 'Ostre będą tylko fragmenty widoczne w kadrze, a odbicia i reszta zostaną w 2048 px. Najwyżej ok. ' + Math.round((n * 16.8e6 + (phone ? 135e6 : 340e6)) / 1e7) * 10 + ' MB pamięci karty.');
  let side = 1024; while (side < top && side * 2 <= Math.min(cap, 4096)) side *= 2; // powyżej 4096 px liczą się strony samych dużych tekstur, sharp.js
  const mb = Math.round((cap <= 4096 || top <= 4096 ? side * side * 4 * n : n * 16.8e6 + [...all.values()].reduce((s, v) => s + (v > 2048 ? Math.min(v, cap) ** 2 * 4.5 : 0), 0)) / 1e7) * 10;
  return start + 'Pamięć karty: ok. ' + mb + ' MB.' + (phone && mb > 300 ? ' Na telefonie strona może się przez to zamknąć, bezpieczniejszy jest tryb „ostre w kadrze”.' : '');
}
function applySetup() {
  cfg.tex = $('s-tex').value; cfg.texel = +$('s-texel').value || 0;
  [cfg.w, cfg.h] = sizeOf(); cfg.n = Math.round(num('s-n', 1, 5000, 50)); cfg.b = Math.round(num('s-b', 1, 32, 7)); cfg.smooth = $('s-smooth').checked; setTurbo($('s-turbo').checked); cfg.block = +$('s-block').value; cfg.level = $('s-noise').checked ? num('s-level', 0.1, 50, 3) : 0; if (cfg.level) $('s-level').value = cfg.level;
  $('s-long').value = Math.max(cfg.w, cfg.h); $('s-n').value = cfg.n; cfg.tile = $('s-tile').checked ? tileOf() : 0; $('s-tsize').value = tileOf(); cfg.order = $('s-order').value; if ($('s-inf').checked && !$('s-inf').disabled) cfg.n = cfg.tile ? 5000 : Infinity; /* jeden uparty kafelek nie może zatrzymać następnych */ $('s-b').value = cfg.b; $('clean').checked = $('s-clean').checked; setupUi();
  resume = false; $('setup').close();
}
$('setup-f').onsubmit = e => {
  e.preventDefault(); applySetup();
  if (rendering) { setZoom(1, 0, 0); loupe(false); splitUp(); resize(); rebuild(); peek(); } else setMode(true);
};
// Sterownik odrzucił program. Program renderu dostaje jedną próbę w prostszej wersji, a filtry są po prostu wyłączane.
renderer.debug.onShaderError = (gl, p, v, f) => {
  if (gone || gl.isContextLost()) return; // to przerwana praca karty, a nie błąd programu; render wraca sam
  const src = gl.getShaderSource(f) || '', log = [gl.getProgramInfoLog(p), gl.getShaderInfoLog(v), gl.getShaderInfoLog(f)].map(s => (s || '').replace(/\0/g, '').trim()).filter(Boolean).join('\n') || 'sterownik nie podał przyczyny'; console.error(log);
  const what = src.includes('transmissiveBounces') ? 'render' : rendering ? 'filtr' : 'podgląd'; faults.push(what + ': ' + log); if (what === 'render') broken = log; else if (rendering) weak = true;
};
let compiledAt = 0; // od kiedy karta kompiluje program renderu; za pierwszym razem na niektórych komputerach trwa to minuty
function compiling() { compiledAt ||= performance.now(); const s = Math.round((performance.now() - compiledAt) / 1000); return 'Kompiluję shadery' + (s < 2 ? '…' : ', ' + long(s).replace(',0', '')) + '\nza pierwszym razem może to potrwać ' + (s > 15 ? 'kilka minut' : 'dłużej'); }
const faults = []; let weak = false, simple = false;
function checkShaders() {
  if (compiledAt && !tracer.isCompiling && tracer.samples > 0) compiledAt = 0;
  if (weak) { weak = false; $('clean').checked = false; $('bloom').value = 0; $('bloom').dispatchEvent(new Event('input')); say('Ta karta graficzna nie obsługuje filtrów, więc render działa bez odszumiania i poświaty.'); }
  if (!broken) return false; const b = broken; broken = ''; if (simple) throw new Error(b);
  simple = true; say('Ta karta nie przyjęła pełnej wersji renderu.' + plainNote()); tracer._pathTracer.material.plain = true; put($('rtext'), 'Przygotowuję prostszą wersję renderu…'); rebuild(); return true;
}
const plainNote = () => simple ? ' Używam prostszej wersji, bez dyspersji, prześwitu i anizotropii.' : '';
const cardName = () => { const gl = renderer.getContext(), x = gl.getExtension('WEBGL_debug_renderer_info'); return x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); };

// pasek renderu pokazuje się po dotknięciu i sam znika, żeby nie zasłaniać obrazu
let peekTimer = 0, sleepTimer = 0, finished = false, locked = true;
function peek(ms = 4000) { $('rbar').classList.remove('away'); clearTimeout(peekTimer); if (ms) peekTimer = setTimeout(() => $('rbar').classList.add('away'), ms); }
// powiększanie gotowego obrazu: zmienia tylko jego wyświetlanie, więc niczego nie liczy od nowa
const zoom = { k: 1, x: 0, y: 0 };
function setZoom(k, x, y) {
  const w = $('stage').clientWidth, h = $('stage').clientHeight; k = Math.min(8, Math.max(1, k));
  Object.assign(zoom, { k, x: Math.min(0, Math.max(w - w * k, x)), y: Math.min(0, Math.max(h - h * k, y)) });
  sheet.style.transform = canvas.style.transform = k === 1 ? '' : `translate(${zoom.x}px,${zoom.y}px) scale(${k})`; markLoupe(); tileMark();
}
const zoomAt = (k, px, py) => { k = Math.min(8, Math.max(1, k)); setZoom(k, px - (px - zoom.x) * k / zoom.k, py - (py - zoom.y) * k / zoom.k); };

/* lupa: kwadrat obrazu, w którym jeden piksel renderu zajmuje kilka pikseli ekranu */
let loupeOn = false; const spot = { x: 0, y: 0, mag: 5 };
const shown = () => { // gdzie na ekranie leży obraz: skala i lewy górny róg
  const W = $('stage').clientWidth, H = $('stage').clientHeight, k = Math.min(W / shot().width, H / shot().height);
  return { k: k * zoom.k, x: zoom.x + (W - shot().width * k) / 2 * zoom.k, y: zoom.y + (H - shot().height * k) / 2 * zoom.k };
};
const sheet = $('sheet'), shot = () => parts ? sheet : canvas; // obraz w częściach składa się na osobnej kanwie
const loupeSide = () => Math.max(8, Math.round($('loupe').clientWidth * devicePixelRatio / spot.mag)); // ile pikseli obrazu mieści lupa
function markLoupe() {
  if (!loupeOn) return; const s = shown(), n = loupeSide(), side = Math.max(14, n * s.k);
  Object.assign($('mark').style, { width: side + 'px', height: side + 'px', left: s.x + spot.x * s.k - side / 2 + 'px', top: s.y + spot.y * s.k - side / 2 + 'px' });
}
function moveSpot(x, y) { spot.x = Math.min(shot().width, Math.max(0, x)); spot.y = Math.min(shot().height, Math.max(0, y)); markLoupe(); dirty = Math.max(dirty, 2); }
function spotAt(p) { const s = shown(); moveSpot((p[0] - s.x) / s.k, (p[1] - s.y) / s.k); }
function drawLoupe() { // wołane zaraz po narysowaniu klatki, bo potem przeglądarka czyści bufor WebGL
  const c = $('loupe-c'), n = loupeSide(); if (c.width !== n) c.width = c.height = n;
  const g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.fillStyle = '#0b0c0d'; g.fillRect(0, 0, n, n);
  g.drawImage(shot(), Math.round(spot.x - n / 2), Math.round(spot.y - n / 2), n, n, 0, 0, n, n);
}
function loupe(on) { loupeOn = on; $('loupe').hidden = $('mark').hidden = !on; $('lupa').setAttribute('aria-pressed', on); if (on) { $('loupe').style.cssText = ''; moveSpot(shot().width / 2, shot().height / 2); } }
let trial = false; // odszumianie włączone na próbę na zatrzymanym obrazie
let stopped = false, canSave = false;
function stop(on) { stopped = on; trial = false; if (!on) say(''); $('stop').textContent = on ? 'Wznów' : 'Stop'; dirty = 3; clearTimeout(sleepTimer); awake(true); if (on) sleepTimer = setTimeout(() => awake(false), 5 * 60e3); }
// Po ustawieniu nowego ujęcia w renderze blokada wraca sama, żeby palce znowu powiększały obraz, a nie obracały kamerę.
let relock = 0; const locksOn = 'Ujęcie zablokowane. Palcami możesz znowu powiększać obraz.';
orbit.addEventListener('start', () => clearTimeout(relock));
orbit.addEventListener('end', () => { clearTimeout(relock); if (rendering && !locked) relock = setTimeout(() => { if (rendering && !locked) { lockView(true); shortly(locksOn); } }, 2500); });
function lockView(on) { clearTimeout(relock); locked = on; if (!on) loupe(false); setZoom(1, 0, 0); orbit.enabled = !rendering || !on; $('unlock').textContent = on ? 'Zmień ujęcie' : 'Zablokuj ujęcie'; $('unlock').setAttribute('aria-pressed', !on); }
const full = () => document.fullscreenElement;
function screenMode(on) { // wołane od razu po kliknięciu, inaczej przeglądarka odmówi pełnego ekranu
  document.body.classList.toggle('rendering', on); clearTimeout(sleepTimer); awake(on);
  const go = on ? !full() && document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }) : full() && document.exitFullscreen();
  return Promise.race([Promise.resolve(go).catch(() => {}), new Promise(r => setTimeout(r, 900))]).then(() => new Promise(r => setTimeout(r, 250)));
}
document.addEventListener('fullscreenchange', () => { if (!full() && rendering) setMode(false); });

async function setMode(on) {
  if (on === rendering || (on && !model)) return;
  const id = ++modeId; rendering = on; ready = false; $('aim').hidden = true; if (aiming) aim(false); $('m-live').setAttribute('aria-pressed', !on); $('m-render').setAttribute('aria-pressed', on);
  $('rtop').hidden = $('rdock').hidden = $('rline').hidden = !on; loupe(false); stopped = false; $('stop').textContent = 'Stop'; $('stop').hidden = true; finished = false; lockView(true); const settled = screenMode(on); if (on) peek(); marker(); stageUi();
  if (!on) { probe = null; $('stage').classList.remove('probing'); dropNet(); dropParts(); say(''); clearTimeout(timer); animUi(); touch(); return; }
  model.playing = false; animUi(); gizmoUi();
  past = []; soon.end = 0;
  put($('rtext'), 'Przygotowuję scenę…'); $('rfill').style.width = 0;
  await startTracer(id, false, settled);
}
let bloom = null, plainDraw = null;
async function startTracer(id, keep, settled) {
  try {
    if (!tracer) {
      const { WebGLPathTracer } = await import('three-gpu-pathtracer');
      tracer = new WebGLPathTracer(renderer); tracer.dynamicLowRes = true; tracer.lowResScale = 0.3; tracer.filterGlossyFactor = 0.4; tracer.minSamples = 1; sharp = new Sharp(renderer, tracer, phone); sharp.update = () => { if (fadeNow) faded().forEach(m => { m.transparent = true; }); try { tracer.updateMaterials(); } finally { faded().forEach(m => { m.transparent = false; }); } }; tracer.fadeDuration = 0; tracer.renderDelay = 60;
      const raster = tracer.rasterizeSceneCallback; tracer.rasterizeSceneCallback = (s, c) => { if (viewFreed) reflect(); raster(s, c); };
      tracer._pathTracer.material.plain = simple; tracer._pathTracer.material.shorter = /Direct3D/.test(cardName()); /* w Windows program kompiluje się najdłużej, więc bez dodatkowej ścieżki cieni */ Object.assign(tracer._pathTracer.material, { fastShadows: true }); // tylko przyspieszenie, które nie zmienia obrazu: cień do pierwszej przeszkody
      const { Denoiser } = await import(here('denoise.js')), plain = tracer.renderToCanvasCallback; denoiser = new Denoiser(renderer); noise = new Noise(renderer, tracer._pathTracer); const { Bloom } = await import(here('bloom.js')); bloom = new Bloom(renderer); plainDraw = map => { const q = tracer._quad; q.material.opacity = 1; q.material.map = map; plain(tracer.target, renderer, q); };
      tracer.renderToCanvasCallback = (result, r, quad) => { if (cleanOn() && denoiser.final && denoiser.final === Math.floor(tracer.samples)) quad.material.map = denoiser.done.texture; if (+$('bloom').value && !probe) quad.material.map = bloom.apply(quad.material.map, result.width, result.height, $('bloom').value / 100, $('bsize').value / 100, $('bedge').value / 100); plain(result, r, quad); };
    }
    await settled; if (keep !== true) splitUp(); resize(); if (id === modeId && !gone) await rebuild(keep);
  } catch (e) { failRender(e); }
}
function failRender(e) { if (gone || renderer.getContext().isContextLost()) return; console.error(e); compiledAt = 0; setMode(false);
  const gl = renderer.getContext(), why = String(e?.message || e), full = [why, e?.stack && !why.includes('\n') ? e.stack : '', ...faults, 'Karta: ' + cardName(), 'Przeglądarka: ' + navigator.userAgent, 'Jednostki tekstur: ' + gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) + ', prostsza wersja: ' + (simple ? 'tak' : 'nie')].filter(Boolean).join('\n').slice(0, 6000);
  say('Render się nie uruchomił. Podgląd działa dalej. Przyczyna: ' + why.replace(/\s+/g, ' ').slice(0, 160) + ' (' + cardName().slice(0, 90) + ') ');
  copyable(full);
}
function copyable(full) { // przycisk pod komunikatem, żeby można było wkleić opis awarii
  const b = document.createElement('button'); b.textContent = 'Kopiuj szczegóły'; b.id = 'why'; $('msg').append(b);
  b.onclick = async () => { try { await navigator.clipboard.writeText(full); b.textContent = 'Skopiowane'; } catch { const t = document.createElement('textarea'); t.value = full; t.readOnly = true; t.rows = 6; b.replaceWith(t); t.focus(); t.select(); } };
}
const heavy = () => phone && (falls > 0 || model.tris > 2e5 || model.meshes.some(m => first(m.material).transmission)); // ciężka scena na telefonie zaczyna od małych porcji
async function rebuild(keep) {
  const build = ++builds; clearTimeout(sharpTimer);
  if (keep !== true) { rescue.clear(); revive = false; falls = 0; spent = seen = 0; }
  neural?.cancel?.(); finished = false; ready = false; if (stopped) stop(false); clearTimeout(sleepTimer); awake(true);
  const id = modeId; put($('rtext'), 'Przygotowuję scenę…'); await tick(); if (!rendering || id !== modeId || !model) return;
  tracer.bounces = cfg.b; tracer.transmissiveBounces = cfg.b + 12; /* naczynie z wodą to kilkanaście ścianek; przy mniejszym limicie wnętrze wychodzi czarne */ tracer.renderScale = 1; tracer.lowResScale = Math.min(0.3, (heavy() ? 128 : 320) / Math.max(cfg.w, cfg.h));
dear = slowest = warm = 0; lately.length = 0; setTiles(heavy() ? 64 : 144); tilesPerFrame = 1; // drobne kafelki, ich liczbę na klatkę dobiera work()
 tracer.multipleImportanceSampling = true;
  if (model.mixer) model.mixer.update(0);
  const hid = [mark, gizmo.getHelper()].map(o => [o, o.visible]); hid.forEach(([o]) => { o.visible = false; });
  if (studio.visible) faceStudio(studio, camera, orbit.target);
  try { denoiser.reset(); noise.setup(cfg.level > 0 || probe?.find, probe?.find ? 0 : cfg.level, cfg.block); noise.reset(); if (probe) probe.eye = frame(camera, probe); if (fadeNow) faded().forEach(m => { m.transparent = true; }); try { delete tracer._pathTracer.material.stratifiedTexture.next; tracer._pathTracer.material.pixelShift.set(probe?.x || 0, probe ? probe.H - probe.y - probe.s : 0); tracer.renderDelay = parts ? 0 : 60; denoiser.views = phone && model.tris > 2e5 ? 12 : 32; if (parts) { if (keep !== true) parts.reset(); parts.cur = null; parts.busy = false; parts.key = ''; parts.tune(tracer._pathTracer); parts.aim(camera, parts.list[0]); } sharp.setup({ mode: cfg.tex, size: cfg.texel }, model.meshes); tracer.setScene(scene, parts ? parts.eye : seer()); } finally { faded().forEach(m => { m.transparent = false; }); } if (!await sharpen(() => build === builds && rendering && id === modeId)) return; aimTracer(); ready = true; } catch (e) { failRender(e); }
  hid.forEach(([o, v]) => { o.visible = v && !rendering; });
}
// Dokłada ostre tekstury dla obecnego ujęcia. Gdy się nie uda, render idzie dalej na zwykłych.
async function sharpen(alive) { try { return await sharp.fill(model.meshes, seer(), probe ? probe.s : cfg.w, probe ? probe.s : cfg.h, alive) || !alive(); } catch (e) { console.warn('Tekstury', e); return true; } finally { mixed = true; } }
function sharpLater() { if (cfg.tex !== 'view') return; clearTimeout(sharpTimer); sharpTimer = setTimeout(() => { if (rendering && ready) resharp(); }, 500); } // nowe ujęcie widzi inne fragmenty tekstur
async function resharp() { const build = ++builds, id = modeId; ready = false; if (!await sharpen(() => build === builds && rendering && id === modeId)) return; ready = true; again(); }
const tracerCamera = () => { sharpLater(); again(); };
const again = () => { if (rendering && ready) { rescue.clear(); revive = false; if (stopped) stop(false); if (parts) { parts.reset(); parts.moved = performance.now(); spent = 0; return; } denoiser.reset(true); noise.reset(); tracer.updateCamera(); aimTracer(); } };
// changed: coś w scenie jest inne; podgląd rysuje klatkę, render zaczyna od nowa
function changed(geometry) { touch(); mixed = true; if (!rendering || !tracer) return; clearTimeout(timer); timer = setTimeout(() => { if (rendering) geometry ? rebuild() : ready && (rescue.clear(), revive = false, denoiser.reset(true), noise.reset(), tracer.updateEnvironment(), parts && (parts.reset(), parts.moved = performance.now())); }, 150); }

/* ---------- test szumu na fragmencie ---------- */
// Fragment liczy się tak samo jak cały obraz, tylko kamera widzi sam wycinek docelowego kadru, piksel w piksel.
// find: szukanie progu, Stop przyjmuje aktualny szum; bez find: render do progu i odszumienie, żeby zobaczyć efekt.
const frame = (camera, { W, H, x, y, s }) => { const e = new THREE.PerspectiveCamera(); e.copy(camera, false); e.matrixAutoUpdate = true; e.setViewOffset(W, H, x, y, s, s); e.updateMatrixWorld(true); return e; };
const seer = () => probe?.eye || camera;
const spotPick = { x: 0.5, y: 0.5 }; let picking = null, probeTimer = 0; const probeLimit = 15 * 60e3; // środek kwadratu w ułamkach kadru
function pickUi() {
  $('pick').hidden = $('pickbar').hidden = !picking; $('stage').classList.toggle('picking', !!picking); if (!picking) return; const { W, H, s } = picking, k = canvas.clientWidth / W, st = $('pick').style;
  for (const [a, n] of [['x', W], ['y', H]]) spotPick[a] = n <= s ? 0.5 : Math.min(1 - s / 2 / n, Math.max(s / 2 / n, spotPick[a]));
  st.width = st.height = s * k + 'px'; st.left = canvas.offsetLeft + (spotPick.x * W - s / 2) * k + 'px'; st.top = canvas.offsetTop + (spotPick.y * H - s / 2) * k + 'px';
}
const pickSize = v => { picking.s = Math.round(Math.min(picking.W, picking.H, 480, Math.max(32, v || 0))); $('pick-r').value = picking.s; };
for (const id of ['pick-r', 'pick-s']) $(id).addEventListener('input', e => { if (!picking) return; pickSize(+e.target.value); if (id === 'pick-r') $('pick-s').value = picking.s; $('pick-r').dataset.own = picking.s; pickUi(); });
$('pick-s').addEventListener('change', () => { if (picking) $('pick-s').value = picking.s; });
async function startPick(find) {
  $('s-noise').checked = true; applySetup(); if (rendering) await setMode(false); const W = cfg.w, H = cfg.h;
  picking = { find, W, H, s: 0 }; $('pick-r').max = $('pick-s').max = Math.min(W, H, 480); pickSize(+$('pick-r').dataset.own || 96); $('pick-s').value = picking.s; openTab(''); pickUi(); resize(); pickUi();
}
$('s-find').onclick = () => startPick(true); $('s-try').onclick = () => startPick(false);
$('pick-no').onclick = () => { picking = null; pickUi(); resize(); openSetup(); };
$('pick-ok').onclick = () => {
  const { find, W, H, s } = picking; setupUi(); picking = null; pickUi(); probe = { find, W, H, s, x: Math.round(spotPick.x * W - s / 2), y: Math.round(spotPick.y * H - s / 2), clean: !find }; probe.most = cfg.n; cfg.w = cfg.h = s; cfg.n = Infinity; // test liczy aż do skutku, limit próbek dotyczy dopiero całego obrazu
 
  $('stage').classList.add('probing'); setMode(true); clearTimeout(probeTimer); const p = probe; probeTimer = setTimeout(async () => { // zostawiony przez pomyłkę test sam się wyłącza i nie zmienia progu
    if (probe !== p) return; await setMode(false); say('Test szumu wyłączył się sam po 15 minutach. Ustawiony poziom się nie zmienił.');
  }, probeLimit);
};
{ let from = null; const box = $('pick');
  box.addEventListener('pointerdown', e => { from = [e.clientX, e.clientY, spotPick.x, spotPick.y]; box.setPointerCapture(e.pointerId); });
  box.addEventListener('pointermove', e => { if (!from || !picking) return; spotPick.x = from[2] + (e.clientX - from[0]) / canvas.clientWidth; spotPick.y = from[3] + (e.clientY - from[1]) / canvas.clientHeight; pickUi(); });
  for (const t of ['pointerup', 'pointercancel']) box.addEventListener(t, () => { from = null; }); }
async function checkEdges(p) { // czy po odszumieniu widać granice kafelków, zmierzone na gotowym fragmencie
  let v; try { v = await noise.edges(denoiser.done); } catch (e) { return void console.warn(e); } if (probe !== p) return; const most = Math.max(...noise.grid.count);
  say((v == null ? 'W tym fragmencie nie ma gładkich miejsc, więc granic kafelków nie da się zmierzyć.' : 'Skok jasności na granicach kafelków: ' + percent(v) + '. ' + (v < 0.4 ? 'Granic nie widać.' : v < 1 ? 'Granice są na skraju widoczności, przyjrzyj się gładkim miejscom.' : 'Granice mogą być widoczne, spróbuj niższego poziomu szumu.'))
    + ' Najtrudniejszy kafelek potrzebował próbek: ' + most + (most > p.most ? '. Limit to ' + p.most + ', więc podnieś go albo zaznacz render bez limitu.' : '.'));
}
async function endProbe(level) { if (level) $('s-level').value = +level.toPrecision(2); await setMode(false); openSetup(); }

/* ---------- utrata karty graficznej ---------- */
// Telefon może zabrać stronie kartę graficzną, gdy brakuje pamięci albo jedna porcja trwa za długo. Render wraca
// wtedy sam, od zapamiętanych próbek i z mniejszymi porcjami, ale najwyżej dwa razy; potem czeka na „Wznów”.
const rescue = new Rescue(renderer); let crash = '', calmed = false, falls = 0, revive = false, gone = false, goneTimer = 0;
canvas.addEventListener('webglcontextlost', e => {
  e.preventDefault(); if (rendering && tracer) crash = ['Karta przerwała render (raz ' + (falls + 1) + ')', 'Etap: ' + (compiledAt || tracer.isCompiling ? 'kompilacja' : neural?.job ? 'odszumianie' : 'liczenie') + ', ' + $('rtext').textContent, 'Obraz: ' + cfg.w + '×' + cfg.h + (parts ? ', części: ' + parts.list.length + ' po ' + parts.w + '×' + parts.h + ', próbki: ' + parts.list.map(p => p.n).join(' ').slice(0, 300) : ', w całości, próbki: ' + tracer.samples.toFixed(2)), 'Odbicia: ' + cfg.b + ', turbo: ' + cfg.turbo + ', poziom szumu: ' + cfg.level + ', bloom: ' + $('bloom').value, 'Porcja: ' + tilesPerFrame.toFixed(1) + ' × ' + tileSize + ' px, ostatnie (ms): ' + lately.join(' ') + ', najdłuższa: ' + Math.round(slowest), 'Model: ' + (model?.tris || 0) + ' trójkątów, ' + (model?.meshes.length || 0) + ' siatek', 'Karta: ' + cardName(), 'Przeglądarka: ' + navigator.userAgent].join('\n'); if (neural?.job) netOff = 'karta'; neural = null; gone = true; broken = ''; weak = false; if (rendering && (compiledAt || !tracer)) simple = true; compiledAt = 0; fence = null; flight.length = 0; ready = false; falls++; if (cfg.turbo && rendering) { setTurbo(false); setupUi(); calmed = true; } if (parts) parts.id++; clearTimeout(timer); rescue.busy = false; rescue.id++;
  if (rendering) put($('rtext'), 'Karta graficzna przerwała pracę…'); clearTimeout(goneTimer); goneTimer = setTimeout(() => { if (gone) { if (rendering) setMode(false); say(noCard); } }, 12e3);
});
canvas.addEventListener('webglcontextrestored', () => setTimeout(async () => {
  known.clear(); mixed = true; gone = false; clearTimeout(goneTimer); viewFreed = true; tracer = denoiser = noise = null; dirty = 3; if (!rendering) return void (applyScene(), touch());
  const wait = stopped || falls > 2, tiles = parts?.order ? parts.ready(cfg.n).length : 0, n = tiles || (parts ? parts.least : rescue.kept?.n || 0); revive = !parts && n > 0; await startTracer(modeId, true);
  if (!rendering || gone) return; if (wait) stop(true);
  say(falls > 2 ? 'Karta graficzna przerwała pracę trzeci raz, więc render czeka. ' + (n ? (tiles ? 'Mam gotowe kafelki: ' : 'Mam zapamiętane próbki: ') + n + '. Możesz zapisać obraz albo wznowić.' : 'Spróbuj z mniejszą rozdzielczością.') : 'Karta graficzna przerwała pracę. Render liczy dalej' + (n ? (tiles ? ', gotowe kafelki zostały.' : ' od próbki ' + n + '.') : ' od początku, bo nie zdążył nic zapamiętać.') + (netOff === 'karta' ? ' Odszumianie było dla niej za ciężkie, więc jest wyłączone do odświeżenia strony.' : '') + (calmed ? ' Turbo jest wyłączone, bo mogło ją przeciążyć.' : '') + plainNote() + ' '); calmed = false; if (crash) copyable(crash);
  if (falls < 3) setTimeout(() => { if (/^Karta graficzna przerwała pracę\./.test($('msg').textContent)) say(''); }, 60e3);
}, 300));
function stageUi() { $('stage').classList.toggle('render', rendering); if (!rendering) gizmoUi(); }
function gizmoUi() {
  const on = $('gizmo').checked && !rendering && model;
  resize(); gizmoFit(); if (on) { gizmo.attach(pivot); scene.add(gizmo.getHelper()); } else { gizmo.detach(); scene.remove(gizmo.getHelper()); }
  touch();
}

/* ---------- pętla ---------- */
let dirty = 3; function touch() { dirty = 3; }

/* ---------- punkt ostrości ---------- */
// Punkt jest przypięty do trafionego trójkąta, więc trzyma się modelu przy obracaniu i w animacji.
let focus = null, aiming = false, glowUntil = 0, views = 4; const optic = new Lens(renderer), pane = new Glass(renderer), pool = new Mirror(renderer), spare = new THREE.Vector3();
const radius = () => 0.3 * ($('blur').value / 100) ** 2; // promień przysłony; model ma około 2 jednostek
function hitAt(x, y, more = []) { // pierwszy widoczny punkt pod współrzędnymi kadru od -1 do 1
  camera.updateMatrixWorld(); scene.updateMatrixWorld(); model.meshes.forEach(m => { if (m.isSkinnedMesh) { fresh(m); m.computeBoundingSphere(); } }); ray.setFromCamera(new THREE.Vector2(x, y), camera);
  return ray.intersectObjects([...model.meshes.filter(m => m.visible), ...more], false).find(h => !renderer.clippingPlanes.some(p => p.distanceToPoint(h.point) < 0));
}
function focusOn(h) { focus = h.object !== floor && h.object !== studio && h.face && !h.object.isInstancedMesh ? { mesh: h.object, ids: [h.face.a, h.face.b, h.face.c], w: THREE.Triangle.getBarycoord(h.object.worldToLocal(h.point.clone()), ...[h.face.a, h.face.b, h.face.c].map(i => h.object.getVertexPosition(i, new THREE.Vector3())), new THREE.Vector3()) } : { point: h.point.clone() }; if (focus.mesh && !focus.w) focus = { point: h.point.clone() }; }
function focusPoint(to) {
  if (!focus) { const h = hitAt(0, 0); if (h) focusOn(h); else focus = { point: orbit.target.clone() }; }
  if (focus.point) return to.copy(focus.point);
  to.set(0, 0, 0); focus.ids.forEach((id, i) => to.addScaledVector(focus.mesh.getVertexPosition(id, new THREE.Vector3()), focus.w.getComponent(i)));
  return focus.mesh.localToWorld(to);
}
function focusDepth() { camera.updateMatrixWorld(); pivot.updateMatrixWorld(true); return Math.max(camera.near * 4, -focusPoint(spare).applyMatrix4(camera.matrixWorldInverse).z); } // odległość wzdłuż osi obiektywu
function aimTracer() { // te same liczby dostaje render i odszumianie
  const R = radius(), f = R ? focusDepth() : 1; denoiser.blur = R ? { radius: R, focus: f } : null;
  for (const t of [tracer._pathTracer, tracer._lowResPathTracer]) Object.assign(t.material.physicalCamera, { bokehSize: R * 2000, focusDistance: f, apertureBlades: 0, apertureRotation: 0, anamorphicRatio: 1 });
}
function aim(on) { aiming = on; orbit.enableRotate = gizmo.enabled = !on; /* jeden palec prowadzi punkt, dwa nadal przybliżają */ if (!on) dropAim(); $('aim-btn').setAttribute('aria-pressed', on); $('aim-btn').textContent = on ? 'Dotknij modelu lub przeciągnij punkt' : 'Wskaż punkt ostrości'; $('stage').classList.toggle('aiming', on); if (on && !+$('blur').value) { $('blur').value = 40; blurUi(); saveLens(); } touch(); }
let aimBy = null, aimAt = null; // palec, który prowadzi punkt ostrości, i miejsce czekające na najbliższą klatkę
function dropAim() { aimBy = aimAt = null; $('stage').classList.remove('leading'); }
function leadAim() { if (!aimAt || !model) return; const r = canvas.getBoundingClientRect(), h = hitAt((aimAt[0] - r.left) / r.width * 2 - 1, 1 - (aimAt[1] - r.top) / r.height * 2, grounds()); aimAt = null; if (h) { focusOn(h); touch(); } return h; }
canvas.addEventListener('pointerdown', e => { if (!aiming || rendering) return; if (aimBy !== null || !e.isPrimary) return dropAim(); if (e.button) return; aimBy = e.pointerId; aimAt = [e.clientX, e.clientY]; $('stage').classList.add('leading'); requestAnimationFrame(leadAim); });
canvas.addEventListener('pointermove', e => { if (e.pointerId !== aimBy) return; if (!aimAt) requestAnimationFrame(leadAim); aimAt = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', e => { if (e.pointerId !== aimBy) return; aimAt = [e.clientX, e.clientY]; if (leadAim()) { aim(false); glowUntil = performance.now() + 2500; } else dropAim(); });
canvas.addEventListener('pointercancel', e => { if (e.pointerId === aimBy) dropAim(); });
function blurUi() { const v = +$('blur').value; $('blur-out').textContent = v ? v + '%' : 'wyłączone'; $('s-blur').textContent = v ? 'Rozmycie poza punktem ostrości: ' + v + '%. Zmienisz je w zakładce Kamera.' : ''; }
$('blur').oninput = () => { blurUi(); glowUntil = performance.now() + 2500; touch(); }; $('blur').onchange = saveLens;
$('aim-btn').onclick = () => aim(!aiming);
[...Object.values(floorMats), studio.material].forEach(m => pool.patch(m));
function reflect() { // szkło i odbicie w podłożu, liczone raz na klatkę podglądu
  const g = grounds(), look = c => pane.prepare(scene, c, model.meshes, g), helper = gizmo.getHelper(), was = [helper, mark].map(o => o.visible);
  if (g.length && +$('frefl').value > 3 && (+$('frefl').value > 20 || +$('fmat').value < 60)) { helper.visible = mark.visible = false; pool.prepare(scene, camera, g[0].position.y, look); [helper.visible, mark.visible] = was; } else pool.uniforms.mOn.value = false;
  look(camera); viewFreed = false;
}
let viewFreed = false; // obrazy pomocnicze podglądu nie zajmują pamięci w czasie renderu
function freeView() { if (viewFreed) return; viewFreed = true; pane.dispose(); pool.dispose(); optic.dispose(); shade.dispose(); }
// Cienie ze światła otoczenia (shade.js). Liczą się od nowa tylko wtedy, gdy zmieni się model, jego poza albo światło.
const shade = new Shade(renderer, phone); let ballOf = null, ball = null;
function shadows(all) {
  if (!model || !envs[litBy]) return false; const g = grounds(), ground = g.length > 0; for (const m of g) shade.patch(m.material, true); if (ticks.visible) shade.patch(ticks.material, true);
  for (const m of model.meshes) if (m.visible) for (const x of [m.material].flat()) shade.patch(x);
  const e = pivot.matrixWorld.elements, k = [model.id ??= ++shade.models || (shade.models = 1), e.map(v => v.toFixed(4)), model.action && model.action.time.toFixed(3), model.clips.length && $('clip').value, model.meshes.map(m => m.visible ? [m.material].flat().map(x => x.transmission > 0 ? x.uuid + x.color.getHex() : x.opacity < 1 ? 1 : '').join() : '-').join(';')].join('|');
  const f = g[0]?.material, base = !f ? null : g[0] === studio ? f.color : spare2.set(gridColor('light')).lerp(new THREE.Color(gridColor('dark')), 0.15).multiply(f.color);
  const args = { key: k, light: litBy + scene.environmentRotation.y + ground, env: () => envs[litBy], turn: scene.environmentRotation.y, root: pivot, meshes: model.meshes, ground, bounce: base ? new THREE.Vector3(base.r, base.g, base.b) : null,
    ball: () => { if (!model.playing || ballOf !== model) { const s = boxOf().getBoundingSphere(new THREE.Sphere()); ball = new THREE.Vector4(s.center.x, s.center.y, s.center.z, s.radius * (model.playing ? 1.3 : 1.01)); ballOf = model; } return ball; } };
  let tone; if (shade.tone !== (tone = model.id + model.meshes.map(m => first(m.material).color?.getHex()).join())) { // zasłonięte miejsca oświetla sam model, tym mocniej, im jest jaśniejszy
    let l = 0, n = 0; for (const m of model.meshes) if (m.visible) { const c = first(m.material); if (!c.color || c.transmission > 0) continue; const w = m.geometry.attributes.position.count; l += w * (c.map ? 0.5 : 1) * (0.2126 * c.color.r + 0.7152 * c.color.g + 0.0722 * c.color.b); n += w; }
    shade.uniforms.sLift.value = 0.08 + 0.22 * (n ? l / n : 0.3); shade.tone = tone; }
  const now = performance.now(), v = k + camera.matrixWorld.elements.map(x => x.toFixed(4)); if (v !== shade.pose) { shade.pose = v; shade.movedAt = now; }
  shade.idle = !model.playing && now - shade.movedAt > 120; const off = $('calm').checked && !shade.idle && !all; // cienie tylko na nieruchomym obrazie
  if (off) { shade.uniforms.sOn.value = false; shade.waits = true; return true; }
  let news = shade.check(args) || shade.waits; shade.waits = false; if (news && shade.map && !shade.stale) shade.uniforms.sOn.value = true;
  if (shade.stale) { news = shade.step(pivot, model.meshes); while (all && shade.stale) shade.step(pivot, model.meshes); } return news;
}
const spare2 = new THREE.Color();
// Uśrednia widoki, każdy z innym kompletem kierunków światła. Przy okazji wygładzają się krawędzie.
function smoothen(all) {
  const helper = gizmo.getHelper(), was = helper.visible;
  do { if (shade.done || !shade.step(pivot, model.meshes)) continue; helper.visible = false; shade.single(() => optic.step(scene, camera, 0, 1, 1)); helper.visible = was; if (!all && optic.n >= optic.enough) showSoft(was); } while (all && !shade.done);
  if (all) showSoft(false);
}
function showSoft(over) { optic.show(camera, 0, 1, 0); const helper = gizmo.getHelper(); if (helper.parent && over) { const auto = renderer.autoClear; renderer.autoClear = false; renderer.render(helper, camera); renderer.autoClear = auto; } }
function paint(now, all) { // jedna klatka podglądu
  if ((dirty || all || shade.busy || !shade.done) && (shade.busy = shadows(all))) { dirty = Math.max(dirty, 1); viewFreed = false; }
  const soft = model && !shade.stale && shade.uniforms.sOn.value && (all || (shade.idle && !dirty)); // nieruchomy obraz: cienie się wygładzają
  if (studio.visible && dirty) faceStudio(studio, camera, orbit.target);
  const R = model ? radius() : 0, tint = R && !all && (aiming || now < glowUntil);
  $('aim').hidden = !tint && !(R && !all && $('blur').offsetParent);
  if (!R) {
    if (dirty || all) { if (dirty) dirty--; if (model) reflect(); if (!all || !soft) renderer.render(scene, camera); optic.restart(); shade.replay(); }
    if (soft) smoothen(all); return;
  }
  if (dirty) { dirty--; optic.restart(); } else if (all) optic.restart();
  const f = focusDepth(), helper = gizmo.getHelper(), was = helper.visible, moved = !optic.n;
  if (!$('aim').hidden) { const v = focusPoint(spare).project(camera), st = $('aim').style; st.left = canvas.offsetLeft + (v.x + 1) / 2 * canvas.clientWidth + 'px'; st.top = canvas.offsetTop + (1 - v.y) / 2 * canvas.clientHeight + 'px'; }
  if (optic.done) shade.at = shade.stale ? shade.at : shade.total; if (optic.done && tint === paint.tint) return; paint.tint = tint;
  if (!optic.n) { reflect(); shade.replay(); }
  if (soft) do { if (!shade.done && !shade.step(pivot, model.meshes)) continue; shade.single(() => { helper.visible = false; optic.step(scene, camera, R, f, 8); helper.visible = was; }); } while (all && !shade.done);
  helper.visible = false; optic.step(scene, camera, R, f, all ? 999 : moved && now < glowUntil ? Math.max(8, views) : Math.ceil(views)); helper.visible = was;
  optic.show(camera, R, f, tint ? 1 : 0);
  if (helper.parent && was) { const auto = renderer.autoClear; renderer.autoClear = false; renderer.render(helper, camera); renderer.autoClear = auto; }
}
let then = performance.now();
orbit.addEventListener('change', () => { touch(); tracerCamera(); });
let spent = 0, seen = 0; // spent: czas samego liczenia, bez przerw i uruchamiania
const long = s => s < 60 ? s.toFixed(1).replace('.', ',') + ' s' : Math.floor(s / 60) + ' min ' + Math.round(s % 60) + ' s';
// Prognoza końca: ile pracy zostało, dzielone przez tempo z ostatniego czasu. Praca to próbki razy część obrazu, która je
// jeszcze liczy, więc gotowe kafelki skracają prognozę. Tempo jest świeże, bo na koniec zostają miejsca, które liczą się najwolniej.
let past = [], soon = { end: 0 };
function workLeft() {
  const max = cfg.n, n = tracer.samples;
  if (parts?.order) { const did = parts.whole(max, tracer._pathTracer.samples); return { did, todo: 1 - did }; }
  if (cfg.level) {
    if (!parts) return noise.grid && noise.grid.work(cfg.level, max, () => n);
    const P = parts, g = P.grid, w = P.w / cfg.block, h = P.h / cfg.block; if (!g) return null;
    const own = []; for (const p of P.list) { const [x, y] = cell(p); (own[Math.round(y / h)] ??= [])[Math.round(x / w)] = p === P.cur ? Math.max(p.n, tracer._pathTracer.samples) : p.n; } return g.work(cfg.level, max, (i, j) => own[Math.floor(j / h)][Math.floor(i / w)]);
  }
  if (max === Infinity) return null; const did = parts ? parts.share(max, tracer._pathTracer.samples) * max : n; return { did, todo: max - did };
}
const clock = ms => { const d = new Date(Date.now() + ms), days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5), two = v => String(v).padStart(2, '0'); return (days === 1 ? 'jutro ' : days > 1 ? two(d.getDate()) + '.' + two(d.getMonth() + 1) + ' ' : '') + two(d.getHours()) + ':' + two(d.getMinutes()); };
const span = s => { if (s < 60) return Math.max(5, Math.ceil(s / 5) * 5) + ' s'; const m = Math.round(s / 60), h = Math.floor(m / 60); return (h ? h + ' h ' : '') + (h && !(m % 60) ? '' : m % 60 + ' min'); };
// Przelicza się co 3 próbki całego obrazu, z tempa ostatnich 6; między przeliczeniami pozostały czas po prostu ubywa.
function left() { // druga linia na pasku, np. „koniec ok. 18:42, za 1 h 25 min”
  if (stopped) { past = []; soon.end = 0; return ''; }
  const n = parts?.order ? 1 + Math.floor(parts.whole(cfg.n, tracer._pathTracer.samples) * 200) : parts ? parts.least : Math.floor(tracer.samples), last = past.at(-1), clean = (parts ? parts.grid : noise.grid)?.clean || 0;
  if (n < 1 || (last && n < last.n)) { past = []; soon.end = 0; }
  if (n >= 1 && (!past.length || n >= past.at(-1).n + 3 || clean > past.at(-1).clean + 0.02)) {
    const w = workLeft(); if (w) {
      past.push({ n, t: spent, did: w.did, clean }); while (!parts?.order && past.length > 2 && /* kafelki różnią się trudnością, więc tam liczy się średnia od początku */ past[1].n <= n - 6 && past[1].t < spent - 3) past.shift();
      const a = past[0], s = w.todo * (spent - a.t) / (w.did - a.did); if (spent - a.t > 1 && Number.isFinite(s) && s < 3e7) soon.end = Date.now() + s * 1000;
    }
  }
  if (!soon.end) return ''; const s = Math.max(1, (soon.end - Date.now()) / 1000);
  return '\nkoniec ok. ' + clock(s * 1000) + ', za ' + span(s).trim();
}
// Render dzieli kartę graficzną z całym telefonem. Każda klatka zleca tyle kafelków, ile mieści się
// w budżecie czasu, i nie zleca następnych, dopóki poprzednie nie są gotowe.
let fence = null, tilesPerFrame = 1, netWork = 4, shownAt = 0, shownN = -1, uiAt = 0, touchedAt = -1e9;
for (const t of ['pointerdown', 'pointermove', 'pointerup']) addEventListener(t, e => { if (e.pointerType === 'mouse' && !e.buttons) return; const t = performance.now(); if (cfg.turbo ? t - touchedAt > 1200 : t - touchedAt > 3000 && cfg.smooth) tilesPerFrame = Math.max(1, tilesPerFrame / (cfg.turbo ? 4 : 2)); touchedAt = t; }, { capture: true, passive: true });
let tileSize = 144; // bok kafelka w pikselach; liczba kafelków z zaokrąglenia w górę, żeby żaden nie wyszedł poza obraz
function setTiles(px) { tileSize = Math.max(48, Math.round(px)); tracer.tiles.set(Math.ceil((parts ? parts.w : cfg.w) / tileSize), Math.ceil((parts ? parts.h : cfg.h) / tileSize)); }
// Turbo: karta dostaje następną porcję, zanim skończy poprzednią, więc nie czeka ani na ekran, ani na stronę.
// Przy dotykaniu ekranu na chwilę zwalnia, żeby przyciski działały od razu.
const turbo = () => cfg.turbo && performance.now() - touchedAt > 1200, smooth = () => cfg.smooth && !cfg.turbo;
const budget = () => cfg.turbo ? (turbo() ? 45 : 14) : !cfg.smooth ? 28 : performance.now() - touchedAt > 3000 ? 14 : 7; // ms pracy karty na porcję; nietykany telefon może liczyć mocniej
let lag = 0, lagAt = -1e9; // ile czeka się na samą odpowiedź karty, bez liczenia; mierzone pustym zleceniem co 10 s i odejmowane, żeby budżet szedł na promienie
const probeLag = now => { if (now - lagAt < 10e3 || turbo() || flight.length) return false; lagAt = now; watch('empty'); return true; };
const flight = [], FULL = {}; let doneAt = 0, polling = false; // flight: porcje turbo zlecone i jeszcze niepoliczone, najwyżej dwie
const pump = () => { if (rendering && !gone && !fence && cfg.turbo) oneFrame(performance.now()); };
// Tło liczy się nawet kilkadziesiąt razy szybciej niż szkło, więc porcja dobrana na tle mogłaby na szkle zająć kartę na
// sekundy, a po dwóch Windows ją resetuje. Dlatego liczy się też najdroższy dotąd piksel i żadna porcja nie może
// potrwać dłużej niż most(), nawet gdyby cała trafiła w takie miejsce.
let dear = 0, sentTiles = 0, slowest = 0, warm = 0; const lately = []; // dear: ms na piksel w najdroższym miejscu; sentTiles: kafelki w ostatniej porcji; warm: pierwsze dwie porcje, w których karta kończy kompilację, nic nie mówią o liczeniu; lately: ostatnie porcje do opisu awarii
const most = () => 160 / 2 ** Math.min(3, falls), area = () => Math.min(tileSize, parts ? parts.w : cfg.w) * Math.min(tileSize, parts ? parts.h : cfg.h);
const portion = () => Math.max(1, Math.floor(Math.min(tilesPerFrame, dear ? most() / (dear * area()) : 4)));
function adapt(kind, ms, tiles = 0, px = 0) { // dopasowuje wielkość następnej porcji do czasu poprzedniej
  const fresh = parts ? parts.least < 1 : tracer.samples < 1, goal = Math.min(fresh ? 15 : 99, budget() / 2 ** Math.min(3, falls)), k = Math.min(1.5, Math.max(ms > goal * 4 ? 0.1 : 0.4, goal / Math.max(1, ms))); // pierwsza próbka to zwiad, więc porcje są mniejsze
  if (tiles || kind === 'mixed') { lately.push(Math.round(ms)); if (lately.length > 12) lately.shift(); slowest = Math.max(slowest, ms); }
  if (kind === 'mixed') { if (k < 0.7) tilesPerFrame = Math.max(1, tilesPerFrame * k); return; } // porcja z rysowaniem nie mówi, czy można więcej, ale za długa musi od razu zmaleć
  if (kind === 'net') { netWork = Math.min(400, Math.max(1, netWork * k)); return; } if (kind !== 'tiles') return;
  if (tiles && warm < 2) { warm++; return; }
  if (tiles && px) { const now = ms / tiles / px; dear = dear ? Math.max(dear * 0.998, Math.min(now, dear * 3)) : now; }
  if (tiles <= 1 && ms > goal * 1.8 && tileSize > 48) setTiles(tileSize * Math.max(0.4, Math.min(0.8, Math.sqrt(goal / ms)))); // jeden kafelek to wciąż za dużo
  else if (tilesPerFrame >= 96 && ms < goal * 0.6 && tileSize < 512 && dear * (tileSize * 1.4) ** 2 < most() / 2) { setTiles(tileSize * 1.4); tilesPerFrame /= 2; } // szybka karta: większe kafelki zamiast czekania
  tilesPerFrame = Math.min(96, Math.max(1, (tiles ? Math.min(tilesPerFrame, tiles * 1.5) : tilesPerFrame) * k));
}
function poll() {
  const gl = renderer.getContext(), first = flight[0]; polling = false; if (!first) return; if (gl.isContextLost()) { flight.length = 0; return; }
  if (gl.getSyncParameter(first.sync, gl.SYNC_STATUS) === gl.SIGNALED) {
    gl.deleteSync(first.sync); flight.shift(); const now = performance.now(), ms = now - Math.max(first.sent, doneAt); doneAt = now; if (fence === FULL) fence = null; adapt('tiles', ms, first.tiles, first.px); pump();
  }
  if (flight.length && !polling) { polling = true; setTimeout(poll, 1); }
}
function watch(kind) { // mierzy, jak długo karta liczyła zlecenie
  const gl = renderer.getContext(), f = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush(); const sent = performance.now(), tiles = sentTiles, px = area(); sentTiles = 0;
  if (kind === 'tiles' && turbo()) { flight.push({ sync: f, sent, tiles, px }); if (flight.length > 1) fence = FULL; if (!polling) { polling = true; setTimeout(poll, 1); } return; }
  fence = f; const check = () => {
    if (fence !== f) return;
    if (gl.isContextLost()) { fence = null; return; }
    if (gl.getSyncParameter(f, gl.SYNC_STATUS) !== gl.SIGNALED) return setTimeout(check, 1);
    gl.deleteSync(f); fence = null; const now = performance.now(), all = now - Math.max(sent, doneAt); doneAt = now; if (kind === 'empty') lag = Math.min(12, all); else adapt(kind, Math.max(1, all - lag), tiles, px); pump();
  };
  setTimeout(check, 1);
}
function blit() { tracer.pausePathTracing = true; tracer.renderToCanvas = true; tracer.renderSample(); if (loupeOn) drawLoupe(); }
const over = () => tracer.samples >= cfg.n || noise.converged;

/* ---------- odszumianie siecią neuronową ---------- */
// Liczy się raz, na gotowym obrazie, a na zatrzymanym po dotknięciu „Odszum” (net.js). W trakcie renderu widać surowe próbki.
let neural = null, netOff = ''; // netOff: karta sobie z siecią nie poradziła, do końca wizyty obraz zostaje bez odszumiania
const cleanOn = () => probe ? probe.clean : stopped ? trial : $('clean').checked; // po zatrzymaniu odszumia się dopiero na życzenie, przyciskiem „Odszum”
const wantsNet = () => cleanOn() && !netOff && !$('setup').open;
const netText = () => 'Odszumiam ' + Math.floor((neural?.share || 0) * 100) + '%';
function dropNet() { neural?.dispose?.(); neural = null; }
function openNet() { // wagi pobierają się dopiero wtedy, gdy są potrzebne
  if (neural) return neural.step ? neural : null; const slot = neural = {};
  (async () => {
    const [{ Net }, res] = await Promise.all([import(here('net.js')), fetch(here('oidn/siec.txt'))]); if (!res.ok) throw new Error('Nie udało się pobrać sieci: HTTP ' + res.status);
    const text = await res.text(); if (neural === slot && !gone) neural = new Net(renderer, text, phone ? 320 : 512);
  })().catch(e => { if (neural === slot) netFail(e); });
  return null;
}
function netFail(e) { if (gone || renderer.getContext().isContextLost()) return; console.error(e); faults.push(String(e?.message || e)); netOff = 'błąd'; dropNet(); renderer.resetState(); parts?.unnet(); say('Odszumianie nie uruchomiło się na tej karcie, więc obraz zostaje bez niego. Szum zmniejszy większa liczba próbek.'); }
function runNet(start, finish) { // jedna porcja pracy; oddaje jej rodzaj dla watch()
  try { const N = openNet(); if (!N || N.hold) return ''; if (!N.job) { start(N); return 'mixed'; } const heavy = N.job.k < 0; if (N.step(netWork)) { finish(); return ''; } return heavy ? 'mixed' : 'net'; } catch (e) { netFail(e); return ''; }
}
function netWhole(n) {
  const d = denoiser, w = cfg.w, h = cfg.h, map = tracer.target.texture;
  return runNet(N => { const g = d.prepare(scene, seer(), w, h); N.begin(w, h, [() => ({ map, x: 0, y: 0, w, h })], t => ({ color: map, ...g, shift: [t.x, t.y], low: [0, 0], high: [w - 1, h - 1] }), t => ({ target: d.mid, shift: [t.x, t.y] })); }, () => { d.accept(n); dirty = Math.max(dirty, 2); if (probe && !probe.find) checkEdges(probe); });
}
function netParts(tag) { // kwadraty sieci nie pokrywają się z częściami renderu, więc składają się z zapamiętanych próbek
  const P = parts, d = denoiser;
  return runNet(N => {
    const S = N.size, out = N.tile ??= new THREE.WebGLRenderTarget(S, S, { type: THREE.FloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), map = N.piece ??= new THREE.DataTexture(null, S, S, THREE.RGBAFormat, THREE.FloatType);
    N.begin(P.W, P.H, P.list.map(p => () => { const r = P.rect(p); return { map: P.upload(p.mean), x: r.ix - r.x, y: r.iy - r.y, w: r.iw, h: r.ih }; }),
      t => { map.image.data = P.cut(t.x, t.y, S); map.needsUpdate = true; renderer.initTexture(map); d.stale = true; return { color: map, ...d.prepare(scene, P.view(camera, t.x, P.H - t.y - S, S, S), S, S), shift: [0, 0], low: [Math.max(0, -t.x), Math.max(0, -t.y)], high: [Math.min(S, P.W - t.x) - 1, Math.min(S, P.H - t.y) - 1] }; },
      () => ({ target: out, shift: [0, 0] }),
      t => { const px = new Float32Array(S * S * 4), id = P.id; P.final = 'w toku'; return renderer.readRenderTargetPixelsAsync(out, 0, 0, S, S, px).then(() => { if (id === P.id) P.paste(halves(px), S, t); }); });
  }, () => { d.reset(true); P.final = tag; P.key = ''; });
}
function work(now, gap) {
  if (tracer.samples < seen) { spent = 0; if (noise.seen > tracer.samples) noise.reset(); } else if (!stopped && seen >= 1 && !over()) spent += gap; seen = tracer.samples;
  if (fence) return;
  if (revive && !tracer.isCompiling && !tracer._queueReset) { revive = false; const k = rescue.load(tracer._pathTracer); if (k) { seen = k.n; spent = k.spent; denoiser.reset(true); dirty = 3; } }
  if (tracer.samples >= 1) freeView();
  const idle = stopped || over(), n = Math.floor(tracer.samples), d = denoiser, fin = idle && n >= 1 && d.final !== n && wantsNet() && !revive && !tracer.isCompiling, keepFirst = fin && Number.isInteger(tracer.samples) && rescue.kept?.n !== tracer.samples && cfg.w * cfg.h < 6e6, rest = smooth() && now - touchedAt < 250;
  let kind = ''; if (!fin && neural?.job) neural.cancel();
  if (!rest && fin) { // zanim ruszy sieć, próbki trafiają do zwykłej pamięci
    if (!keepFirst || neural?.job) kind = netWhole(n); else if (rescue.busy) kind = ''; else if (rescue.tried === tracer.samples) kind = netWhole(n); else rescue.tried = tracer.samples, rescue.save(tracer._pathTracer._alpha ? tracer._pathTracer._latest : tracer._pathTracer._primaryTarget, tracer.samples, spent, now);
  } else if (!rest) {
    if (!idle && !noise.busy) {
      if (tracer.samples > 1 && probeLag(now)) return;
      kind = 'tiles'; tracer.pausePathTracing = false; tracer.renderToCanvas = false;
      for (let i = portion(), from = n; i > 0 && !tracer.isCompiling; i--) { tracer.renderSample(); sentTiles++; if (noise.due(tracer.samples)) { noise.measure(tracer.samples); kind = 'mixed'; break; } if (Math.floor(tracer.samples) >= cfg.n || Math.floor(tracer.samples) > from + 24 || (Number.isInteger(tracer.samples) && now - rescue.at > (rescue.kept ? 40e3 : 8e3))) break; }
      if (tracer.isCompiling) { tracer.renderSample(); dirty = Math.max(dirty, 1); }
    }
  }
  if (!stopped && tracer.samples > 1 && Number.isInteger(tracer.samples) && tracer.samples !== rescue.kept?.n && now - rescue.at > (rescue.kept ? 40e3 : 8e3)) rescue.save(tracer._pathTracer._alpha ? tracer._pathTracer._latest : tracer._pathTracer._primaryTarget, tracer.samples, spent, now);
  if (checkShaders()) return;
  if (dirty || (n !== shownN && now - shownAt > (turbo() ? 800 : 300))) { if (dirty) dirty--; shownN = n; shownAt = now; blit(); kind = kind && 'mixed'; }
  if (kind) watch(kind);
  if (now - uiAt > 150 || idle) { uiAt = now; renderUi(now, fin && !netOff && d.final !== n); }
}

/* ---------- render w częściach ---------- */
// Powyżej cfg.split pikseli na bok obraz liczy się po kawałku (parts.js), więc karta trzyma zawsze tyle samo danych.
// Z cfg.tile obraz zawsze dzieli się na kafelki tej wielkości i liczy je po kolei.
function splitUp() { dropParts(); const tile = !probe && cfg.tile; if (!tile && cfg.w <= cfg.split && cfg.h <= cfg.split) return; parts = new Parts(renderer, cfg.w, cfg.h, tile || cfg.split, tile ? cfg.order : '', cfg.level ? cfg.block : 1); sheet.width = cfg.w; sheet.height = cfg.h; parts.sheet = sheet.getContext('2d'); parts.moved = -1e9; parts.fresh = true; sheet.hidden = false; $('stage').classList.add('parted'); }
function tileMark() { // ramka wokół kafelka, który się teraz liczy; nie trafia do zapisanego obrazu
  const P = parts, p = P?.order && !stopped && !P.cur?.scout && P.cur, el = $('tile'); el.hidden = !p; if (!p) return; const s = shown();
  Object.assign(el.style, { left: s.x + p.x * s.k + 'px', top: s.y + p.y * s.k + 'px', width: p.iw * s.k + 'px', height: p.ih * s.k + 'px' });
}
function dropParts() { if (!parts) return; parts.dispose(); parts = null; tileMark(); sheet.width = sheet.height = 1; sheet.hidden = true; $('stage').classList.remove('parted'); }
function workParts(now, gap) {
  const P = parts, pt = tracer._pathTracer, tag = P.list.map(p => p.n).join(), clean = cleanOn() && P.final === tag, k = +$('bloom').value / 100, look = { clean, bloom, k, size: $('bsize').value / 100, limit: $('bedge').value / 100 }, end = !P.cur && !P.busy && !P.next(cfg.n);
  const fin = (stopped || end) && !P.busy && P.final !== tag && P.list.every(p => p.mean) && wantsNet(); if (!fin && neural?.job) { neural.cancel(); denoiser.reset(true); }
  if (!stopped && !end && P.begun) spent += gap; if (pt.samples > 0) P.begun = true;
  if (fence || P.busy) return;
  let kind = '';
  if (P.fresh || P.moved > 0) { // szybki podgląd całego kadru, zanim policzą się części
    if (P.fresh || dirty) { shadows(true); reflect(); renderer.setRenderTarget(null); renderer.render(scene, camera); P.sheet.drawImage(canvas, 0, 0, P.W, P.H); if (dirty) dirty--; if (loupeOn) drawLoupe(); }
    if (P.fresh) { P.fresh = false; return; } if (now - P.moved < 350) return partsUi(now, false); P.moved = -1e9; P.key = '';
  }
  const key = [clean, k, k && look.size, k && look.limit].join(); if (key !== P.key) { P.key = key; P.job = null; if (k) bloom.wipe(); P.refresh(look); }
  P.settle(end || stopped ? Infinity : now); if (P.job) { P.step(Math.min(12, Math.max(3, Math.round(9e5 / (P.w * P.h)))), plainDraw, P.sheet); kind = 'mixed'; dirty = Math.max(dirty, 1); }
  if (dirty) { dirty--; if (loupeOn) drawLoupe(); }
  if (fin) { if (!P.job && !(smooth() && now - touchedAt < 250)) kind = netParts(tag); }
  else if (!stopped && !(smooth() && now - touchedAt < 250)) {
    const next = P.cur || P.next(cfg.n);
    if (!P.cur && next && (P.cur = k && P.order && !P.glow ? P.scout() : next)) { // następna część wraca na kartę razem z tym, co już policzyła
      freeView(); P.aim(camera, P.cur); tracer.camera = P.eye; tracer.updateCamera(); aimTracer(); tracer._queueReset = false; pt.reset(); denoiser.reset(true); P.load(P.cur, pt); if (cfg.level && !P.cur.scout) { noise.reset(P.grid ||= new Grid(P.W, P.H, cfg.block, P.low)); noise.block(cell(P.cur)); } P.since = now;
    }
    const c = P.cur;
    if (c && !kind && c.n && probeLag(now)) return;
    if (c) {
      const full = () => pt.samples >= c.goal || (Number.isInteger(pt.samples) && pt.samples > c.n && now - P.since > 20e3);
      if (!full()) {
        kind = kind ? 'mixed' : 'tiles'; tracer.pausePathTracing = false; tracer.renderToCanvas = false;
        for (let i = portion(); i > 0 && !tracer.isCompiling; i--) { tracer.renderSample(); sentTiles++; if (full()) break; }
      }
      if (!tracer.isCompiling && full() && Number.isInteger(pt.samples)) finishPart(c, look);
    }
  }
  if (checkShaders()) return;
  if (kind) watch(kind);
  if (now - uiAt > 150 || end) { uiAt = now; partsUi(now, end && !P.job && !fin, fin); }
}
const cell = p => [p.x / cfg.block, (parts.H - p.y - parts.h - parts.low) / cfg.block]; // miejsce części w siatce kawałków
async function finishPart(c, look) {
  const P = parts, n = tracer._pathTracer.samples; if (n > c.n) P.pace = Math.max(1, (performance.now() - P.since) / (n - c.n)); const mean = tracer._pathTracer._alpha ? tracer._pathTracer._latest || tracer.target : tracer._pathTracer._primaryTarget;
  if (c.scout) { if (await P.save(c, n, mean)) { P.cur = null; P.glow = c; P.refresh(look); pump(); } return; }
  const g = P.grid, a = c.oldN, id = P.id, r = P.rect(c); let got = null;
  if (g && a && n >= a * 1.25) { P.busy = true; try { got = await noise.read(mean.texture, P.upload(c.old), n, a, P.w, P.h, [0, Math.max(0, -r.y)], [c.iw, P.h]); } catch (e) { console.warn(e); } if (id !== P.id) return; }
  if (await P.save(c, n, mean)) {
    if (g && (!a || n >= a * 2)) { c.old = halves(c.mean); c.oldN = n; }
    if (got) { g.put(got.d, got.cols, got.rows, ...cell(c), n); g.judge(cfg.level, !!P.order); for (const p of P.list) p.clean = g.all(...cell(p), P.w / cfg.block, P.h / cfg.block); }
    P.cur = null; P.refresh(look, c); pump(); }
}
function partsUi(now, end, fin) {
  const P = parts, max = cfg.n, clean = cfg.level && P.grid ? P.grid.clean : 0, s = P.order ? P.whole(max, tracer._pathTracer.samples) : P.share(max, tracer._pathTracer.samples), all = P.list.every(p => p.mean);
  put($('rtext'), tracer.isCompiling ? compiling() : fin ? netText() : end ? doneText(clean) : P.order ? 'Kafelek ' + Math.min(P.list.length, P.ready(max).length + 1) + ' z ' + P.list.length + left() : cfg.level && P.least ? cleanText(clean, P.passes(tracer._pathTracer.samples)) + left() : max === Infinity ? (P.least ? 'Próbka ' + P.least : 'Pierwsza próbka ' + Math.round(P.ahead * 100) + '%') + (stopped ? '' : ', ' + long(Math.round(spent)).replace(',0', '')) : (stopped ? '' : 'Render ') + Math.floor(s * 100) + '%' + left());
  cleanUi(all && (stopped || end || fin)); $('rsave').hidden = !canSave || !(all || P.order) || fin || !(stopped || end); $('stop').hidden = end || tracer.isCompiling; $('rfill').style.width = end ? '100%' : (P.order ? s : cfg.level ? clean : max === Infinity ? P.ahead : s) * 100 + '%'; settled(end); tileMark();
}
function cleanUi(on) { const b = $('rclean'), c = cleanOn(); b.hidden = !on || !!netOff || (c && !stopped); b.setAttribute('aria-pressed', c); } // po skończonym renderze obraz odszumia się sam, więc przycisk nie jest już potrzebny
const put = (el, t) => { if (el.shown === t && el.textContent) return; el.shown = t; const [main, small] = t.split('\n'); el.textContent = main; if (small) { const e = document.createElement('small'); e.textContent = small; el.append(e); } }; // po znaku nowej linii: mniejszy dopisek pod spodem
const cleanText = (share, n) => 'Czyste ' + Math.floor(share * 100) + '%, próbka ' + n;
const doneText = share => 'Gotowe w ' + long(spent) + (cfg.level && share < 0.999 ? ', czyste ' + Math.floor(share * 100) + '%' : ''); // skończyły się próbki, zanim szum spadł wszędzie
const percent = v => v.toFixed(v < 10 ? 1 : 0).replace('.', ',') + '%';
function probeUi(fin) { // test na fragmencie
  const v = noise.grid?.level, end = over(), now = v == null ? 'Mierzę szum…' : 'Szum ' + percent(v);
  put($('rtext'), tracer.isCompiling ? compiling() : fin ? netText() : probe.find ? now + (v == null ? '' : '\npróbka ' + Math.floor(tracer.samples)) : end ? 'Tak wygląda szum ' + percent(cfg.level) : now + (v == null ? '' : ', cel ' + percent(cfg.level)));
  $('stop').hidden = !probe.find || v == null || tracer.isCompiling; put($('stop'), 'Stop, przyjmij'); $('rsave').hidden = true;
  const b = $('rclean'); b.hidden = !!netOff || tracer.isCompiling || (probe.find ? v == null : !end); b.setAttribute('aria-pressed', probe.clean); $('rfill').style.width = end ? '100%' : 0; settled(end && !fin);
}
function renderUi(now, fin) {
  if (probe) return probeUi(fin); const share = noise.grid?.clean || 0;
  const max = cfg.n, n = Math.min(max, Math.floor(tracer.samples)), end = over();
  put($('rtext'), tracer.isCompiling ? compiling() : fin ? netText() : end ? doneText(share) : cfg.level && n ? cleanText(share, n) + left() : max === Infinity ? (n ? 'Próbka ' + n : 'Pierwsza próbka ' + Math.round(tracer.samples % 1 * 100) + '%') + (stopped ? '' : ', ' + long(Math.round(spent)).replace(',0', '')) : (stopped ? '' : 'Render ') + Math.floor(n / max * 100) + '%' + left());
  cleanUi(n >= 1 && (stopped || end)); $('rsave').hidden = !canSave || fin || !(stopped || end); $('stop').hidden = end || tracer.isCompiling;
  $('rfill').style.width = end ? '100%' : cfg.level && n ? share * 100 + '%' : max === Infinity ? (n ? 0 : tracer.samples % 1 * 100) + '%' : n / max * 100 + '%';
  settled(end && !fin);
}
function settled(end) { // po skończonym renderze telefon może od razu wygasić ekran po swoim zwykłym czasie
  if (!end) { if (finished && !stopped) { finished = false; clearTimeout(sleepTimer); awake(true); } }
  else if (!finished) { 
    finished = true; peek(); if (/liczy dalej/.test($('msg').textContent)) say(''); if (probe || stopped) { sleepTimer = setTimeout(() => awake(false), 5 * 60e3); return; } clearTimeout(sleepTimer); awake(false);
    const pt = tracer._pathTracer; if (!parts && !rescue.busy && rescue.kept?.n !== tracer.samples) rescue.save(pt._alpha ? pt._latest : pt._primaryTarget, tracer.samples, spent, performance.now()); // przy zgaszonym ekranie telefon może zabrać kartę, a obraz ma czekać na zapis
  }
}
function draw(now) {
  requestAnimationFrame(draw); if (!gone) oneFrame(now);
}
// Po puszczeniu palca obraz dojeżdża około pół sekundy, tak samo przy każdej liczbie klatek na sekundę, i staje do końca,
// żeby cienie na nieruchomym obrazie nie czekały na ruch, którego już nie widać.
let freed = 0; orbit.addEventListener('start', () => { freed = 0; }); orbit.addEventListener('end', () => { freed = performance.now(); });
function glide(now, gap) {
  const stop = freed && now - freed > 450; orbit.dampingFactor = 1 - Math.exp(-Math.max(0.001, gap) / 0.08); if (stop) { orbit.enableDamping = false; freed = 0; } orbit.update(); orbit.enableDamping = true;
}
// Podgląd kompiluje shadery w chwili rysowania i strona wtedy stoi. Gdy pojawia się rodzaj materiału, którego karta jeszcze nie
// miała, najpierw widać komunikat, a dopiero w następnej klatce zaczyna się rysowanie.
const known = new Set(), brewText = 'Kompiluję shadery…'; let mixed = false, brew = 0, brewTill = 0;
function recipes() {
  const all = new Set(['podłoże ' + $('floor').value + (radius() > 0)]);
  for (const o of model.meshes) if (o.visible) for (const m of [o.material].flat()) {
    const on = Object.keys(m).filter(k => m[k]?.isTexture), some = ['transmission', 'clearcoat', 'sheen', 'iridescence', 'anisotropy', 'dispersion', 'alphaTest'].filter(k => m[k] > 0);
    all.add([m.type, m.side, m.transparent, m.vertexColors, m.flatShading, on, some, o.isSkinnedMesh, o.isInstancedMesh, Object.keys(o.geometry.morphAttributes).length, Object.keys(o.geometry.attributes)].join());
  }
  return all;
}
function brewing(now) { // true: w tej klatce jeszcze nie rysować
  if (brew) return --brew > 0;
  if (!mixed || !model || !dirty) return false; mixed = false; const fresh = [...recipes()].filter(k => !known.has(k)); if (!fresh.length) return false;
  fresh.forEach(k => known.add(k)); if (!$('msg').textContent) say(brewText); brew = 3; brewTill = now + 700; return true;
}
function oneFrame(now) {
  const gap = (now - then) / 1000, dt = Math.min(0.1, gap); then = now; glide(now, gap); if (brewTill && now > brewTill && !brew) { brewTill = 0; if ($('msg').textContent === brewText) say(''); }
  if (rendering) { if (ready) try { parts ? workParts(now, gap) : work(now, gap); } catch (e) { failRender(e); } return; }
  if (model?.playing) { model.mixer.update(dt * $('speed').value); timeUi(); if (mark.visible) marker(); touch(); }
  if (gap > 0.045) views = Math.max(1, views * 0.7), shade.per = Math.max(4, shade.per * 0.7); else if (gap < 0.024) views = Math.min(16, views + 0.5), shade.per = Math.min(32, shade.per + 0.5); // ile widoków na klatkę, żeby podgląd szedł płynnie
  if (!brewing(now)) paint(now);
}
// ogniskowa jak w aparacie pełnoklatkowym: dłuższy bok kadru odpowiada 36 mm
let lens = 35;
try { const c = JSON.parse(localStorage.getItem('kamera')); if (c?.lens >= 12 && c.lens <= 200) { lens = c.lens; $('keep').checked = c.keep !== false; } $('calm').checked = c?.calm === true; if (c?.blur > 0 && c.blur <= 100) $('blur').value = c.blur; } catch { /* zostaje 35 mm */ }
function saveLens() { try { localStorage.setItem('kamera', JSON.stringify({ lens, keep: $('keep').checked, calm: $('calm').checked, blur: +$('blur').value })); } catch { /* bez pamięci też działa */ } }
$('keep').onchange = saveLens; $('calm').onchange = () => { saveLens(); touch(); };
const fit = () => { const half = THREE.MathUtils.degToRad(camera.fov / 2); return Math.sin(Math.min(half, Math.atan(Math.tan(half) * camera.aspect))); };
function optics(aspect, keep) {
  const was = fit();
  camera.fov = 2 * THREE.MathUtils.radToDeg(Math.atan((aspect >= 1.5 ? 36 / aspect : aspect >= 1 ? 24 : aspect > 2 / 3 ? 24 / aspect : 36) / 2 / lens)); camera.aspect = aspect;
  if (keep) camera.position.sub(orbit.target).multiplyScalar(was / fit()).add(orbit.target); // model zostaje tej samej wielkości w kadrze
  camera.updateProjectionMatrix();
}
$('lenses').innerHTML = [18, 24, 35, 50, 85, 135].map(v => `<button data-f="${v}">${v}</button>`).join('');
function lensUi() { $('lens').value = lens; $('lens-out').textContent = lens + ' mm'; for (const b of $('lenses').children) b.setAttribute('aria-pressed', +b.dataset.f === lens); }
function setLens(mm) { framed = framed && $('keep').checked; lens = Math.min(200, Math.max(12, Math.round(mm) || 35)); optics(camera.aspect, $('keep').checked); lensUi(); saveLens(); touch(); tracerCamera(); }
$('lens').oninput = e => setLens(+e.target.value);
$('lenses').onclick = e => { const b = e.target.closest('button'); if (b) setLens(+b.dataset.f); };
function resize() {
  let w = $('stage').clientWidth, h = $('stage').clientHeight; if (!w || !h) return;
  if (rendering) markLoupe();
  const crop = !rendering && (picking || $('s-ratio').value !== 'view' && !$('gizmo').checked), st = canvas.style; $('stage').classList.toggle('cropped', crop);
  st.left = st.top = st.width = st.height = ''; if (!rendering && !picking) viewAspect = w / h;
  if (crop) { // podgląd dokładnie w proporcjach renderu, nad paskiem animacji
    const H = h - (picking ? $('pickbar').offsetHeight + 24 : $('anim').hidden ? 0 : $('anim').offsetHeight + 16), k = picking ? picking.W / picking.H : ratio(), W = w; [w, h] = W / H > k ? [Math.round(H * k), H] : [W, Math.round(W / k)];
    st.left = (W - w) / 2 + 'px'; st.top = (H - h) / 2 + 'px'; st.width = w + 'px'; st.height = h + 'px';
  }
  const aspect = rendering ? (probe ? probe.W / probe.H : cfg.w / cfg.h) : w / h; if (rendering) [w, h] = parts ? [parts.w, parts.h] : [cfg.w, cfg.h]; // render ma własny rozmiar, więc obrót telefonu go nie przerywa
  renderer.setPixelRatio(rendering ? 1 : Math.min(devicePixelRatio, 2));
  if (canvas.clientWidth && renderer.domElement.width === Math.floor(w * renderer.getPixelRatio()) && renderer.domElement.height === Math.floor(h * renderer.getPixelRatio()) && camera.aspect === (rendering ? aspect : w / h)) return; gizmoFit();
  renderer.setSize(w, h, false); optics(rendering ? aspect : w / h, true); if (framed && !rendering && !picking) look(); touch(); tracerCamera();
}
const sizes = new ResizeObserver(() => { resize(); pickUi(); }); sizes.observe($('stage'));

/* ---------- pliki ---------- */
async function openFiles(list) {
  let files = [...list]; if (!files.length) return; const zip = files.find(f => extOf(f.name) === 'zip'), id = loadId;
  if (zip) { say('Rozpakowuję ' + zip.name + '…'); await tick(); try { files = await unpack(files); } catch (e) { return say('Nie udało się otworzyć „' + zip.name + '”. ' + (e.message || e)); } if (id !== loadId) return; }
  const all = modelsOf(files); if (!all.length) return say(zip ? 'W tym pliku ZIP nie ma modelu, który potrafię otworzyć. Szukam STEP, STP, FBX, GLB, GLTF, OBJ lub 3MF.' : 'Tego formatu nie otworzę. Wybierz STEP, STP, FBX, GLB, GLTF, OBJ, 3MF albo ZIP z takim plikiem.');
  return openOne(all[0], files, all, zip);
}
async function openOne(main, files, all, zip) {
  const ext = extOf(main.name), extra = files.filter(f => !all.includes(f)), kind = ext === 'gltf' ? 'glb' : ['glb', 'fbx', '3mf', 'obj'].includes(ext) ? ext : 'step', name = zip ? zip.name + ' › ' + baseOf(main.name) : baseOf(main.name);
  const ok = await load(kind, name, () => ext === 'gltf' ? toGlb(main, extra) : main.arrayBuffer(), extra, { file: true });
  if (ok && all.length > 1) { // w paczce jest kilka modeli: na ekranie jest pierwszy, pozostałe czekają pod przyciskami
    const box = $('others'); box.replaceChildren(...all.slice(0, 12).map(f => { const b = document.createElement('button'); b.textContent = baseOf(f.name); b.disabled = f === main; b.onclick = () => openOne(f, files, all, zip); return b; })); $('others-box').hidden = false;
  }
  return ok;
}
// strona nie może serwować .glb ani .stp, więc przykłady leżą jako tekst
const sample = (p, b64) => async () => { const r = await fetch(here(p)); if (!r.ok) throw new Error('Przykład się nie pobrał.'); return b64 ? Uint8Array.from(atob(await r.text()), c => c.charCodeAt(0)).buffer : r.arrayBuffer(); };
const examples = { demo: keep => load('demo', 'Przykład: szkło i lustro', null, [], keep), robot: keep => load('glb', 'Przykład: robot z animacjami', sample('samples/robot.txt', true), [], keep), step: keep => load('step', 'Przykład: złożenie STEP', sample('samples/as1.txt'), [], keep) };

$('open').onclick = () => $('file').click();
$('file').onchange = e => { openFiles(e.target.files); e.target.value = ''; };
let depth = 0;
addEventListener('dragenter', e => { e.preventDefault(); depth++; $('drop').hidden = false; });
addEventListener('dragover', e => e.preventDefault());
addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('drop').hidden = true; } });
addEventListener('drop', e => { e.preventDefault(); depth = 0; $('drop').hidden = true; openFiles(e.dataTransfer.files); });

/* ---------- zapis całej sceny ---------- */
// Model i jego ułożenie zapisują się same i wracają po ponownym otwarciu strony. Światło, podłoże, ogniskowa i ustawienia renderu mają własny zapis.
// Miejsca są dwa, na plik użytkownika i na przykład, żeby zajrzenie do przykładu nie skasowało własnej sceny.
let slot = null, laid = '', laying = false;
function layout() {
  const a = model.action, i = m => model.meshes.indexOf(m), f = focus && (focus.mesh ? { mesh: i(focus.mesh), ids: focus.ids, w: focus.w.toArray() } : { point: focus.point.toArray() });
  return { n: model.meshes.length, sets: model.meshes.map(m => m.userData.set || 0), hidden: model.meshes.flatMap((m, i) => m.visible ? [] : [i]), sel: i(model.sel), scope: $('scope').value,
    turn: pivot.quaternion.toArray(), y: pivot.position.y, eye: camera.position.clone().sub(orbit.target).toArray(), target: orbit.target.toArray(), fit: fit(), framed, focus: f,
    edges: $('edges').checked, wire: $('wire').checked, bones: $('bones').checked, clip: a ? model.clips.indexOf(a.getClip()) : -1, playing: model.playing, time: a && !model.playing ? a.time : 0, speed: $('speed').value, loop: $('loop').checked };
}
function arrange(l) {
  if (l.n !== model.meshes.length) return;
  model.meshes.forEach((m, i) => { setMat(m, l.sets[i] || null); m.visible = true; }); for (const i of l.hidden) model.meshes[i].visible = false;
  $('speed').value = l.speed; $('loop').checked = l.loop;
  if (model.clips.length) {
    model.mixer.stopAllAction(); model.action = null; startClip(l.clip < model.clips.length ? l.clip : -1);
    if (model.action && !l.playing) { model.playing = false; model.action.time = l.time; model.mixer.update(0); } animUi();
  }
  for (const k of ['edges', 'wire', 'bones']) $(k).checked = l[k]; drawEdges(); wire(); if (model.skeleton) model.skeleton.visible = l.bones;
  pivot.quaternion.fromArray(l.turn); settle(); pivot.position.y = l.y; pivot.updateMatrixWorld(true); applyScene();
  orbit.target.fromArray(l.target); camera.position.fromArray(l.eye).multiplyScalar(l.fit / fit()).add(orbit.target); orbit.update(); framed = l.framed; // na innym ekranie model zostaje tej samej wielkości w kadrze
  const f = l.focus; focus = !f ? null : f.point ? { point: new THREE.Vector3(...f.point) } : { mesh: model.meshes[f.mesh], ids: f.ids, w: new THREE.Vector3(...f.w) };
  $('scope').value = l.scope; select(model.meshes[l.sel] || null); drawParts(); changed(true);
}
async function remember(kind, name, buf, extra, ex) {
  const id = loadId, to = ex ? 'przyklad' : 'plik';
  try { await store({ [to]: ex ? { ex, name } : { kind, name, file: new Blob([buf]), extra }, [to + '-uklad']: null, ostatni: to }); if (id === loadId) { slot = to; laid = ''; } } catch (e) {
    console.warn(e); if (id !== loadId) return; const t = 'Model działa, ale przeglądarka nie dała rady go zapamiętać. Po odświeżeniu strony trzeba go będzie otworzyć ponownie.'; say(t); setTimeout(() => { if ($('msg').textContent === t) say(''); }, 9000);
  }
  ownUi();
}
async function saveLayout() {
  if (!slot || !model || laying) return; const s = JSON.stringify(layout()); if (s === laid) return;
  laying = true; try { await store({ [slot + '-uklad']: s }); laid = s; } catch (e) { console.warn(e); } laying = false;
}
setInterval(saveLayout, 1000); document.addEventListener('visibilitychange', () => { if (document.hidden) saveLayout(); });
const risky = on => { try { on ? localStorage.setItem('wraca', 1) : localStorage.removeItem('wraca'); } catch { /* bez pamięci też działa */ } };
addEventListener('pagehide', () => { saveLayout(); risky(false); }); // znak zostaje tylko wtedy, gdy strona padła przy wczytywaniu
async function bringBack(from) {
  const id = loadId, [rec, l] = await recall(from, from + '-uklad'); if (!rec || id !== loadId) return !!rec;
  const keep = { slot: from, layout: l && JSON.parse(l) }; risky(true);
  const ok = rec.ex ? await examples[rec.ex](keep) : await load(rec.kind, rec.name, () => rec.file.arrayBuffer(), rec.extra, keep);
  setTimeout(() => risky(false), 4000); if (ok) store({ ostatni: from }).catch(() => {}); return ok || loadId !== id + 1;
}
async function comeBack() { // po otwarciu strony: ostatnia scena, a gdy jej nie ma, przykład
  let last = null, fell = false; try { [last] = await recall('ostatni'); fell = !!localStorage.getItem('wraca'); } catch (e) { console.warn(e); }
  if (loadId) return; risky(false);
  if (last && !fell) try { if (await bringBack(last)) return; } catch (e) { console.warn(e); }
  if (loadId > 1) return; const failed = $('msg').textContent; await examples.demo();
  if (last) say(fell ? 'Ostatnia scena nie wczytała się do końca, więc jej nie otwieram. Wrócisz do niej w zakładce Plik.' : failed, 'own');
}
async function ownUi() { // droga powrotu do własnego pliku, gdy na ekranie jest coś innego
  let rec = null; if (slot !== 'plik') try { [rec] = await recall('plik'); } catch { /* bez pamięci też działa */ }
  $('own').hidden = !rec || slot === 'plik'; if (rec) $('own').textContent = 'Wróć do: ' + rec.name;
}
$('own').onclick = () => bringBack('plik').catch(e => { console.warn(e); say('Nie udało się wczytać zapisanej sceny. Otwórz plik ponownie.'); });

/* ---------- zapis obrazu ---------- */
let downloads = null, shelf = []; // shelf: rendery zapamiętane przez dawny automatyczny zapis; nowe już nie dochodzą, a lista znika, gdy jest pusta
const plainName = () => model.name.replace(/\.\w+$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '-');
function picture() { // to, co widać: gotowy render albo podgląd
  if (parts && ready) { for (let i = 0; i < 2; i++) { if (parts.job) parts.step(1e6, plainDraw, parts.sheet); parts.settle(Infinity); } } else if (rendering && ready) blit(); else paint(performance.now(), true);
  return new Promise(r => shot().toBlob(r, 'image/png'));
}
const shortly = (t, to) => { say(t, to); setTimeout(() => { if ($('msg').textContent === t) say(''); }, to ? 10e3 : 6000); };
function shelfUi() {
  $('shelf').hidden = !shelf.length;
  $('shelf').querySelector('ul').replaceChildren(...shelf.map(s => {
    const li = document.createElement('li'), img = new Image(), box = document.createElement('div'), b = document.createElement('b'), row = document.createElement('div'), button = (t, f) => { const x = document.createElement('button'); x.textContent = t; x.onclick = f; row.append(x); };
    img.src = s.small; img.alt = ''; b.textContent = s.name; row.className = 'row';
    if (downloads) button('Zapisz', async () => { try { const [data] = await recall(s.id); if (!data) throw new Error('Brak obrazu w pamięci'); await downloads.save({ filename: s.name, data }); } catch (e) { console.warn(e); if (!e?.code) shortly('Nie udało się odczytać tego renderu.'); } });
    button('Usuń', async () => { const list = shelf.filter(x => x !== s); try { await store({ [s.id]: null, rendery: list }); shelf = list; shelfUi(); } catch (e) { console.warn(e); shortly('Nie udało się usunąć renderu.'); } });
    box.append(b, s.w + ' × ' + s.h + ' px, ' + new Date(s.t).toLocaleString('pl', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), row); li.append(img, box); return li;
  }));
}
recall('rendery').then(([list]) => { if (list) { shelf = list; shelfUi(); } }).catch(e => console.warn(e));

/* ---------- sterowanie ---------- */
document.querySelectorAll('[data-ex]').forEach(b => { b.onclick = () => examples[b.dataset.ex]({ ex: b.dataset.ex }); });
document.querySelectorAll('[data-v]').forEach(b => { b.onclick = () => look(b.dataset.v); });
document.querySelectorAll('#tabs button').forEach(b => { b.setAttribute('aria-expanded', false); b.onclick = () => openTab(b.getAttribute('aria-expanded') === 'true' ? '' : b.dataset.tab); });
function openTab(t) { // zakładki na wąskim ekranie; ponowne dotknięcie zamyka panel
  $('panel').classList.toggle('open', !!t); $('panel').scrollTop = 0;
  document.querySelectorAll('#panel section').forEach(x => x.classList.toggle('on', x.dataset.t === t));
  document.querySelectorAll('#tabs button').forEach(x => x.setAttribute('aria-expanded', x.dataset.tab === t));
}
$('fit').onclick = () => look();
document.querySelectorAll('[data-r]').forEach(b => { b.onclick = () => { if (!model) return; keepTurn(); pivot.rotateOnWorldAxis(new THREE.Vector3(b.dataset.r === 'x', b.dataset.r === 'y', b.dataset.r === 'z'), Math.PI / 2); turned(true); }; });
$('r0').onclick = () => { if (!model) return; keepTurn(); pivot.rotation.set(model.base, 0, 0); settle(); look(); };
$('rback').onclick = backTurn;
$('fall').onchange = () => { try { localStorage.setItem('grawitacja', +$('fall').checked); } catch { /* bez pamięci też działa */ } if ($('fall').checked && model) { keepTurn(); turned(false, true); } };
try { $('fall').checked = localStorage.getItem('grawitacja') === '1'; } catch { /* jw. */ }
$('gizmo').onchange = async e => { if (e.target.checked && rendering) await setMode(false); gizmoUi(); };
$('m-live').onclick = () => setMode(false); $('m-render').onclick = openSetup;
$('again').onclick = openSetup;
// Nazwa zakładki w każdym tekście („w zakładce Kamera”) sama staje się linkiem, także w tekstach dodanych później.
// data-to na elemencie z tekstem wskazuje konkretne ustawienie; bez niego otwiera się początek zakładki.
const tabLinks = new RegExp('(zakład(?:ka|ki|kę|ką|ce)\\s+)(' + [...$('tabs').children].map(b => b.textContent).join('|') + ')(?![\\p{L}])', 'iu');
function linkTabs(root) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), found = []; if (root.nodeType === 3) found.push(root); while (walk.nextNode()) found.push(walk.currentNode);
  for (const node of found) {
    const m = tabLinks.exec(node.data); if (!m || !node.parentElement || node.parentElement.closest('button,script,style,textarea,select')) continue;
    const name = node.splitText(m.index + m[1].length), rest = name.splitText(m[2].length), b = document.createElement('button'), home = node.parentElement.closest('[data-to]');
    b.type = 'button'; b.className = 'link'; b.textContent = m[2]; b.onclick = () => follow(b, home?.dataset.to); name.replaceWith(b); linkTabs(rest);
  }
}
async function follow(b, id) {
  const tab = [...$('tabs').children].find(x => x.textContent.toLowerCase() === b.textContent.toLowerCase()).dataset.tab;
  if (rendering && !b.nextElementSibling?.matches('.sure')) { // niezapisanego renderu nie kończy jedno przypadkowe dotknięcie
    const n = document.createElement('span'); n.className = 'sure'; n.textContent = ' (to zamknie render, dotknij jeszcze raz)'; b.after(n); setTimeout(() => n.remove(), 5000); return;
  }
  resume = false; $('setup').close(); if (rendering) await setMode(false); openTab(tab); const to = id && $(id), row = to?.closest('.fld') || to; if (!row || row.closest('[hidden]')) return;
  setTimeout(() => { row.scrollIntoView({ block: 'center' }); to.focus({ preventScroll: true }); row.classList.remove('here'); void row.offsetWidth; row.classList.add('here'); }, 80);
}
new MutationObserver(all => { for (const c of all) if (c.type === 'characterData') linkTabs(c.target); else c.addedNodes.forEach(n => { if (n.isConnected) linkTabs(n); }); }).observe(document.body, { childList: true, characterData: true, subtree: true }); linkTabs(document.body);
for (const name of ['bloom', 'bsize', 'bedge']) { $(name).oninput = $('s-' + name).oninput = e => { setBloom(e.target.value, name); touch(); if (e.target.id === name) { peek(8000); $('rbar').classList.add('live'); e.target.closest('.fld').classList.add('on'); } }; $(name).onchange = () => { solid(); setupUi(); }; }
function solid() { $('rbar').classList.remove('live'); document.querySelectorAll('#rbar .on').forEach(x => x.classList.remove('on')); } // przy przesuwaniu suwaka reszta paska znika, żeby było widać obraz
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, solid);
$('rclean').onclick = () => { if (probe) { probe.clean = !probe.clean; if (probe.find && stopped !== probe.clean) stop(probe.clean); } else if (stopped) trial = !trial; else { $('clean').checked = !$('clean').checked; $('clean').onchange(); } dirty = 3; };
$('clean').onchange = () => { if (stopped) trial = $('clean').checked; $('s-clean').checked = $('clean').checked; setupUi(); touch(); };
$('lupa').onclick = () => { if (!locked) lockView(true); loupe(!loupeOn); if (loupeOn) $('rbar').classList.add('away'); };
$('loupe-x').onclick = () => { spot.mag = { 3: 5, 5: 10, 10: 3 }[spot.mag]; $('loupe-x').textContent = '×' + spot.mag; markLoupe(); dirty = Math.max(dirty, 2); };
{ // okno lupy można przeciągnąć w inne miejsce
  let from = null; const box = $('loupe');
  box.addEventListener('pointerdown', e => { if (e.target === $('loupe-x')) return; from = [e.clientX - box.offsetLeft, e.clientY - box.offsetTop]; box.setPointerCapture(e.pointerId); });
  box.addEventListener('pointermove', e => { if (!from) return; const S = $('stage'), fit = (v, max) => Math.min(max, Math.max(0, v)) + 'px'; box.style.right = 'auto'; box.style.left = fit(e.clientX - from[0], S.clientWidth - box.offsetWidth); box.style.top = fit(e.clientY - from[1], S.clientHeight - box.offsetHeight); });
  box.addEventListener('pointerup', () => { from = null; }); box.addEventListener('pointercancel', () => { from = null; });
}
$('opts').onclick = $('rtext').onclick = () => $('rbar').classList.contains('away') ? peek(8000) : $('rbar').classList.add('away');
$('stop').onclick = () => probe ? endProbe(noise.grid?.level) : stop(!stopped);
$('back').onclick = () => probe ? endProbe() : setMode(false);
$('unlock').onclick = () => { lockView(!locked); if (!locked) shortly('Ustaw ujęcie. Zablokuje się samo chwilę po puszczeniu.'); peek(locked ? 1500 : 4000); };
$('rbar').addEventListener('pointerdown', () => peek(8000));
$('mats').onclick = e => { const b = e.target.closest('button'); if (b) assign(() => ({ key: b.dataset.m })); };
$('color').oninput = e => assign(s => s ? { ...s, color: e.target.value } : undefined, 'color');
$('rough').oninput = e => assign(s => s ? { ...s, rough: +e.target.value } : undefined, 'rough');
$('ior').oninput = e => assign(s => s ? { ...s, ior: +e.target.value } : undefined, 'ior');
for (const i of ['color', 'rough', 'ior']) $(i).onchange = () => { const u = model.undo.at(-1); if (u) u.merge = null; };
$('scope').onchange = () => model && matUi();
$('undo').onclick = undo;
$('env').onchange = pickEnv; $('turn').oninput = () => { turnLight(+$('turn').value); touch(); }; $('glow').oninput = () => { applyScene(); touch(); }; $('glow').onchange = $('turn').onchange = () => { changed(); saveScene(); }; $('bg').onchange = () => { applyScene(); changed(); saveScene(); };
for (const i of ['st-color', 'st-light', 'st-power']) { $(i).oninput = () => { applyScene(); touch(); }; $(i).onchange = () => { changed(true); saveScene(); }; }
$('ffade').oninput = $('ftint').oninput = $('frefl').oninput = $('fmat').oninput = () => { applyScene(); touch(); }; $('ffade').onchange = $('ftint').onchange = $('frefl').onchange = $('fmat').onchange = () => { changed(true); saveScene(); };
for (const w of ['light', 'dark']) { $('f-' + w).oninput = e => { own[w] = e.target.value; applyScene(); touch(); }; $('f-' + w).onchange = $('ftint').onchange; }
$('f-auto').onchange = () => { const on = $('f-auto').checked; $('l-step').hidden = on; if (!on && !(parseFloat($('f-step').value) > 0)) $('f-step').value = +stepFor(model?.mm || 10).step.toPrecision(3); applyScene(); changed(true); saveScene(); if (!on) $('f-step').focus(); }; // po wyłączeniu zaczyna się od oczka dobranego do modelu
$('f-step').oninput = () => { applyScene(); touch(); }; $('f-step').onchange = () => { if (!(parseFloat($('f-step').value) > 0)) $('f-step').value = ''; applyScene(); changed(true); saveScene(); };
$('f-reset').onclick = () => { own = {}; applyScene(); changed(true); saveScene(); };
$('floor').onchange = () => { applyScene(); changed(true); saveScene(); };
$('edges').onchange = () => model && drawEdges(); $('wire').onchange = () => model && wire();
$('bones').onchange = e => { if (model?.skeleton) model.skeleton.visible = e.target.checked; touch(); };
$('find').oninput = () => model && drawParts();
$('parts').onclick = e => {
  const b = e.target.closest('button'), li = b?.parentNode; if (!li) return; const m = model.meshes[li.dataset.i];
  if (b === li.firstChild) return select(m === model.sel ? null : m);
  m.visible = !m.visible; drawParts(); changed(true);
};
$('showall').onclick = () => { model.meshes.forEach(m => { m.visible = true; }); drawParts(); changed(true); };
$('play').onclick = togglePlay; $('clip').onchange = e => startClip(+e.target.value);
$('loop').onchange = e => { if (model?.action) model.action.setLoop(e.target.checked ? THREE.LoopRepeat : THREE.LoopOnce, Infinity); };
$('seek').oninput = e => { const a = model?.action; if (!a) return; model.playing = false; a.paused = false; a.enabled = true; a.play(); a.time = e.target.value * a.getClip().duration * 0.9999; model.mixer.update(0); animUi(); marker(); changed(true); };

let downAt = null; const ray = new THREE.Raycaster();
canvas.addEventListener('pointerdown', e => { downAt = aiming ? null : [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', e => {
  if (rendering) return;
  if (!model || !downAt || gizmo.dragging || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return;
  const r = canvas.getBoundingClientRect(); ray.ndc = new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2); ray.setFromCamera(ray.ndc, camera);
  const hit = ray.intersectObjects(model.meshes.filter(m => m.visible), false)[0]; select(hit ? hit.object : null);
  document.querySelector('#parts [aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
});
// gesty na ekranie renderu, gdy ujęcie jest zablokowane
const fingers = new Map(); let moved = false, tapTimer = 0;
const at = e => { const r = $('stage').getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
canvas.addEventListener('pointerdown', e => { if (!rendering) return; if (!fingers.size) moved = false; fingers.set(e.pointerId, at(e)); if (fingers.size > 1) moved = true; if (locked) canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', e => {
  const old = fingers.get(e.pointerId); if (!rendering || !old) return;
  const now = at(e); if (!moved && Math.hypot(now[0] - old[0], now[1] - old[1]) < 8) return; moved = true;
  if (locked && loupeOn && fingers.size === 1) { const s = shown(); moveSpot(spot.x + (now[0] - old[0]) / s.k, spot.y + (now[1] - old[1]) / s.k); }
  else if (locked && fingers.size === 1) setZoom(zoom.k, zoom.x + now[0] - old[0], zoom.y + now[1] - old[1]);
  else if (locked && fingers.size === 2) {
    const other = [...fingers].find(([id]) => id !== e.pointerId)[1], d = p => Math.hypot(p[0] - other[0], p[1] - other[1]), mid = p => [(p[0] + other[0]) / 2, (p[1] + other[1]) / 2];
    const m0 = mid(old), m1 = mid(now); setZoom(zoom.k, zoom.x + m1[0] - m0[0], zoom.y + m1[1] - m0[1]); zoomAt(zoom.k * d(now) / Math.max(20, d(old)), ...m1);
  }
  fingers.set(e.pointerId, now);
});
const lift = e => {
  if (!fingers.delete(e.pointerId) || !rendering || moved || e.type === 'pointercancel') return;
  const p = at(e);
  if (loupeOn && locked) return spotAt(p);
  if (tapTimer) { clearTimeout(tapTimer); tapTimer = 0; if (locked) zoom.k > 1 ? setZoom(1, 0, 0) : zoomAt(2.5, ...p); return; } // dwa dotknięcia
  tapTimer = setTimeout(() => { tapTimer = 0; $('rbar').classList.contains('away') ? peek() : $('rbar').classList.add('away'); }, 280);
};
canvas.addEventListener('pointerup', lift); canvas.addEventListener('pointercancel', lift);
canvas.addEventListener('wheel', e => { if (rendering && locked) { e.preventDefault(); zoomAt(zoom.k * Math.exp(-e.deltaY * 0.002), ...at(e)); } }, { passive: false });
addEventListener('keydown', e => {
  if (rendering) { if (e.key === 'Escape') setMode(false); return; }
  if (/INPUT|SELECT|BUTTON/.test(e.target.tagName) && e.key !== 'Escape' && !(e.ctrlKey || e.metaKey)) return;
  if (e.key === ' ') { e.preventDefault(); togglePlay(); } else if (e.key === 'f') look(); else if (e.key === 'Escape' && model) select(null);
  else if (e.key === 'z' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if ((model?.turns.at(-1)?.t || 0) > (model?.undo.at(-1)?.t || 0)) backTurn(); else undo(); }
});
let toned = ''; const theme = () => { const s = (document.documentElement.dataset.theme || '') + matchMedia('(prefers-color-scheme: dark)').matches; if (s === toned) return; toned = s; applyScene(); changed(true); };
new MutationObserver(theme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', theme);

(async () => {
  const link = { save: async ({ filename, data }) => { const a = document.createElement('a'); a.href = URL.createObjectURL(data); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3); } }; // zwykła strona, poza Claude
  downloads = window.claude ? await window.claude.use?.('downloads') : link; if (!downloads) return;
  $('save').hidden = false; canSave = true; dirty = 3; shelfUi();
  $('rsave').onclick = $('save').onclick = async () => {
    if (!model) return;
    const filename = plainName() + '.png', data = await picture();
    try { await downloads.save({ filename, data }); } catch (e) { console.warn(e); }
  };
})();

lensUi(); blurUi(); lightList(); recallScene(); lightUi(); applyScene(); resize(); requestAnimationFrame(draw); comeBack();
export { load, openFiles, setMode, look, select, assign, startClip }; // do testów
export const state = () => ({ shade, gizmo, noise, probe, neural, netOff, denoiser, cfg, sharp, parts, spent, optic, focusPoint, focusDepth, radius, views, model, tracer, rendering, ready, scene, camera, renderer, awake: isAwake(), lens, spot, zoom, load: { tilesPerFrame, tiles: tracer?.tiles.x }, stopped });
