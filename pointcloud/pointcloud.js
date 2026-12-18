// Point cloud step for the 3D capture app. The shell imports this file and calls mount(); see ../FORMAT.md.
const base = new URL('./', import.meta.url).href;
const loaded = {};
function load(file) {
  if (!loaded[file]) loaded[file] = new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = base + file + new URL(import.meta.url).search; // keep the app's version so updates aren't served from cache
    s.onload = ok; s.onerror = () => { delete loaded[file]; no(new Error('Could not load ' + file)); };
    document.head.appendChild(s);
  });
  return loaded[file];
}

let inst = null;

export async function mount(el, set, host = {}) {
  for (const f of ['carve.js', 'viewer.js', 'maker.js']) await load(f);
  el.innerHTML = '';
  const box = document.createElement('div');
  box.style.cssText = 'max-width:1240px;margin:0 auto;padding:20px max(16px,env(safe-area-inset-right)) 32px max(16px,env(safe-area-inset-left))';
  el.appendChild(box);
  inst = window.PointCloudMaker.mount(box, {base, onClose: host.onClose, save: host.save, setLabel: 'This photo set'});
  const shots = ((set && set.images) || []).filter(im => im.blob).map(im => ({
    blob: im.blob, angleDeg: im.angleDeg,
    ring: (im.ring || 1) - 1,       // capture app counts circles from 1; the maker counts the level circle as 0
    index: (im.index || 1) - 1,
    name: String(im.file || '').split('/').pop(),
  }));
  inst.loadShots(shots, set && set.manifest);
  el.scrollTop = 0;
  return inst;
}

export function unmount() { try { inst && inst.destroy(); } catch (e) {} inst = null; }
