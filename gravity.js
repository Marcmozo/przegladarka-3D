// Grawitacja: jak położy się obiekt puszczony na płaską podłogę. Liczy się otoczka wypukła, bo tylko jej punkty mogą
// dotknąć podłogi, i środek ciężkości. Obiekt przewraca się przez kolejne punkty i krawędzie podparcia, tak jak toczy się
// naprawdę, aż środek ciężkości znajdzie się nad powierzchnią podparcia.
import * as THREE from 'three';
import { ConvexHull } from 'three/addons/math/ConvexHull.js';

// Bryła zamknięta ma ciężar z objętości, a otwarta powierzchnia z pola, jak cienka blacha.
export function weigh(meshes, space) { // space: macierz świata na układ, w którym leżą punkty
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), m = new THREE.Matrix4(), one = new THREE.Matrix4(), clouds = [], sum = new THREE.Vector3(); let all = 0;
  for (const o of meshes) {
    const g = o.geometry, pos = g.attributes.position, idx = g.index, count = idx ? idx.count : pos.count;
    for (let k = 0; k < (o.isInstancedMesh ? o.count : 1); k++) {
      m.multiplyMatrices(space, o.matrixWorld); if (o.isInstancedMesh) { o.getMatrixAt(k, one); m.multiply(one); }
      const at = new Float32Array(pos.count * 3); for (let i = 0; i < pos.count; i++) { o.getVertexPosition(i, a).applyMatrix4(m).toArray(at, i * 3); } clouds.push(thin(at));
      let V = 0, A = 0; const v = new THREE.Vector3(), s = new THREE.Vector3(), open = new THREE.Vector3();
      for (let i = 0; i + 2 < count; i += 3) {
        const [p, q, r] = [0, 1, 2].map(j => 3 * (idx ? idx.getX(i + j) : i + j)); a.fromArray(at, p); b.fromArray(at, q); c.fromArray(at, r);
        const vol = a.dot(n.crossVectors(b, c)) / 6; V += vol; v.addScaledVector(a, vol / 4).addScaledVector(b, vol / 4).addScaledVector(c, vol / 4);
        n.crossVectors(b.clone().sub(a), c.clone().sub(a)).multiplyScalar(0.5); const area = n.length(); A += area; open.add(n); s.addScaledVector(a, area / 3).addScaledVector(b, area / 3).addScaledVector(c, area / 3);
      }
      const solid = open.length() < 0.01 * A && Math.abs(V) > 1e-9; if (solid) { all += Math.abs(V); sum.addScaledVector(v, Math.sign(V)); } else { all += A * 0.01; sum.addScaledVector(s, 0.01); }
    }
  }
  let flat = new Float32Array(clouds.reduce((s, c) => s + c.length, 0)), end = 0; for (const c of clouds) { flat.set(c, end); end += c.length; } flat = thin(flat);
  const points = Array.from({ length: flat.length / 3 }, (_, i) => new THREE.Vector3().fromArray(flat, i * 3)); return all > 0 && points.length > 3 ? { points, center: sum.divideScalar(all) } : null;
}
// Zostawia punkty, które mogą leżeć na otoczce: w każdej kolumnie siatki tylko skrajne, kolejno wzdłuż trzech osi.
function thin(p) {
  if (p.length < 6000) return p; const N = 160, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (let i = 0; i < p.length; i++) { const k = i % 3; if (p[i] < lo[k]) lo[k] = p[i]; if (p[i] > hi[k]) hi[k] = p[i]; }
  for (const [u, v, h] of [[0, 2, 1], [1, 2, 0], [0, 1, 2]]) {
    const top = new Int32Array(N * N).fill(-1), low = top.slice(), cell = (i, k) => Math.min(N - 1, Math.floor((p[i + k] - lo[k]) / (hi[k] - lo[k] || 1) * N));
    for (let i = 0; i < p.length; i += 3) { const c = cell(i, u) * N + cell(i, v); if (top[c] < 0 || p[i + h] > p[top[c] + h]) top[c] = i; if (low[c] < 0 || p[i + h] < p[low[c] + h]) low[c] = i; }
    const keep = [...new Set([...top, ...low])].filter(i => i >= 0), q = new Float32Array(keep.length * 3); keep.forEach((i, j) => q.set(p.subarray(i, i + 3), j * 3)); p = q;
  }
  return p;
}
export function shell(points) { // wierzchołki otoczki; płaski obiekt nie ma objętości, więc zostają wszystkie punkty
  try { const hull = new ConvexHull().setFromPoints(points), out = new Set(); for (const f of hull.faces) { let e = f.edge; do { out.add(e.head().point); e = e.next; } while (e !== f.edge); } if (out.size > 3) return [...out]; } catch (e) { console.warn(e); } return points;
}
// down: kierunek w dół w układzie obiektu. Zwraca kolejne kierunki „w dół”, ostatni to położenie stabilne.
export function tumble(points, center, down) {
  const P = points.map(p => p.clone().sub(center)), size = Math.max(...P.map(p => p.length())), eps = size * 1e-3, path = [], d = down.clone().normalize(), t = new THREE.Vector3(), w = new THREE.Vector3();
  // obrót d wokół osi k do chwili, gdy podłogi dotknie następny punkt oprócz tych z listy on
  const roll = (k, on) => {
    const v = on[0], e = new THREE.Vector3().crossVectors(k, d); let best = Math.PI; // d(kąt) = d cos + e sin
    for (const p of P) { w.subVectors(p, v); const x = w.dot(d), y = w.dot(e); if (y <= eps * 1e-3 || on.includes(p)) continue; const a = Math.atan2(Math.max(0, -x), y); if (a < best) best = a; }
    if (best >= Math.PI) return false; d.multiplyScalar(Math.cos(best)).addScaledVector(e, Math.sin(best)).normalize(); path.push(d.clone()); return true;
  };
  const low = () => { let top = -Infinity; for (const p of P) top = Math.max(top, p.dot(d)); return P.filter(p => p.dot(d) > top - eps); };
  for (let step = 0; step < 3000; step++) {
    const on = low(), x = new THREE.Vector3().crossVectors(Math.abs(d.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0), d).normalize(), y = new THREE.Vector3().crossVectors(d, x), rim = outline(on.map(p => ({ p, x: p.dot(x), y: p.dot(y) })));
    // punkt (0, 0) to rzut środka ciężkości; szukamy boku podparcia, za który wypada
    let out = null, far = size * 1e-5; const near = (a, b) => { const ux = b.x - a.x, uy = b.y - a.y, l = ux * ux + uy * uy, s = l ? Math.min(1, Math.max(0, -(a.x * ux + a.y * uy) / l)) : 0; return [a.x + s * ux, a.y + s * uy]; };
    if (rim.length > 2) { let inside = true, best = Infinity; rim.forEach((a, i) => { const b = rim[(i + 1) % rim.length]; if ((b.x - a.x) * -a.y - (b.y - a.y) * -a.x < -far * Math.hypot(b.x - a.x, b.y - a.y)) inside = false; const q = near(a, b), l = Math.hypot(...q); if (l < best) { best = l; out = q; } }); if (inside) return path; }
    else out = rim.length === 2 ? near(...rim) : [rim[0].x, rim[0].y];
    if (Math.hypot(...out) < size * 1e-6) out = [size * 1e-3, size * 1.3e-3]; // równowaga na czubku: przewraca się w dowolną stronę
    // najbliższy punkt podparcia to oś upadku, prostopadła do kierunku, w którym leży środek ciężkości
    t.copy(x).multiplyScalar(out[0]).addScaledVector(y, out[1]).normalize(); const k = new THREE.Vector3().crossVectors(d, t).negate(); const hinge = on.reduce((a, b) => b.dot(t) < a.dot(t) ? b : a);
    if (!roll(k, on.filter(p => p.dot(t) < hinge.dot(t) + eps * 0.5).sort((a, b) => a.dot(t) - b.dot(t)))) return path;
  }
  return path;
}
function outline(q) { // otoczka na płaszczyźnie, przeciwnie do ruchu wskazówek zegara
  q = q.sort((a, b) => a.x - b.x || a.y - b.y); if (q.length < 3) return q; const half = list => { const h = []; for (const p of list) { while (h.length > 1 && (h.at(-1).x - h.at(-2).x) * (p.y - h.at(-2).y) - (h.at(-1).y - h.at(-2).y) * (p.x - h.at(-2).x) <= 1e-12) h.pop(); h.push(p); } return h.slice(0, -1); };
  const r = [...half(q), ...half([...q].reverse())]; return r.length ? r : [q[0]];
}
