// Podłoże w kratkę, zwykłe albo ze skalą. Linie są teksturą, a liczby cienką siatką trójkątów,
// więc są ostre z bliska i na podglądzie, i w renderze.
import * as THREE from 'three';

export const RADIUS = 4; // promień podłoża w jednostkach sceny

// co ile milimetrów linia: 1, 2 albo 5 razy potęga dziesięciu, tak żeby oczko miało około 0,2 jednostki
// own: rozmiar wybrany przez użytkownika; przy zbyt gęstej kratce linia jest co 10, 100... razy tyle
export function stepFor(mm, own = 0) {
  if (own > 0) { let step = own; while (step / mm < 0.04) step *= 10; return { step, every: /^5(\.0*)?e/.test(step.toExponential()) ? 2 : 5 }; }
  const want = 0.2 * mm; let best = 1;
  for (let e = Math.floor(Math.log10(want)) - 1, i = 0; i < 9; i++) { const v = [1, 2, 5][i % 3] * 10 ** (e + Math.floor(i / 3)); if (Math.abs(Math.log(v / want)) < Math.abs(Math.log(best / want)) || i === 0) best = v; }
  return { step: best, every: /^5/.test(best.toExponential()) ? 2 : 5 };
}

// Jednostka pasująca do oczka (w mm): przy większej skali centymetry, metry i kilometry, przy bardzo małej mikrometry.
const UNITS = [['km', 1e6, 5e5], ['m', 1000, 500], ['cm', 10, 10], ['mm', 1, 0.1], ['µm', 0.001, 0]]; // nazwa, ile to mm, od jakiego oczka
export function unitFor(step) { const [name, k] = UNITS.find(u => step >= u[2] * 0.999), num = mm => String(+(mm / k).toPrecision(6)).replace('.', ','); return { name, num, text: num(step) + ' ' + name }; }

