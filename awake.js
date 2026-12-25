// Ekran nie gaśnie, dopóki trwa render: najpierw blokada systemowa, a gdy jej brak, niewidoczny film w pętli.
let want = false, lock = null, video = null;
async function take() {
  if (!want || document.visibilityState !== 'visible') return;
  if (navigator.wakeLock) try {
    if (lock && !lock.released) return;
    const l = await navigator.wakeLock.request('screen'); if (want) lock = l; else l.release(); return;
  } catch (e) { console.warn('wakeLock', e.message); }
  try {
    if (!video) {
      const { default: media } = await import(new URL('awake-media.js', document.baseURI).href);
      video = document.createElement('video'); video.playsInline = true; video.loop = true; video.style.cssText = 'position:fixed;width:2px;height:2px;opacity:.01;pointer-events:none;bottom:0;left:0';
      for (const [k, src] of Object.entries(media)) { const s = document.createElement('source'); s.type = 'video/' + k; s.src = src; video.append(s); }
      video.addEventListener('timeupdate', () => { if (video.duration > 1 && video.currentTime > 0.5) video.currentTime = Math.random() * 0.4; });
      document.body.append(video);
    }
    if (want) await video.play();
  } catch (e) { console.warn('film', e.message); }
}
export function awake(on) { want = on; if (on) take(); else { lock?.release().catch(() => {}); lock = null; video?.pause(); } }
export const isAwake = () => !!(lock && !lock.released) || !!(video && !video.paused);
document.addEventListener('visibilitychange', take);
document.addEventListener('fullscreenchange', take);
