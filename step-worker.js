// Wykonuje się w tle: OpenCascade zamienia STEP na trójkąty.
// Strona skleja ten plik z occt-import-js.js i podaje gotowy moduł wasm.
// OpenCascade oddaje kolory, ale gubi przezroczystość. Dlatego każdy przezroczysty styl dostaje przed wczytaniem własny,
// umowny kolor, a po wczytaniu po tym kolorze wiadomo, które części i ściany są przezroczyste i jaki mają prawdziwy kolor.
const NAMED = { red: [1, 0, 0], green: [0, 1, 0], blue: [0, 0, 1], yellow: [1, 1, 0], magenta: [1, 0, 1], cyan: [0, 1, 1], black: [0, 0, 0], white: [1, 1, 1] };
const linear = c => c.map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
function clearStyles(file) {
  const none = { file, marks: [] }, text = new TextDecoder('latin1').decode(file); if (!text.includes('SURFACE_STYLE_TRANSPARENT')) return none; // jeden znak to jeden bajt
  const all = new Map(), refs = t => [...t.matchAll(/#(\d+)/g)].map(m => +m[1]); let top = 0; for (const m of text.matchAll(/#(\d+)\s*=/g)) top = Math.max(top, +m[1]);
  for (const m of text.matchAll(/#(\d+)\s*=\s*(SURFACE_SIDE_STYLE|SURFACE_STYLE_RENDERING_WITH_PROPERTIES|SURFACE_STYLE_TRANSPARENT|COLOUR_RGB|DRAUGHTING_PRE_DEFINED_COLOUR)\s*\(([^;]*)\)\s*;/g)) all.set(+m[1], { kind: m[2], args: m[3], at: m.index, end: m.index + m[0].length });
  const edits = [], marks = [];
  for (const [id, side] of all) {
    if (side.kind !== 'SURFACE_SIDE_STYLE') continue;
    const look = refs(side.args).map(i => all.get(i)).find(x => x?.kind === 'SURFACE_STYLE_RENDERING_WITH_PROPERTIES'); if (!look) continue;
    const parts = refs(look.args).map(i => all.get(i)).filter(Boolean), t = parseFloat(parts.find(x => x.kind === 'SURFACE_STYLE_TRANSPARENT')?.args), c = parts.find(x => /COLOUR/.test(x.kind)); if (!(t > 0) || !c) continue;
    const color = c.kind === 'COLOUR_RGB' ? c.args.replace(/'[^']*'/g, '').split(',').slice(1).map(Number) : NAMED[/'\s*(\w+)\s*'/.exec(c.args)?.[1]]; if (!color || color.length !== 3 || !color.every(Number.isFinite)) continue;
    const j = marks.length, mark = [0.1 + 0.8 * (j % 64) / 64, 0.1 + 0.8 * (Math.floor(j / 64) % 64) / 64, 0.313713], n = top + 1; top += 4;
    marks.push({ mark: linear(mark), color: linear(color), alpha: Math.max(0, 1 - t) });
    edits.push({ at: side.at, end: side.end, text: `#${n}=COLOUR_RGB('',${mark.map(v => v.toFixed(9)).join()});#${n + 1}=FILL_AREA_STYLE_COLOUR('',#${n});#${n + 2}=FILL_AREA_STYLE('',(#${n + 1}));#${n + 3}=SURFACE_STYLE_FILL_AREA(#${n + 2});#${id}=SURFACE_SIDE_STYLE('',(#${n + 3}));` });
  }
  if (!edits.length) return none; edits.sort((a, b) => a.at - b.at);
  const enc = new TextEncoder(), pieces = []; let from = 0; for (const e of edits) { pieces.push(file.subarray(from, e.at), enc.encode(e.text)); from = e.end; } pieces.push(file.subarray(from));
  const out = new Uint8Array(pieces.reduce((s, p) => s + p.length, 0)); let at = 0; for (const p of pieces) { out.set(p, at); at += p.length; } return { file: out, marks };
}
onmessage = async e => {
  try {
    const { file, wasm } = e.data;
    let clear = { file: new Uint8Array(file), marks: [] }; try { clear = clearStyles(clear.file); } catch (err) { console.warn('Przezroczystość STEP pominięta', err); }
    const real = o => { const hit = o.color && clear.marks.find(m => m.mark.every((v, i) => Math.abs(v - o.color[i]) < 1e-4)); if (hit) { o.color = hit.color; o.alpha = hit.alpha; } return o; };
    const occt = await occtimportjs({ wasmBinary: wasm, locateFile: p => p });
    const r = occt.ReadStepFile(clear.file, { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.001, angularDeflection: 0.3 });
    if (!r.success) throw new Error('Plik nie wygląda na poprawny STEP.');
    const move = [];
    const meshes = r.meshes.map(m => {
      const pos = Float32Array.from(m.attributes.position.array), idx = Uint32Array.from(m.index.array);
      const nor = m.attributes.normal ? Float32Array.from(m.attributes.normal.array) : null;
      move.push(pos.buffer, idx.buffer); if (nor) move.push(nor.buffer);
      real(m); m.brep_faces?.forEach(real);
      return { name: m.name, color: m.color, alpha: m.alpha, faces: m.brep_faces, pos, nor, idx };
    });
    postMessage({ root: r.root, meshes }, move);
  } catch (err) { postMessage({ error: String(err && err.message || err) }); }
};
