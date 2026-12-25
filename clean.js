// Obraz pomocniczy podglądu bez błędnych pikseli. Karta potrafi policzyć piksel, który nie jest liczbą. Na ekranie to jeden
// punkt, ale w coraz mniejszych kopiach obrazu, z których bierze się rozmycie, psuje cały kwadrat i robi się czarna plama.
// Scena jest więc rysowana do raw, a do właściwego obrazu trafia po sprawdzeniu; zły piksel dostaje średnią sąsiadów.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

export const blurred = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
export class Clean {
  constructor(renderer, samples) {
    this.renderer = renderer; this.raw = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, samples });
    // Sprawdzane są bity, bo porównania i isnan sterownik może uprościć. Na krawędzi błędny piksel miesza się z dobrym
    // i wychodzi ogromna liczba, co najmniej ćwierć zakresu, więc odpadają też wartości, których nie daje żadne światło.
    this.quad = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { map: { value: this.raw.texture } }, vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }', depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
      fragmentShader: `uniform sampler2D map;
        bool good(vec4 c) { return all(lessThan(floatBitsToUint(c) & 0x7fffffffu, uvec4(0x45fa0000u))); } // moduł poniżej 8000
        void main(){ ivec2 p = ivec2(gl_FragCoord.xy), top = textureSize(map, 0) - 1; vec4 c = texelFetch(map, p, 0);
          if (!good(c)) { vec4 sum = vec4(0.0); float n = 0.0; for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) { vec4 d = texelFetch(map, clamp(p + ivec2(x, y), ivec2(0), top), 0); if (good(d)) { sum += d; n += 1.0; } } c = n > 0.0 ? sum / n : vec4(0.0, 0.0, 0.0, 1.0); }
          gl_FragColor = max(c, 0.0); }` }));
  }
  size(w, h) { if (this.raw.width !== w || this.raw.height !== h) this.raw.setSize(w, h); return this.raw; }
  to(map) { this.renderer.setRenderTarget(map); this.quad.render(this.renderer); }
  dispose() { this.raw.dispose(); }
}
