// Szkło na podglądzie. Zwykły podgląd three.js tylko przesuwa tło za szkłem, więc kula wygląda jak bańka.
// Tutaj promień załamuje się dwa razy: przy wejściu i przy wyjściu z bryły. Tylne ścianki szkła są rysowane do
// osobnej tekstury (normalna i odległość), a to, w co promień trafia, jest szukane w obrazie sceny, na podłodze i w otoczeniu.
import * as THREE from 'three';
import { Clean, blurred } from './clean.js';

const GLASS = 5, SOLID = 6; // warstwy pomocnicze
const vertexShader = `varying vec3 vN, vP;
  #include <common>
  #include <skinning_pars_vertex>
  #include <morphtarget_pars_vertex>
  void main(){
    #include <beginnormal_vertex>
    #include <morphnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <defaultnormal_vertex>
    #include <begin_vertex>
    #include <morphtarget_vertex>
    #include <skinning_vertex>
    #include <project_vertex>
    vN = inverseTransformDirection(transformedNormal, viewMatrix); vP = (inverse(viewMatrix) * mvPosition).xyz;
  }`;
const pass = side => new THREE.ShaderMaterial({ vertexShader, side, fragmentShader: `varying vec3 vN, vP; void main(){ gl_FragColor = vec4(${side === THREE.BackSide ? '(gl_FrontFacing ? -1.0 : 1.0) * ' : ''}normalize(vN), distance(vP, cameraPosition)); }`, blending: THREE.NoBlending });
const target = filter => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, minFilter: filter, magFilter: filter });

const shader = `
  uniform sampler2D gBack, gSolid, gScene; uniform mat4 gView, gUnview; uniform vec3 gEye, gColor; uniform float gFloor, gRadius, gGlow; uniform bool gRoom;
  vec3 gScreen(vec3 p) { vec4 c = gView * vec4(p, 1.0); return vec3(c.xy / c.w * 0.5 + 0.5, c.w); }
  vec3 gRay(vec2 uv) { vec4 p = gUnview * vec4(uv * 2.0 - 1.0, 1.0, 1.0); return normalize(p.xyz / p.w - gEye); }
  bool gSeen(vec3 s) { return s.z > 0.0 && all(greaterThan(s.xy, vec2(0.0))) && all(lessThan(s.xy, vec2(1.0))); }
  vec3 gPick(vec2 uv, float rough, float ior) { return textureBicubic(gScene, uv, log2(float(textureSize(gScene, 0).x)) * applyIorToRoughness(rough, ior)).rgb; }
  vec3 gLook(vec3 from, vec3 dir, float rough, float ior) { // co widać z punktu from w kierunku dir
    float t = 0.0, was = 0.0, stride = 0.04;
    for (int i = 0; i < 26; i++) {
      was = t; t += stride; stride *= 1.16; vec3 p = from + dir * t, s = gScreen(p); if (!gSeen(s)) break;
      if (gFloor > -1e3 && p.y < gFloor) break;
      float d = texture2D(gSolid, s.xy).a, over = distance(p, gEye) - d;
      if (d > 0.0 && over > 0.0 && over < 0.25 + stride) {
        float a = was, b = t; for (int k = 0; k < 5; k++) { float m = 0.5 * (a + b); vec3 q = from + dir * m; float e = texture2D(gSolid, gScreen(q).xy).a; if (e > 0.0 && distance(q, gEye) > e) b = m; else a = m; }
        return gPick(gScreen(from + dir * b).xy, rough, ior);
      }
    }
    if (gFloor > -1e3 && dir.y < -1e-3) { vec3 p = from + dir * ((gFloor - from.y) / dir.y); if (length(p.xz) < gRadius) { vec3 s = gScreen(p); if (s.z > 0.0) return gPick(clamp(s.xy, 0.01, 0.99), rough, ior); } }
    #ifdef ENVMAP_TYPE_CUBE_UV
      if (gRoom) return textureCubeUV(envMap, envMapRotation * dir, rough).rgb * gGlow;
    #endif
    return gColor;
  }
  // barwa szkła działa dwa razy, na wejściu i na wyjściu, tak jak w renderze
  vec4 glassRefraction(vec3 n, vec3 v, float rough, vec3 tint, vec3 spec, float f90, vec3 pos, float ior, vec3 fogColor, float fogDistance) {
    vec3 inside = refract(-v, n, 1.0 / ior), out2 = -n; float len = 0.0; vec4 b = texture2D(gBack, gScreen(pos).xy);
    if (dot(b.xyz, b.xyz) > 0.8) { len = max(0.0, b.a - distance(pos, gEye)); out2 = b.xyz; }
    for (int i = 0; i < 4; i++) { vec2 uv = gScreen(pos + inside * len).xy; b = texture2D(gBack, uv); if (dot(b.xyz, b.xyz) < 0.8) { len *= 0.7; continue; } len = max(0.0, dot(gEye + gRay(uv) * b.a - pos, inside)); out2 = b.xyz; }
    vec3 leave = refract(inside, -normalize(out2), ior); if (dot(leave, leave) < 0.01) leave = reflect(inside, -normalize(out2)); // całkowite odbicie wewnętrzne
    vec3 through = tint * tint * volumeAttenuation(len, fogColor, fogDistance), light = gLook(pos + inside * len, normalize(leave), rough, ior);
    return vec4((1.0 - EnvironmentBRDF(n, v, spec, f90, rough)) * through * light, 1.0);
  }`;

