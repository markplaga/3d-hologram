/* Point cloud maker: UI and glue. Plugs into the 3D capture app or runs on its own page.
   Needs carve.js (PCCore) and viewer.js (PCViewer) loaded first. Loads the person-cutout
   model (vendor/*.js) only when it is first needed.

   API
     const pcm = PointCloudMaker.mount(element, {base: 'pointcloud/'})
     pcm.loadZip(fileOrBlob)                     // a zip saved by the capture app
     pcm.loadFiles(fileList)                      // a zip, or photos in turning order
     pcm.loadShots(shots, manifest)               // straight from the capture app:
         shots: [{blob, angleDeg, ring (0 = level), index, name?}], manifest: capture.json object (optional)
     pcm.run()                                    // make the point cloud with the current settings
*/
(function (root) {
  'use strict';
  const CSS = `
.pcm{--pc-bg:var(--bg,#0b3a32);--pc-deep:var(--deep,#062722);--pc-ink:var(--ink,#f4f7f2);--pc-soft:var(--soft,#b9d2c8);--pc-lime:var(--lime,#e6f5c8);--pc-coral:var(--coral,#ff6f59);--pc-line:var(--line,#ffffff26);--pc-card:var(--card,#ffffff10);--pc-holo:#59e6ff;color:var(--pc-ink);font:16px/1.55 Inter,system-ui,sans-serif}
.pcm *{box-sizing:border-box;min-width:0}
.pcm h2,.pcm h3{font-family:"Inter Tight",Inter,system-ui,sans-serif;line-height:1.05;margin:0}
.pcm h2{font-size:clamp(26px,5vw,36px);font-weight:800}
.pcm h3{font-size:18px;font-weight:700;margin-bottom:8px}
.pcm p{margin:0 0 10px}
.pcm button,.pcm select,.pcm input{font:inherit;color:inherit}
.pcm button{min-height:44px;border-radius:14px;padding:8px 16px;font-weight:600;cursor:pointer;background:var(--pc-card);border:1px solid var(--pc-line)}
.pcm button.go{background:var(--pc-lime);color:#06231e;border-color:transparent;font-family:"Inter Tight",Inter,sans-serif;font-weight:800;font-size:19px;min-height:56px;padding:10px 24px}
.pcm button[aria-pressed=true]{background:var(--pc-lime);color:#06231e;border-color:transparent}
.pcm button:disabled{opacity:.45;cursor:default}
.pcm button:focus-visible,.pcm select:focus-visible,.pcm input:focus-visible,.pcm .drop:focus-within{outline:3px solid var(--pc-lime);outline-offset:2px}
.pcm select,.pcm input[type=number]{width:100%;min-height:44px;border-radius:12px;background:var(--pc-card);border:1px solid var(--pc-line);padding:8px 10px;font-size:16px}
.pcm select option{background:#0b3a32}
.pcm .top{display:flex;flex-wrap:wrap;gap:12px;align-items:end;justify-content:space-between;margin-bottom:14px}
.pcm .pcm-back{align-self:start}
.pcm .top p{color:var(--pc-soft);margin:6px 0 0;max-width:62ch}
.pcm .grid{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:16px;align-items:start}
@media(max-width:860px){.pcm .grid{grid-template-columns:minmax(0,1fr)}}
.pcm .stage{position:relative;border-radius:22px;overflow:hidden;background:radial-gradient(ellipse at 50% 85%,#0c3d46 0%,#03110f 55%,#010806 100%);height:min(72vh,680px);min-height:380px;touch-action:none}
.pcm .stage canvas{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab}
.pcm .stage .tag{position:absolute;left:14px;top:12px;font-size:13px;color:#cfe;opacity:.8;pointer-events:none;max-width:70%}
.pcm .stage .bar{height:auto;overflow:visible;margin:0;background:none;border-radius:0;position:absolute;left:10px;right:10px;bottom:10px;display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.pcm .stage .bar button{background:#00000080;backdrop-filter:blur(6px);border-color:#ffffff30;color:#eafcff}
.pcm .stage .bar button[aria-pressed=true]{background:var(--pc-holo);color:#002028}
.pcm .stage .bar label{display:flex;gap:8px;align-items:center;background:#00000080;border-radius:14px;padding:4px 12px;min-height:44px;font-size:14px;color:#eafcff}
.pcm .stage .bar input[type=range]{width:90px;accent-color:var(--pc-holo)}
.pcm .stage .grow{flex:1}
.pcm .panel{background:var(--pc-deep);border-radius:20px;padding:16px;margin-bottom:14px}
.pcm .drop{display:block;border:2px dashed #ffffff40;border-radius:16px;padding:16px;text-align:center;cursor:pointer}
.pcm .drop.over{border-color:var(--pc-lime);background:#ffffff10}
.pcm .drop strong{display:block;font-family:"Inter Tight",Inter,sans-serif;font-size:19px}
.pcm .drop span{color:var(--pc-soft);font-size:14px}
.pcm .drop input{position:absolute;width:1px;height:1px;opacity:0}
.pcm .opts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:12px 0}
.pcm .opts label{display:block;font-size:13px;color:var(--pc-soft);margin-bottom:3px}
.pcm .seg{display:flex;gap:6px}.pcm .seg button{flex:1;padding:6px 8px}
.pcm .steps{list-style:none;margin:10px 0 0;padding:0;display:grid;gap:6px}
.pcm .steps li{background:none;padding:0;border-radius:0;counter-increment:none;display:flex;gap:10px;align-items:center;font-size:15px;color:var(--pc-soft)}
.pcm .steps li::before{content:"";flex:none;width:12px;height:12px;border-radius:50%;border:2px solid #ffffff50}
.pcm .steps li.on{color:var(--pc-ink)}.pcm .steps li.on::before{border-color:var(--pc-lime);background:conic-gradient(var(--pc-lime) var(--p,0%),transparent 0)}
.pcm .steps li.done{color:var(--pc-ink)}.pcm .steps li.done::before{background:var(--pc-lime);border-color:var(--pc-lime)}
.pcm .shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(52px,1fr));gap:6px;margin-top:10px}
.pcm .shots figure{margin:0;position:relative;border-radius:8px;overflow:hidden;background:#000;aspect-ratio:3/4}
.pcm .shots canvas{width:100%;height:100%;display:block;object-fit:cover}
.pcm .shots figcaption{position:absolute;left:3px;bottom:1px;font-size:11px;color:#fff;text-shadow:0 1px 2px #000}
.pcm .shots figure.off{outline:2px solid var(--pc-coral)}
.pcm .msg{font-size:15px;color:var(--pc-soft)}
.pcm .msg.err{color:var(--pc-coral)}
.pcm .facts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:6px 0 10px}
.pcm .facts div{background:var(--pc-card);border-radius:12px;padding:8px 10px}
.pcm .facts b{display:block;font-family:"Inter Tight",Inter,sans-serif;font-size:22px;line-height:1.1}
.pcm .facts small{color:var(--pc-soft);font-size:13px}
.pcm .hint{font-size:14px;color:var(--pc-soft)}
.pcm details{margin-top:8px}.pcm summary{cursor:pointer;color:var(--pc-soft);font-size:14px}
@media(max-width:520px){.pcm .stage .bar{gap:6px;left:8px;right:8px;bottom:8px}.pcm .stage .bar button{min-height:38px;padding:6px 12px;font-size:14px}.pcm .stage .bar label{min-height:38px;padding:2px 10px}.pcm .stage .bar input[type=range]{width:70px}}
@media(prefers-reduced-motion:reduce){.pcm *{transition:none!important}}`;

  const STEPS = [['read', 'Reading the photos'], ['cut', 'Cutting out the person'], ['line', 'Lining up by skeleton'], ['turn', 'Working out the turn direction'], ['carve', 'Carving the shape'], ['paint', 'Painting the colours']];
  const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const tick = () => new Promise(r => setTimeout(r, 0));
  const scriptBase = (() => { const s = document.currentScript && document.currentScript.src; return s ? s.slice(0, s.lastIndexOf('/') + 1) : ''; })();

  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); });
  }

  // ---------- person cutout (BodyPix, embedded weights) ----------
  let netP = null;
  function bodyPix(base) {
    if (netP) return netP;
    netP = (async () => {
      if (!root.tf) await loadScript(base + 'vendor/tf.min.js');
      if (!root['body-pix']) await loadScript(base + 'vendor/body-pix.min.umd.js');
      if (!root.BODYPIX_WEIGHTS) await loadScript(base + 'vendor/bodypix-weights.js');
      try { await tf.setBackend('webgl'); } catch (e) { await tf.setBackend('cpu'); }
      await tf.ready();
      const b64 = root.BODYPIX_WEIGHTS, bin = atob(b64), u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const M = root.BODYPIX_MODEL;
      const handler = {load: async () => ({modelTopology: M.modelTopology, weightSpecs: M.weightSpecs, weightData: u8.buffer, format: M.format, generatedBy: M.generatedBy, convertedBy: M.convertedBy, signature: M.signature, userDefinedMetadata: M.userDefinedMetadata})};
      return root['body-pix'].load({architecture: 'MobileNetV1', outputStride: 16, multiplier: 1.0, quantBytes: 2, modelUrl: handler});
    })();
    netP.catch(() => { netP = null; });
    return netP;
  }

  async function decode(blob, maxH) {
    let bmp;
    try { bmp = await createImageBitmap(blob, {imageOrientation: 'from-image'}); }
    catch (e) {
      bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('Could not read a photo')); im.src = URL.createObjectURL(blob); });
    }
    const W0 = bmp.width, H0 = bmp.height;
    const w = Math.round(W0 * Math.min(1, maxH / H0)), h = Math.round(H0 * Math.min(1, maxH / H0));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', {willReadFrequently: true}); g.drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    return {canvas: c, w, h, rgb: g.getImageData(0, 0, w, h).data};
  }

  // how many photos are near-exact repeats of the one before (a frozen camera picture)
  function sameCount(views) {
    const th = views.map(v => { const c = document.createElement('canvas'); c.width = 48; c.height = 64; const g = c.getContext('2d', {willReadFrequently: true}); g.drawImage(v.canvas, 0, 0, 48, 64); return g.getImageData(0, 0, 48, 64).data; });
    let n = 0;
    for (let i = 1; i < th.length; i++) { let d = 0; const a = th[i], b = th[i - 1]; for (let j = 0; j < a.length; j += 4) d += Math.abs(a[j] - b[j]) + Math.abs(a[j + 1] - b[j + 1]) + Math.abs(a[j + 2] - b[j + 2]); if (d / (a.length * 0.75) < 0.5) n++; }
    return n;
  }

  function sampleFigure() {
    // a plain made-up mannequin, shown before any photos are loaded
    const P = [], C = [];
    let seed = 7; const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const ell = (cx, cy, cz, rx, ry, rz, n, col) => {
      for (let i = 0; i < n; i++) { const u = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - u * u); P.push(cx + rx * s * Math.cos(a), cy + ry * u, cz + rz * s * Math.sin(a)); C.push(col[0], col[1], col[2]); }
    };
    const skin = [222, 178, 150], shirt = [70, 150, 140], pants = [40, 52, 70], hair = [60, 42, 32];
    ell(0, 1.62, 0, .09, .115, .1, 2600, skin); ell(0, 1.67, -.015, .095, .08, .1, 1500, hair);
    ell(0, 1.47, 0, .055, .06, .055, 500, skin);
    ell(0, 1.2, 0, .19, .29, .12, 7000, shirt);
    ell(-.09, .48, 0, .075, .5, .075, 4200, pants); ell(.09, .48, 0, .075, .5, .075, 4200, pants);
    for (const sx of [-1, 1]) for (let i = 0; i < 2600; i++) { const t = r(), a = r() * Math.PI * 2; P.push(sx * (.23 + .1 * t) + .042 * Math.cos(a), 1.4 - .62 * t, .042 * Math.sin(a)); const c = t > .85 ? skin : shirt; C.push(c[0], c[1], c[2]); }
    return {positions: new Float32Array(P), colors: new Uint8Array(C), count: P.length / 3};
  }

  function mount(el, opts) {
    opts = opts || {};
    const base = opts.base != null ? opts.base : scriptBase;
    if (!document.getElementById('pcm-css')) { const st = document.createElement('style'); st.id = 'pcm-css'; st.textContent = CSS; document.head.appendChild(st); }
    el.classList.add('pcm');
    el.innerHTML = `
<div class="top"><div><h2>${esc(opts.title || 'Point cloud maker')}</h2><p>Turns a circle of photos of one person into 3D points you can spin, zoom and save.</p></div>${opts.onClose ? '<button type="button" class="pcm-back" data-k="back">Back to photos</button>' : ''}</div>
<div class="grid">
  <div>
    <div class="stage" id="pcmStage"><canvas aria-label="3D point cloud. Drag to turn, pinch or scroll to zoom, double-tap to reset."></canvas>
      <div class="tag" id="pcmTag">Sample figure, not from photos</div>
      <div class="bar">
        <button type="button" data-k="mode" aria-pressed="false">Hologram</button>
        <button type="button" data-k="spin" aria-pressed="true">Spin</button>
        <label>Dots <input type="range" min="0.4" max="3" step="0.1" value="1" id="pcmSize" aria-label="Dot size"></label>
        <span class="grow"></span>
        <button type="button" data-k="reset">Reset view</button>
        <button type="button" data-k="ply" disabled>Save PLY</button>
      </div>
    </div>
  </div>
  <div>
    <div class="panel">
      <label class="drop" id="pcmDrop"><input type="file" id="pcmFile" multiple accept=".zip,application/zip,image/*"><strong>Open a photo set</strong><span>A zip saved by the capture app, or the photos themselves in the order they were taken.</span></label>
      <p class="msg" id="pcmMsg" style="margin-top:10px">No photos loaded yet.</p>
      <div class="opts">
        <div><label for="pcmDetail">Detail</label><select id="pcmDetail"><option value="140">Quick</option><option value="200" selected>Normal</option><option value="280">Fine (slow on phones)</option></select></div>
        <div><label for="pcmHeight">Person's height (cm)</label><input type="number" id="pcmHeight" min="50" max="230" step="1" value="170" inputmode="numeric"></div>
        <div><label for="pcmTurn">They turned</label><select id="pcmTurn"><option value="auto">Work it out</option><option value="left">To their left</option><option value="right">To their right</option></select></div>
        <div><label for="pcmCut">Cutout</label><select id="pcmCut"><option value="ai">Find the person (AI)</option><option value="plain">Plain backdrop</option></select></div>
        <div><label for="pcmLine">Line up by skeleton</label><select id="pcmLine"><option value="on">On</option><option value="off">Off</option></select></div>
      </div>
      <button type="button" class="go" id="pcmGo" disabled>Make point cloud</button>
      <ol class="steps" id="pcmSteps">${STEPS.map(s => `<li data-s="${s[0]}">${s[1]}</li>`).join('')}</ol>
    </div>
    <div class="panel" id="pcmResult" hidden></div>
    <div class="panel" id="pcmShotsPanel" hidden><h3>Cutouts</h3><p class="hint">Green shows what was kept as the person in each photo. Tap a photo to leave it out, then make the cloud again.</p><div class="shots" id="pcmShots"></div></div>
  </div>
</div>`;
    const $ = id => el.querySelector('#' + id);
    const viewer = new root.PCViewer(el.querySelector('canvas'));
    if (!viewer.ok) $('pcmTag').textContent = 'This browser could not start 3D graphics.';
    viewer.setCloud(sampleFigure());

    const state = {shots: [], manifest: null, views: null, cloud: null, cutKey: '', busy: false, off: new Set()};
    try { const h = localStorage.getItem('pcm.height'); if (h) $('pcmHeight').value = h; } catch (e) {}

    // viewer controls
    el.querySelectorAll('.bar button').forEach(b => b.addEventListener('click', () => {
      const k = b.dataset.k;
      if (k === 'mode') { viewer.mode = viewer.mode === 'holo' ? 'color' : 'holo'; b.setAttribute('aria-pressed', viewer.mode === 'holo'); }
      else if (k === 'spin') { viewer.spin = !viewer.spin; b.setAttribute('aria-pressed', viewer.spin); }
      else if (k === 'reset') viewer.reset();
      else if (k === 'ply') savePLY();
    }));
    const backBtn = el.querySelector('[data-k=back]');
    if (backBtn) backBtn.addEventListener('click', () => { if (state.busy) return; opts.onClose(); });
    $('pcmSize').addEventListener('input', e => { viewer.size = +e.target.value; });
    if (opts.hologram) el.querySelector('[data-k=mode]').click();

    // file input + drag and drop
    $('pcmFile').addEventListener('change', e => { if (e.target.files.length) api.loadFiles(e.target.files); e.target.value = ''; });
    const drop = $('pcmDrop');
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files.length) api.loadFiles(e.dataTransfer.files); });
    $('pcmGo').addEventListener('click', () => api.run());
    $('pcmHeight').addEventListener('change', e => { try { localStorage.setItem('pcm.height', e.target.value); } catch (x) {} });

    const msg = (t, err) => { const m = $('pcmMsg'); m.textContent = t; m.classList.toggle('err', !!err); };
    const step = (id, frac) => {
      const order = STEPS.map(x => x[0]), at = order.indexOf(id);
      el.querySelectorAll('#pcmSteps li').forEach((li, i) => {
        li.classList.toggle('done', i < at || (i === at && frac >= 1));
        li.classList.toggle('on', i === at && frac < 1);
        if (i === at) li.style.setProperty('--p', Math.round((frac || 0) * 100) + '%');
      });
    };
    const resetSteps = () => el.querySelectorAll('#pcmSteps li').forEach(li => li.classList.remove('on', 'done'));

    const inFrame = (() => { try { return root.top !== root.self; } catch (e) { return true; } })();
    async function savePLY() {
      if (!state.cloud) return;
      const ply = root.PCCore.toPLY(state.cloud), stem = `person-${state.cloud.count}pts`;
      let name = stem + '.ply', blob = new Blob([ply], {type: 'application/octet-stream'});
      if (inFrame) {
        // The Claude viewer only saves certain file types, and .ply isn't one, so wrap it in a zip.
        try {
          if (!root.fflate) await loadScript(base + 'vendor/fflate.min.js');
          const z = root.fflate.zipSync({[name]: [new Uint8Array(ply.buffer || ply), {level: 6}]});
          name = stem + '.zip'; blob = new Blob([z], {type: 'application/zip'});
        } catch (e) { msg('Could not pack the PLY into a zip.', true); return; }
      }
      try {
        if (opts.save) { await opts.save(name, blob); msg(inFrame ? 'Saved a zip with the PLY file inside.' : 'PLY saved.'); return; }
        let dl = null;
        try { dl = root.claude && root.claude.use ? await root.claude.use('downloads') : null; } catch (e) {}
        if (dl) { await dl.save({filename: name, data: blob}); msg(inFrame ? 'Saved a zip with the PLY file inside.' : 'PLY saved.'); return; }
      } catch (e) { msg(e && e.code === 'declined' ? 'Save cancelled.' : ((e && e.message) || 'Could not save the file here.'), !(e && e.code === 'declined')); return; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    }

    function setShots(shots, manifest, label) {
      // level circle only: the raised circle is tilted, which this method doesn't handle yet
      const level = shots.filter(s => !s.ring);
      state.shots = (level.length >= 4 ? level : shots).sort((a, b) => a.index - b.index);
      state.manifest = manifest || null; state.views = null; state.cutKey = ''; state.off = new Set();
      const n = state.shots.length;
      if (manifest && /left/i.test(manifest.turnDirection || '')) $('pcmTurn').value = 'left';
      else if (manifest && /right/i.test(manifest.turnDirection || '')) $('pcmTurn').value = 'right';
      else $('pcmTurn').value = 'auto';
      const skipped = shots.length - state.shots.length;
      // a set can have gaps (deleted photos): each photo keeps its own angle, so say how many are missing
      const per = manifest && manifest.shotsPerRing ? +manifest.shotsPerRing : n, gaps = Math.max(0, per - n);
      const stepDeg = manifest && manifest.degreesPerTurn ? +manifest.degreesPerTurn : 360 / per;
      msg(n < 4 ? `Only ${n} photos found. At least 8 are needed.` : `${label || 'Photo set'}: ${n} photos, ${(+stepDeg.toFixed(1))}° apart${gaps ? `, ${gaps} left out` : ''}${skipped ? `. The ${skipped} photos from the raised circle are left out for now` : ''}.`, n < 4);
      $('pcmGo').disabled = n < 4;
      $('pcmShotsPanel').hidden = true; $('pcmResult').hidden = true; resetSteps();
    }

    const api = {
      destroy() { try { viewer.destroy(); } catch (e) {} },
      viewer,
      async loadZip(file) {
        if (!root.fflate) await loadScript(base + 'vendor/fflate.min.js');
        msg('Opening the zip…');
        const buf = new Uint8Array(await file.arrayBuffer());
        let files;
        try { files = root.fflate.unzipSync(buf); } catch (e) { msg('That zip could not be opened.', true); return; }
        let manifest = null;
        const jsonName = Object.keys(files).find(n => /(^|\/)capture\.json$/i.test(n));
        if (jsonName) { try { manifest = JSON.parse(new TextDecoder().decode(files[jsonName])); } catch (e) {} }
        const imgs = Object.keys(files).filter(n => /\.(jpe?g|png|webp)$/i.test(n) && !/(^|\/)(__MACOSX|\.)/.test(n)).sort();
        const rootDir = jsonName ? jsonName.slice(0, jsonName.lastIndexOf('/') + 1) : '';
        let shots;
        if (manifest && Array.isArray(manifest.images)) {
          shots = manifest.images.map(im => {
            const key = files[rootDir + im.file] ? rootDir + im.file : imgs.find(n => n.endsWith(im.file) || n.endsWith(im.file.split('/').pop()));
            return key ? {blob: new Blob([files[key]], {type: /png$/i.test(key) ? 'image/png' : 'image/jpeg'}), angleDeg: +im.angleDeg, ring: (im.ring || 1) - 1, index: (im.index || 1) - 1, name: key.split('/').pop()} : null;
          }).filter(Boolean);
        } else {
          shots = imgs.map((n, i) => ({blob: new Blob([files[n]], {type: /png$/i.test(n) ? 'image/png' : 'image/jpeg'}), angleDeg: i * 360 / imgs.length, ring: 0, index: i, name: n.split('/').pop()}));
        }
        setShots(shots, manifest, file.name || 'Zip');
      },
      async loadFiles(list) {
        const arr = [...list];
        const zip = arr.find(f => /\.zip$/i.test(f.name) || f.type === 'application/zip');
        if (zip) return api.loadZip(zip);
        const imgs = arr.filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic)$/i.test(f.name));
        imgs.sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true}) || a.lastModified - b.lastModified);
        setShots(imgs.map((f, i) => ({blob: f, angleDeg: i * 360 / imgs.length, ring: 0, index: i, name: f.name})), null, 'Photos');
        if (imgs.length) msg($('pcmMsg').textContent + ' Angles assume even turns in name order.');
      },
      loadShots(shots, manifest) {
        setShots(shots.map((s, i) => ({blob: s.blob, angleDeg: s.angleDeg != null ? +s.angleDeg : i * 360 / shots.length, ring: s.ring || 0, index: s.index != null ? s.index : i, name: s.name || `shot ${i + 1}`})), manifest, opts.setLabel || 'Photo set');
      },
      async run() {
        if (state.busy || state.shots.length < 4) return;
        state.busy = true; $('pcmGo').disabled = true; $('pcmResult').hidden = true;
        const detail = +$('pcmDetail').value, cut = $('pcmCut').value, line = $('pcmLine').value, heightCm = Math.max(50, Math.min(230, +$('pcmHeight').value || 170));
        const maxH = detail >= 280 ? 900 : 640;
        try {
          const key = cut + ':' + line + ':' + maxH;
          if (state.cutKey !== key) {
            step('read', 0); msg('Reading the photos…');
            const views = [];
            for (let i = 0; i < state.shots.length; i++) {
              const s = state.shots[i], d = await decode(s.blob, maxH);
              views.push(Object.assign(d, {angleDeg: s.angleDeg, name: s.name}));
              step('read', (i + 1) / state.shots.length); await tick();
            }
            // A frozen camera saves the same picture again and again. Carving one outline from every
            // angle makes a round lump, so stop and say so instead of showing a shape that means nothing.
            const same = sameCount(views);
            if (same >= Math.max(2, views.length * 0.25)) {
              throw new Error(same + 1 >= views.length
                ? `All ${views.length} photos in this set are the same picture, so there is nothing to build a 3D shape from. The camera picture froze during the capture. Take the set again; the capture now checks the picture before each photo.`
                : `${same} of these photos are exact copies of the photo before them, so the camera picture froze during the capture. Take the set again; the capture now checks the picture before each photo.`);
            }
            step('cut', 0);
            let net = null;
            if (cut === 'ai' || line === 'on') {
              msg('Loading the person finder (about 10 MB, first time only)…');
              try { net = await bodyPix(base); }
              catch (e) { msg(cut === 'ai' ? 'The person finder could not load here, so the plain-backdrop cutout is used and the photos are not lined up by skeleton.' : 'The person finder could not load here, so the photos are not lined up by skeleton.', true); }
            }
            msg('Cutting out the person in each photo…');
            let missed = 0;
            for (let i = 0; i < views.length; i++) {
              const v = views[i];
              let seg = null;
              v.pose = null;
              if (net) {
                seg = await net.segmentPerson(v.canvas, {internalResolution: 'high', segmentationThreshold: 0.55, maxDetections: 1, scoreThreshold: 0.2});
                if (line === 'on') v.pose = (seg.allPoses && seg.allPoses[0]) || null;
              }
              if (seg && cut === 'ai') {
                v.mask = Uint8Array.from(seg.data);
                let on = 0; for (let j = 0; j < v.mask.length; j++) on += v.mask[j];
                // The person finder saw nobody here: fall back to the plain-backdrop cutout for this photo.
                if (on < v.mask.length * 0.004 || on > v.mask.length * 0.6) { v.mask = root.PCCore.backdropMask(v.rgb, v.w, v.h, 42); missed++; }
              } else v.mask = root.PCCore.backdropMask(v.rgb, v.w, v.h, 42);
              step('cut', (i + 1) / views.length); await tick();
            }
            state.cutNote = missed ? `The person finder couldn't pick out the person in ${missed} of ${views.length} photos, so those used the plain-backdrop cutout.` : '';
            state.views = views; state.cutKey = key;
            drawShots();
          }
          step('line', 0);
          const use = state.views.filter((v, i) => !state.off.has(i));
          const map = {'Lining up by skeleton': 'line', 'Working out the turn direction': 'turn', 'Lining up the turns': 'turn', 'Carving the shape': 'carve', 'Finding the surface': 'carve', 'Painting the colours': 'paint'};
          msg('Building the 3D shape…');
          const pc = await root.PCCore.build(use.map(v => ({mask: v.mask, w: v.w, h: v.h, rgb: v.rgb, angleDeg: v.angleDeg, name: v.name, pose: v.pose})),
            {detail, heightCm, lineup: line === 'on', turn: $('pcmTurn').value, density: detail >= 280 ? 1 : 2, onProgress: (l, f) => { if (map[l]) step(map[l], f); }});
          step('paint', 1);
          state.cloud = pc;
          viewer.setCloud(pc);
          $('pcmTag').textContent = `${pc.count.toLocaleString()} points from ${pc.info.shots} photos`;
          el.querySelector('[data-k=ply]').disabled = false;
          showResult(pc.info);
          msg('Done. Drag to turn it, pinch or scroll to zoom.');
          { const st = el.querySelector('.stage'), r = st.getBoundingClientRect(); if (r.top < 0 || r.bottom > innerHeight) st.scrollIntoView({behavior: 'smooth', block: 'start'}); }
          if (opts.onCloud) opts.onCloud(pc);
        } catch (e) {
          console.error(e);
          msg((e && e.message) || 'Something went wrong while making the point cloud.', true);
        } finally { state.busy = false; $('pcmGo').disabled = false; }
      },
    };

    function drawShots() {
      const box = $('pcmShots'); box.innerHTML = '';
      state.views.forEach((v, i) => {
        const f = document.createElement('figure'), c = document.createElement('canvas');
        const tw = 90, th = Math.round(90 * v.h / v.w); c.width = tw; c.height = th;
        const g = c.getContext('2d'); g.drawImage(v.canvas, 0, 0, tw, th);
        const im = g.getImageData(0, 0, tw, th), d = im.data;
        for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
          const k = Math.floor(y * v.h / th) * v.w + Math.floor(x * v.w / tw), o = (y * tw + x) * 4;
          if (v.mask[k]) { d[o] = d[o] * .5 + 60; d[o + 1] = d[o + 1] * .5 + 120; d[o + 2] = d[o + 2] * .5 + 40; }
          else { d[o] *= .3; d[o + 1] *= .3; d[o + 2] *= .3; }
        }
        g.putImageData(im, 0, 0);
        // the skeleton points used to line this photo up
        if (v.pose && v.pose.keypoints) {
          g.fillStyle = '#ff3fb0';
          for (const k of v.pose.keypoints) {
            if (k.score < 0.25 || !/Shoulder|Hip/.test(k.part)) continue;
            g.beginPath(); g.arc(k.position.x * tw / v.w, k.position.y * th / v.h, 2.5, 0, 7); g.fill();
          }
        }
        f.appendChild(c);
        const cap = document.createElement('figcaption'); cap.textContent = Math.round(v.angleDeg) + '°'; f.appendChild(cap);
        f.tabIndex = 0; f.setAttribute('role', 'button'); f.setAttribute('aria-label', `Photo ${i + 1}, ${Math.round(v.angleDeg)} degrees. Tap to leave out.`);
        const toggle = () => { if (state.off.has(i)) state.off.delete(i); else state.off.add(i); f.classList.toggle('off', state.off.has(i)); };
        f.addEventListener('click', toggle); f.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
        if (state.off.has(i)) f.classList.add('off');
        box.appendChild(f);
      });
      $('pcmShotsPanel').hidden = false;
    }

    function lineNote(info) {
      const L = info.lineup;
      let t = '';
      if (info.poorCutouts) t += `${info.poorCutouts} photo${info.poorCutouts > 1 ? 's' : ''} lost part of the person in the cutout, so ${info.poorCutouts > 1 ? 'they were' : 'it was'} left out of the shape. `;
      if (L) t += L.found ? `Lined up by skeleton in ${L.found} of ${L.of} photos. ` : 'The skeleton wasn’t found in these photos, so they were lined up by outline only. ';
      return t;
    }

    function showResult(info) {
      const r = $('pcmResult');
      const manual = $('pcmTurn').value !== 'auto';
      const clash = manual && info.autoTurn !== info.turn && info.turnConfidence > 1.15;
      r.innerHTML = `<h3>Your point cloud</h3>
<div class="facts"><div><b>${(info.points / 1000).toFixed(0)}k</b><small>points</small></div><div><b>${info.voxelMm} mm</b><small>dot spacing</small></div><div><b>${info.shots}</b><small>photos used</small></div></div>
<p class="hint">Turned to their ${esc(info.turn)}${manual ? ' (from your setting)' : ' (worked out from the colours)'}. ${state.cutNote ? esc(state.cutNote) + ' ' : ''}${lineNote(info)}${clash ? `The colours suggest they turned to their ${esc(info.autoTurn)}. If the face looks pushed in, set “They turned” to “Work it out” and make it again.` : ''}</p>
<details><summary>How this works and what to expect</summary><p class="hint">Each photo gives the person's outline. Points that fall inside every outline around the circle are kept, which carves out the body shape, and each point takes its colour from the photos that see it straight on. Outlines can't see dents, so eye sockets, the gap under the chin and the space between arms and body come out filled in, and the face reads as a painted surface more than a sculpted one. Sharper outlines (plain backdrop, arms a little away from the body, steady turns) give a cleaner shape. Line up by skeleton finds the hips and shoulders in each photo, and centres each outline on them, which undoes sideways drift.</p></details>`;
      r.hidden = false;
    }

    return api;
  }

  root.PointCloudMaker = {mount};
})(self);
