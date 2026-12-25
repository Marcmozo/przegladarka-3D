// Wykonuje się w tle: OpenCascade zamienia STEP na trójkąty.
// Strona skleja ten plik z occt-import-js.js i podaje gotowy moduł wasm.
onmessage = async e => {
  try {
    const { file, wasm } = e.data;
    const occt = await occtimportjs({ wasmBinary: wasm, locateFile: p => p });
    const r = occt.ReadStepFile(new Uint8Array(file), { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.001, angularDeflection: 0.3 });
    if (!r.success) throw new Error('Plik nie wygląda na poprawny STEP.');
    const move = [];
    const meshes = r.meshes.map(m => {
      const pos = Float32Array.from(m.attributes.position.array), idx = Uint32Array.from(m.index.array);
      const nor = m.attributes.normal ? Float32Array.from(m.attributes.normal.array) : null;
      move.push(pos.buffer, idx.buffer); if (nor) move.push(nor.buffer);
      return { name: m.name, color: m.color, faces: m.brep_faces, pos, nor, idx };
    });
    postMessage({ root: r.root, meshes }, move);
  } catch (err) { postMessage({ error: String(err && err.message || err) }); }
};