// cell: bok oczka w jednostkach sceny, every: co która linia jest gruba, axes: grube linie przez zero
// zero: { x, z, sx, sz, left, back }, czyli gdzie na podłożu leży zero, w którą stronę rosną liczby (1 w prawo
// i w głąb) i po której stronie osi stoją napisy
export const CENTER = { x: 0, z: 0, sx: 1, sz: 1 };
export function gridTexture(cell, every, light, dark, axes, zero = CENTER) {
  const N = 2048, c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d'), k = N / (2 * RADIUS), n = Math.ceil(2 * RADIUS / cell), soft = '#' + new THREE.Color(light).convertLinearToSRGB().lerp(new THREE.Color(dark).convertLinearToSRGB(), 0.33).convertSRGBToLinear().getHexString();
  g.fillStyle = light; g.fillRect(0, 0, N, N);
  for (const thick of [false, true]) for (let i = -n; i <= n; i++) if ((i % every === 0) === thick) {
    const w = axes && !i ? 11 : thick ? 6 : 3, p = N / 2 + i * cell * k - w / 2; g.fillStyle = thick ? dark : soft; g.fillRect(p + zero.x * k, 0, w, N); g.fillRect(0, p + zero.z * k, N, w);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

// krycie podłoża: pełne w środku, znika przy brzegu; fade: jaka część promienia zanika (0 = ostry brzeg)
export function fadeTexture(fade) {
  const N = 512, d = new Uint8Array(N * N * 4), from = Math.min(0.9, 1 - fade);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const r = Math.hypot((x + 0.5) / N * 2 - 1, (y + 0.5) / N * 2 - 1), t = Math.min(1, Math.max(0, (r - from) / (0.995 - from))), a = 255 * (1 - t * t * (3 - 2 * t)), i = (y * N + x) * 4;
    d[i] = d[i + 1] = d[i + 2] = Math.floor(a + Math.random()); d[i + 3] = 255; // odrobina szumu, żeby przejście nie miało pasków
  }
  const t = new THREE.DataTexture(d, N, N); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}

// znaki rysowane kreskami w polu 4 × 6; kolejne liczby to x, y punktów łamanej
const glyphs = {
  0: [[0, 1, 0, 5, 1, 6, 3, 6, 4, 5, 4, 1, 3, 0, 1, 0, 0, 1]], 1: [[0.6, 4.6, 2, 6, 2, 0], [0.6, 0, 3.4, 0]], 2: [[0, 5, 1, 6, 3, 6, 4, 5, 4, 3.8, 0, 0, 4, 0]],
  3: [[0, 5.2, 1, 6, 3, 6, 4, 5, 4, 4, 3, 3.2, 4, 2.2, 4, 1, 3, 0, 1, 0, 0, 0.8], [1.4, 3.2, 3, 3.2]], 4: [[3, 0, 3, 6, 0, 1.8, 4, 1.8]], 5: [[3.8, 6, 0.4, 6, 0.2, 3.3, 1.2, 3.8, 3, 3.8, 4, 2.8, 4, 1, 3, 0, 1, 0, 0, 0.8]],
  6: [[3.6, 5.6, 2.8, 6, 1, 6, 0, 5, 0, 1, 1, 0, 3, 0, 4, 1, 4, 2.6, 3, 3.5, 1, 3.5, 0, 2.6]], 7: [[0, 6, 4, 6, 1.4, 0]], 8: [[1, 3.2, 0, 4.1, 0, 5.1, 1, 6, 3, 6, 4, 5.1, 4, 4.1, 3, 3.2, 1, 3.2, 0, 2.2, 0, 1, 1, 0, 3, 0, 4, 1, 4, 2.2, 3, 3.2]],
  9: [[0.4, 0.4, 1.2, 0, 3, 0, 4, 1, 4, 5, 3, 6, 1, 6, 0, 5, 0, 3.4, 1, 2.5, 3, 2.5, 4, 3.4]], '-': [[0.5, 3, 3.5, 3]], ',': [[1.6, 0.4, 1.1, -1]], m: [[0, 0, 0, 4], [0, 3, 0.9, 4, 2, 3.2, 2, 0], [2, 3.2, 3, 4, 4, 3.2, 4, 0]], c: [[4, 3.3, 3, 4, 1, 4, 0, 3, 0, 1, 1, 0, 3, 0, 4, 0.7]],
  k: [[0, 0, 0, 6], [3.6, 4, 0, 1.6], [1.4, 2.5, 3.8, 0]], 'µ': [[0, -1.6, 0, 4], [0, 1, 1, 0, 2.4, 0, 3.6, 1.2], [3.6, 4, 3.6, 0]]
};
const wide = (text, h) => [...text].reduce((a, ch) => a + (ch === ',' || ch === ' ' ? 3 : 5.6), -1.6) * h / 6;
function write(out, text, x, z, h) { // x, z: lewy dolny róg napisu na podłodze; góra liter wskazuje w głąb sceny
  const s = h / 6, half = 0.36;
  for (const ch of text) {
    for (const line of glyphs[ch] || []) for (let i = 0; i + 3 < line.length; i += 2) {
      const [ax, ay, bx, by] = line.slice(i, i + 4), l = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / l * half, uy = (by - ay) / l * half;
      const q = [[ax - ux * 0.7 - uy, ay - uy * 0.7 + ux], [ax - ux * 0.7 + uy, ay - uy * 0.7 - ux], [bx + ux * 0.7 + uy, by + uy * 0.7 - ux], [bx + ux * 0.7 - uy, by + uy * 0.7 + ux]].map(([a, b]) => [x + a * s, 0, z - b * s]);
      out.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]);
    }
    x += (ch === ',' || ch === ' ' ? 3 : 5.6) * s;
  }
}
// liczby przy każdej linii wzdłuż obu osi; zero leży w środku podłoża
export function gridLabels(cell, every, step, zero = CENTER) {
  const out = [], { name, num, text } = unitFor(step), val = i => num(i * step), gap = Math.min(0.04, cell * (cell < 0.11 ? every : 1) * 0.09);
  const some = cell < 0.11 ? every : 1, room = cell * some, small = Math.min(0.09, room * 0.19), large = Math.min(0.12, room * 0.27); // przy drobnej kratce liczby są tylko przy grubych liniach
  // przy zerze na krawędzi napisy stoją po zewnętrznej stronie osi, żeby nie wchodziły pod model
  const { back, left } = zero, big1 = large, { x: X, z: Z, sx, sz } = zero, inside = (x, z) => Math.hypot(x, z) < RADIUS - 0.16;
  const low = h => back ? Z - gap : Z + gap + h, side = (t, h) => left ? X - gap - wide(t, h) : X + gap;
  const zeroH = Math.min(big1, room * 0.8 / wide('0 ' + name, 1));
  write(out, '0 ' + name, X + gap, low(zeroH), zeroH); // pole na prawo od zera jest zawsze wolne, bo opisy osi zaczynają się dopiero przy sąsiednich liniach
  for (let i = -Math.ceil(2 * RADIUS / cell); i * cell < 2 * RADIUS; i++) {
    if (!i || i % some) continue; const t = val(i), h = Math.min(i % every ? small : big1, room * 0.85 / wide(t, 1)), x = X + i * sx * cell, z = Z - i * sz * cell;
    if (inside(x, Z)) write(out, t, x + gap, low(h), h);
    if (inside(X, z)) write(out, t, side(t, h), z - gap, h);
  }
  const g = new THREE.BufferGeometry(), n = out.length / 3, up = new Float32Array(n * 3); for (let i = 0; i < n; i++) up[i * 3 + 1] = 1;
  const uv = new Float32Array(n * 2); for (let i = 0; i < n; i++) { uv[i * 2] = out[i * 3] / (2 * RADIUS) + 0.5; uv[i * 2 + 1] = 0.5 - out[i * 3 + 2] / (2 * RADIUS); } // to samo zanikanie co podłoże
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3)); g.setAttribute('normal', new THREE.BufferAttribute(up, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return { geometry: g, name, text };
}
