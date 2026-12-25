// Zapis sceny w pamięci przeglądarki (IndexedDB): plik modelu i jego ułożenie. Nic nie wychodzi poza urządzenie.
let base = null;
const open = () => base ??= new Promise((ok, no) => {
  const r = indexedDB.open('przegladarka-3d', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('scena');
  r.onsuccess = () => { r.result.onclose = r.result.onversionchange = () => { r.result.close(); base = null; }; ok(r.result); };
  r.onerror = () => no(r.error); setTimeout(() => no(new Error('Pamięć przeglądarki nie odpowiada.')), 4000);
}).catch(e => { base = null; throw e; });

export async function recall(...keys) {
  const db = await open();
  return new Promise((ok, no) => { const t = db.transaction('scena'), all = keys.map(k => t.objectStore('scena').get(k)); t.oncomplete = () => ok(all.map(r => r.result)); t.onerror = t.onabort = () => no(t.error); });
}
// wszystko albo nic: gdy zabraknie miejsca, zostaje poprzedni zapis; null usuwa wpis
export async function store(entries) {
  const db = await open();
  return new Promise((ok, no) => { const t = db.transaction('scena', 'readwrite'), s = t.objectStore('scena'); for (const [k, v] of Object.entries(entries)) v === null ? s.delete(k) : s.put(v, k); t.oncomplete = () => ok(); t.onerror = t.onabort = () => no(t.error); });
}