const LEVELS = 3; // ile szkieł jedno w drugim widać na podglądzie
const clearOnes = m => [m.material].flat().filter(x => x.transmission > 0 && x.thickness > 0);

export class Glass {
  constructor(renderer) {
    this.renderer = renderer; this.clean = new Clean(renderer, matchMedia('(pointer: coarse)').matches ? 0 : 4); this.backMat = pass(THREE.BackSide); this.solidMat = pass(THREE.DoubleSide); this.cam = new THREE.PerspectiveCamera(); this.view = new THREE.Matrix4(); this.unview = new THREE.Matrix4(); this.sets = []; this.own = new WeakMap();
    this.uniforms = { gView: { value: this.view }, gUnview: { value: this.unview }, gEye: { value: new THREE.Vector3() }, gColor: { value: new THREE.Color() }, gFloor: { value: -1e4 }, gRadius: { value: 4 }, gGlow: { value: 1 }, gRoom: { value: false } };
  }
  // obrazy jednego poziomu: tylne ścianki szkła, odległość tego, co za nim, i kolor tego, co za nim
  set(i) {
    return this.sets[i] ??= { back: target(THREE.LinearFilter), solid: target(THREE.NearestFilter), scene: blurred() };
  }
  dispose() { for (const s of this.sets) for (const t of [s.back, s.solid, s.scene]) t.dispose(); this.clean.dispose(); }
  patch(m) {
    if (this.own.has(m)) return this.own.get(m);
    const own = { gBack: { value: null }, gSolid: { value: null }, gScene: { value: null } }; this.own.set(m, own);
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, this.uniforms, own);
      const call = /vec4 transmitted = getIBLVolumeRefraction\([\s\S]*?\);/, look = ior => `glassRefraction( n, v, material.roughness, material.diffuseContribution, material.specularColorBlended, material.specularF90, pos, ${ior}, material.attenuationColor, material.attenuationDistance )`;
      const body = THREE.ShaderChunk.transmission_fragment.replace(call, `vec4 transmitted = ${look('material.ior')};
        #ifdef USE_DISPERSION
          float gHalf = ( material.ior - 1.0 ) * 0.025 * material.dispersion; if ( gHalf > 0.002 ) { transmitted.r = ${look('material.ior - gHalf')}.r; transmitted.b = ${look('material.ior + gHalf')}.b; }
        #endif`);
      s.fragmentShader = s.fragmentShader.replace('#include <transmission_pars_fragment>', '#include <transmission_pars_fragment>\n' + shader).replace('#include <transmission_fragment>', body);
    };
    m.customProgramCacheKey = () => 'szklo'; m.needsUpdate = true; return own;
  }
  // Szkło w szkle: woda w dzbanku jest o poziom głębiej niż dzbanek. Zwraca listę poziomów od najgłębszego.
  // Poziom ma materiał, a nie część, bo części z jednym materiałem dostają te same obrazy.
  levels(glass) {
    const info = glass.map(m => { const g = m.geometry; if (!g.boundingBox) g.computeBoundingBox(); const box = g.boundingBox.clone().applyMatrix4(m.matrixWorld), s = box.getSize(new THREE.Vector3()); return { m, box, mid: box.getCenter(new THREE.Vector3()), size: s.x * s.y * s.z, deep: 0 }; }).sort((a, b) => b.size - a.size);
    const deep = new Map(), of = m => Math.max(...clearOnes(m).map(x => deep.get(x) ?? 0));
    for (let round = 0; round < LEVELS; round++) for (const [i, a] of info.entries()) {
      const same = x => clearOnes(x).some(y => clearOnes(a.m).includes(y)); let d = of(a.m);
      for (let j = 0; j < i; j++) if (info[j].box.containsPoint(a.mid) && info[j].size > a.size * 1.02 && !same(info[j].m)) d = Math.max(d, of(info[j].m) + 1);
      for (const x of clearOnes(a.m)) deep.set(x, Math.min(LEVELS - 1, d));
    }
    const list = []; for (const { m } of info) (list[of(m)] ??= []).push(m);
    return list.filter(Boolean).reverse();
  }
  // przed narysowaniem podglądu; meshes: części modelu, grounds: widoczne podłoże i tło
  prepare(scene, camera, meshes, grounds) {
    const solids = [...grounds], glass = [];
    for (const m of meshes) { if (m.visible && clearOnes(m).length) glass.push(m); else if (![m.material].flat().some(x => x.transmission > 0)) solids.push(m); }
    this.renderer.transmissionResolutionScale = glass.length && !meshes.some(m => [m.material].flat().some(x => x.transmission > 0 && !(x.thickness > 0))) ? 0.05 : 1; // własny obraz tła zastępuje ten z three.js
    if (!glass.length) return;
    const r = this.renderer, w = r.domElement.width, h = r.domElement.height, u = this.uniforms, bg = scene.background, old = r.getRenderTarget(), shadows = r.shadowMap.autoUpdate, clear = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha();
    camera.updateMatrixWorld(); scene.updateMatrixWorld(); const c = this.cam; c.matrixAutoUpdate = c.matrixWorldAutoUpdate = false; c.matrixWorld.copy(camera.matrixWorld); c.matrixWorldInverse.copy(camera.matrixWorldInverse); c.projectionMatrix.copy(camera.projectionMatrix); c.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); this.unview.copy(this.view).invert(); u.gEye.value.setFromMatrixPosition(camera.matrixWorld);
    u.gFloor.value = grounds.length ? grounds[0].position.y : -1e4; u.gRoom.value = !!bg?.isTexture; if (bg?.isColor) u.gColor.value.copy(bg); u.gGlow.value = scene.backgroundIntensity;
    const masks = glass.map(m => m.layers.mask), levels = this.levels(glass);
    glass.forEach(m => { m.layers.mask = 0; }); solids.forEach(m => m.layers.enable(SOLID)); // szkło znika z obrazu i wraca poziomami, od najgłębszego
    levels.forEach((list, i) => {
      const s = this.set(i); if (s.back.width !== w || s.back.height !== h) for (const t of [s.back, s.solid, s.scene]) t.setSize(w, h);
      c.layers.set(0); r.setRenderTarget(this.clean.size(w, h)); r.clear(); r.render(scene, c); this.clean.to(s.scene);
      scene.background = null; r.shadowMap.autoUpdate = false; r.setClearColor(0x000000, 0);
      list.forEach(m => m.layers.set(GLASS));
      c.layers.set(GLASS); scene.overrideMaterial = this.backMat; r.setRenderTarget(s.back); r.clear(); r.render(scene, c);
      c.layers.set(SOLID); scene.overrideMaterial = this.solidMat; r.setRenderTarget(s.solid); r.clear(); r.render(scene, c);
      scene.overrideMaterial = null; scene.background = bg; r.setClearColor(clear, alpha);
      for (const m of list) { m.layers.set(0); m.layers.enable(SOLID); for (const x of clearOnes(m)) { const own = this.patch(x); own.gBack.value = s.back.texture; own.gSolid.value = s.solid.texture; own.gScene.value = s.scene.texture; } }
    });
    for (const s of this.sets.splice(levels.length)) for (const t of [s.back, s.solid, s.scene]) t.dispose();
    r.shadowMap.autoUpdate = shadows; r.setRenderTarget(old);
    glass.forEach((m, i) => { m.layers.mask = masks[i]; }); solids.forEach(m => m.layers.disable(SOLID));
  }
}
