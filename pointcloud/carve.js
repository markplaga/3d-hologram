/* Point cloud maker, core: turns a ring of person cutouts into a coloured point cloud.
   Method: silhouette carving (visual hull). The camera is fixed and the person turns in
   place, so each photo is the same body seen after a known turn. A voxel survives when it
   falls inside the person's outline in (almost) every photo. Colours come from the photos
   in which each surface point is visible and facing the camera.
   Camera model: orthographic (fine for a person a few metres away). World axes: y up,
   camera on +z looking at the person. A turn to the person's left (counterclockwise seen
   from above) is a positive angle.
   Works in the browser (window.PCCore) and in Node (module.exports). */
(function (root) {
  'use strict';

  const tick = () => new Promise(r => setTimeout(r, 0));

  // ---------- mask helpers ----------
  function cleanMask(m, w, h) {
    // keep the largest connected blob, then fill holes inside it
    const lab = new Int32Array(w * h), stack = new Int32Array(w * h);
    let best = 0, bestN = 0, id = 0;
    for (let s = 0; s < w * h; s++) {
      if (!m[s] || lab[s]) continue;
      id++; let n = 0, sp = 0; stack[sp++] = s; lab[s] = id;
      while (sp) {
        const p = stack[--sp]; n++;
        const x = p % w, y = (p / w) | 0;
        if (x > 0 && m[p - 1] && !lab[p - 1]) { lab[p - 1] = id; stack[sp++] = p - 1; }
        if (x < w - 1 && m[p + 1] && !lab[p + 1]) { lab[p + 1] = id; stack[sp++] = p + 1; }
        if (y > 0 && m[p - w] && !lab[p - w]) { lab[p - w] = id; stack[sp++] = p - w; }
        if (y < h - 1 && m[p + w] && !lab[p + w]) { lab[p + w] = id; stack[sp++] = p + w; }
      }
      if (n > bestN) { bestN = n; best = id; }
    }
    const out = new Uint8Array(w * h);
    if (!best) return out;
    // flood the outside from the border; whatever is not outside and not reached is inside
    const outside = new Uint8Array(w * h); let sp = 0;
    const push = p => { if (!outside[p] && lab[p] !== best) { outside[p] = 1; stack[sp++] = p; } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (sp) {
      const p = stack[--sp], x = p % w, y = (p / w) | 0;
      if (x > 0) push(p - 1); if (x < w - 1) push(p + 1); if (y > 0) push(p - w); if (y < h - 1) push(p + w);
    }
    for (let p = 0; p < w * h; p++) out[p] = outside[p] ? 0 : 1;
    return out;
  }

  function dilate(m, w, h, r) {
    if (r < 1) return m;
    const a = new Uint8Array(w * h), b = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      let last = -1e9;
      for (let x = 0; x < w; x++) { if (m[y * w + x]) last = x; a[y * w + x] = x - last <= r ? 1 : 0; }
      last = 1e9;
      for (let x = w - 1; x >= 0; x--) { if (m[y * w + x]) last = x; if (last - x <= r) a[y * w + x] = 1; }
    }
    for (let x = 0; x < w; x++) {
      let last = -1e9;
      for (let y = 0; y < h; y++) { if (a[y * w + x]) last = y; b[y * w + x] = y - last <= r ? 1 : 0; }
      last = 1e9;
      for (let y = h - 1; y >= 0; y--) { if (a[y * w + x]) last = y; if (last - y <= r) b[y * w + x] = 1; }
    }
    return b;
  }

  // outline facts for one view: top, bottom, torso centre
  function measure(v) {
    const {mask, w, h} = v;
    let top = -1, bottom = -1, area = 0;
    for (let y = 0; y < h; y++) {
      let any = 0;
      for (let x = 0; x < w; x++) if (mask[y * w + x]) { any = 1; area++; }
      if (any) { if (top < 0) top = y; bottom = y; }
    }
    if (top < 0) return {top: 0, bottom: 0, cx: w / 2, area: 0};
    const t0 = Math.round(top + (bottom - top) * 0.22), t1 = Math.round(top + (bottom - top) * 0.55);
    const xs = [];
    for (let y = t0; y <= t1; y += 2) for (let x = 0; x < w; x++) if (mask[y * w + x]) xs.push(x);
    xs.sort((a, b) => a - b);
    const cx = xs.length ? xs[xs.length >> 1] + 0.5 : w / 2;
    return {top, bottom, cx, area};
  }

  // ---------- skeleton line-up ----------
  // pose: body-pix pose {keypoints:[{part, score, position:{x,y}}]} in this view's pixels.
  function poseFacts(pose) {
    if (!pose || !pose.keypoints) return null;
    const kp = {};
    for (const k of pose.keypoints) if (k.score >= 0.25) kp[k.part] = k.position;
    const xs = (a, b) => [kp[a], kp[b]].filter(Boolean).map(p => p.x);
    const hips = xs('leftHip', 'rightHip'), sh = xs('leftShoulder', 'rightShoulder');
    const mean = a => a.reduce((t, x) => t + x, 0) / a.length;
    let axisX = null;
    // hips sit closest to the line they turn around; shoulders help when the hips are hidden
    if (hips.length && sh.length) axisX = (2 * mean(hips) + mean(sh)) / 3;
    else if (hips.length) axisX = mean(hips);
    else if (sh.length) axisX = mean(sh);
    return {axisX};
  }

  // Re-centre each outline on the body's own turning line. The hips and shoulders the person finder sees
  // and the middle of the torso outline each wander a little from photo to photo in their own ways, so
  // averaging the two tracks a person who drifts sideways better than either one alone.
  function lineUp(views) {
    const out = {found: 0, of: views.length, meanShift: 0};
    let shift = 0;
    for (const v of views) {
      const f = poseFacts(v.pose), H = Math.max(1, v.m.bottom - v.m.top);
      if (!f || f.axisX == null || Math.abs(f.axisX - v.m.cx) > 0.15 * H) continue;
      const cx = (f.axisX + v.m.cx) / 2;
      shift += Math.abs(cx - v.m.cx); v.m.cx = cx; out.found++;
    }
    out.meanShift = out.found ? +(shift / out.found).toFixed(1) : 0;
    return out;
  }

  // ---------- carving ----------
  // grid: voxel size vs (px), Nx=Nz, Ny; voxel centre x = (ix+.5)*vs - R, y px = top + (iy+.5)*vs
  function makeGrid(views, Ny, pad) {
    let top = 1e9, bottom = -1e9;
    for (const v of views) { top = Math.min(top, v.m.top); bottom = Math.max(bottom, v.m.bottom + 1); }
    const vs = (bottom - top) / Ny;
    let R = 0;
    for (const v of views) {
      const {mask, w, h} = v, cx = v.m.cx;
      for (let y = v.m.top; y <= v.m.bottom; y++) for (let x = 0; x < w; x++)
        if (mask[y * w + x]) R = Math.max(R, Math.abs(x + 0.5 - cx));
    }
    R += vs * (pad || 2);
    const N = Math.max(4, Math.ceil(2 * R / vs));
    return {top, bottom, vs, R: N * vs / 2, N, Ny};
  }

  // per view lookup: inside[u*Ny + iy] for integer pixel column u
  function columnTables(views, g, dil) {
    for (const v of views) {
      const {w, h} = v, m = dilate(v.mask, w, h, dil);
      const t = new Uint8Array(w * g.Ny);
      for (let iy = 0; iy < g.Ny; iy++) {
        const y = Math.min(h - 1, Math.max(0, Math.floor(g.top + (iy + 0.5) * g.vs)));
        for (let u = 0; u < w; u++) t[u * g.Ny + iy] = m[y * w + u];
      }
      v.tab = t;
    }
  }

  function uOf(v, x, z) { // pixel column of world (x,z) in view v
    const a = v.rad;
    return v.m.cx + v.dx + x * Math.cos(a) + z * Math.sin(a);
  }

  // count misses per voxel; returns Uint8 misses (index (iy*N+iz)*N+ix)
  function missCounts(views, g, skip) {
    const {N, Ny, vs, R} = g, miss = new Uint8Array(N * N * Ny);
    for (let iz = 0; iz < N; iz++) {
      const z = (iz + 0.5) * vs - R;
      for (let ix = 0; ix < N; ix++) {
        const x = (ix + 0.5) * vs - R;
        if (x * x + z * z > R * R) { for (let iy = 0; iy < Ny; iy++) miss[(iy * N + iz) * N + ix] = 255; continue; }
        for (let vi = 0; vi < views.length; vi++) {
          if (vi === skip) continue;
          const v = views[vi], u = Math.floor(uOf(v, x, z));
          if (u < 0 || u >= v.w) { for (let iy = 0; iy < Ny; iy++) { const k = (iy * N + iz) * N + ix; if (miss[k] < 250) miss[k]++; } continue; }
          const base = u * Ny;
          for (let iy = 0; iy < Ny; iy++) if (!v.tab[base + iy]) { const k = (iy * N + iz) * N + ix; if (miss[k] < 250) miss[k]++; }
        }
      }
    }
    return miss;
  }

  function volume(miss, k) { let n = 0; for (let i = 0; i < miss.length; i++) if (miss[i] <= k) n++; return n; }

  function setAngles(views, sign) { for (const v of views) v.rad = sign * (v.angleDeg + (v.da || 0)) * Math.PI / 180; }

  // how many voxels approved by the other views land inside this view's outline
  function agreeScore(views, g, vi, missOthers, k) {
    const {N, Ny, vs, R} = g, v = views[vi];
    let s = 0;
    for (let iz = 0; iz < N; iz++) {
      const z = (iz + 0.5) * vs - R;
      for (let ix = 0; ix < N; ix++) {
        const x = (ix + 0.5) * vs - R, u = Math.floor(uOf(v, x, z));
        for (let iy = 0; iy < Ny; iy++) {
          if (missOthers[(iy * N + iz) * N + ix] > k) continue;
          s += (u >= 0 && u < v.w && v.tab[u * Ny + iy]) ? 1 : -1;
        }
      }
    }
    return s;
  }

  // average colour difference of surface points between neighbouring shots that both see them
  function colourDisagreement(views, g, k) {
    const {N, Ny, vs, R} = g, miss = missCounts(views, g), NN = N * N;
    const occ = i => i >= 0 && i < miss.length && miss[i] <= k;
    const pts = [];
    for (let iy = 1; iy < Ny - 1; iy++) for (let iz = 1; iz < N - 1; iz++) for (let ix = 1; ix < N - 1; ix++) {
      const i = (iy * N + iz) * N + ix;
      if (!occ(i)) continue;
      if (!occ(i - 1) || !occ(i + 1) || !occ(i - N) || !occ(i + N) || !occ(i - NN) || !occ(i + NN)) pts.push(ix, iy, iz);
    }
    const S = pts.length / 3, nv = views.length;
    const cols = new Float32Array(S * nv * 3).fill(-1);
    views.forEach((v, vi) => {
      const ca = Math.cos(v.rad), sa = Math.sin(v.rad), bins = Math.ceil(v.w / vs) + 2;
      const zb = new Float32Array(bins * Ny).fill(-1e9), us = new Float32Array(S), ds = new Float32Array(S);
      for (let s = 0; s < S; s++) {
        const x = (pts[3 * s] + .5) * vs - R, z = (pts[3 * s + 2] + .5) * vs - R;
        us[s] = v.m.cx + v.dx + x * ca + z * sa; ds[s] = -x * sa + z * ca;
        const b = Math.floor(us[s] / vs) + 1; if (b < 0 || b >= bins) continue;
        const id = b * Ny + pts[3 * s + 1]; if (ds[s] > zb[id]) zb[id] = ds[s];
      }
      for (let s = 0; s < S; s++) {
        const b = Math.floor(us[s] / vs) + 1; if (b < 0 || b >= bins) continue;
        if (ds[s] < zb[b * Ny + pts[3 * s + 1]] - 0.75 * vs) continue;
        const c = sample(v, us[s], g.top + (pts[3 * s + 1] + .5) * vs); if (!c) continue;
        cols.set(c, (s * nv + vi) * 3);
      }
    });
    let sum = 0, n = 0;
    for (let s = 0; s < S; s++) for (let vi = 0; vi < nv; vi++) {
      const a = (s * nv + vi) * 3, b = (s * nv + (vi + 1) % nv) * 3;
      if (cols[a] < 0 || cols[b] < 0) continue;
      sum += Math.abs(cols[a] - cols[b]) + Math.abs(cols[a + 1] - cols[b + 1]) + Math.abs(cols[a + 2] - cols[b + 2]); n++;
    }
    return n ? sum / n : 1e9;
  }

  async function refine(views, g, k, sign, onStep) {
    // nudge each shot's angle and sideways position so the outlines agree better
    const tries = [];
    for (const da of [-6, -3, 0, 3, 6]) for (const dx of [-2, 0, 2]) tries.push([da, dx * g.vs]);
    for (let pass = 0; pass < 2; pass++) {
      for (let vi = 0; vi < views.length; vi++) {
        const v = views[vi];
        const others = missCounts(views, g, vi);
        const kk = Math.max(0, k - 1);
        let best = -Infinity, bda = v.da, bdx = v.dx;
        const da0 = v.da, dx0 = v.dx;
        for (const [da, dx] of tries) {
          v.da = da0 + da / (pass + 1); v.dx = dx0 + dx / (pass + 1);
          if (Math.abs(v.da) > 12) continue;
          setAngles([v], sign);
          const sc = agreeScore(views, g, vi, others, kk) - (Math.abs(v.da) + Math.abs(v.dx / g.vs)) * 0.5;
          if (sc > best) { best = sc; bda = v.da; bdx = v.dx; }
        }
        v.da = bda; v.dx = bdx; setAngles([v], sign);
        if (onStep) onStep(pass * views.length + vi + 1, 2 * views.length);
        await tick();
      }
    }
  }

  function largestComponent(occ, N, Ny) {
    const lab = new Int32Array(occ.length), stack = new Int32Array(occ.length);
    let id = 0, best = 0, bestN = 0;
    const NN = N * N;
    for (let s = 0; s < occ.length; s++) {
      if (!occ[s] || lab[s]) continue;
      id++; let n = 0, sp = 0; stack[sp++] = s; lab[s] = id;
      while (sp) {
        const p = stack[--sp]; n++;
        const ix = p % N, iz = ((p / N) | 0) % N, iy = (p / NN) | 0;
        const nb = [ix > 0 ? p - 1 : -1, ix < N - 1 ? p + 1 : -1, iz > 0 ? p - N : -1, iz < N - 1 ? p + N : -1, iy > 0 ? p - NN : -1, iy < Ny - 1 ? p + NN : -1];
        for (const q of nb) if (q >= 0 && occ[q] && !lab[q]) { lab[q] = id; stack[sp++] = q; }
      }
      if (n > bestN) { bestN = n; best = id; }
    }
    // nothing carved: leave it empty (lab is 0 everywhere, which would otherwise fill the whole grid)
    if (!best) return;
    for (let p = 0; p < occ.length; p++) occ[p] = lab[p] === best ? 1 : 0;
  }

  // ---------- main ----------
  // views: [{mask:Uint8Array, w, h, angleDeg, rgb: Uint8ClampedArray (w*h*4), name}]
  // opts: {detail (voxels tall), tolerance (allowed misses, or null = auto), turn ('auto'|'left'|'right'),
  //        refine (bool), heightCm, density (points per surface voxel), onProgress(label, frac)}
  async function build(viewsIn, opts) {
    const o = Object.assign({detail: 200, tolerance: null, turn: 'auto', refine: false, heightCm: 170, density: 2, onProgress: () => {}}, opts || {});
    const P = o.onProgress;
    const views = viewsIn.map(v => Object.assign({}, v, {mask: cleanMask(v.mask, v.w, v.h), da: 0, dx: 0}));
    for (const v of views) v.m = measure(v);
    const bad = views.filter(v => v.m.area < v.w * v.h * 0.004);
    if (bad.length > views.length / 3) throw new Error('The person could not be found in most photos.');
    // A cutout much smaller or shorter than the others has lost part of the person (the person finder
    // often struggles with a back view). Carving with it would cut that part away from every angle,
    // so leave it out of the shape.
    const med = a => { const s = a.slice().sort((p, q) => p - q); return s[s.length >> 1]; };
    const ok = views.filter(v => v.m.area >= v.w * v.h * 0.004);
    const mA = med(ok.map(v => v.m.area)), mH = med(ok.map(v => v.m.bottom - v.m.top));
    const use = ok.filter(v => v.m.area >= mA * 0.45 && v.m.bottom - v.m.top >= mH * 0.8);
    if (use.length < Math.max(4, ok.length / 2)) throw new Error('The person could only be cut out cleanly in ' + use.length + ' of ' + views.length + ' photos, which is too few to build a shape. A plainer background and brighter light help.');
    const n = use.length;
    const k = o.tolerance != null ? o.tolerance : Math.max(1, Math.floor(n / 16));
    const info = {shots: n, skippedShots: views.length - n, poorCutouts: ok.length - n, tolerance: k};

    // 0. line each photo up by the skeleton the person finder saw
    if (o.lineup) { P('Lining up by skeleton', 0); info.lineup = lineUp(use); P('Lining up by skeleton', 1); await tick(); }

    // 1. which way did they turn? Outlines alone can't tell (the wrong way gives the same
    // outlines with front and back swapped), so check which way the colours agree.
    P('Working out the turn direction', 0);
    const gLow = makeGrid(use, 72, 3);
    columnTables(use, gLow, 1);
    const cons = {};
    for (const s of [1, -1]) { setAngles(use, s); cons[s] = colourDisagreement(use, gLow, k); await tick(); }
    let sign = cons[1] <= cons[-1] ? 1 : -1;
    info.autoTurn = sign > 0 ? 'left' : 'right';
    info.turnConfidence = +(Math.max(cons[1], cons[-1]) / Math.max(1e-6, Math.min(cons[1], cons[-1]))).toFixed(2);
    if (o.turn === 'left') sign = 1; else if (o.turn === 'right') sign = -1;
    info.turn = sign > 0 ? 'left' : 'right';
    setAngles(use, sign);

    // 2. even out uneven turns
    if (o.refine && n >= 6) {
      const gR = makeGrid(use, 72, 3);
      columnTables(use, gR, 1);
      await refine(use, gR, k, sign, (i, t) => P('Lining up the turns', i / t));
      info.adjust = use.map(v => ({name: v.name, deg: +v.da.toFixed(1), px: +v.dx.toFixed(1)}));
    }

    // 3. carve at full detail
    P('Carving the shape', 0);
    const g = makeGrid(use, Math.round(o.detail), 2);
    columnTables(use, g, Math.max(1, Math.round(g.vs * 0.6)));
    const {N, Ny, vs, R} = g, NN = N * N;
    const occ = new Uint8Array(NN * Ny);
    // carve column by column so we can report progress
    const miss = new Uint8Array(Ny);
    for (let iz = 0; iz < N; iz++) {
      const z = (iz + 0.5) * vs - R;
      for (let ix = 0; ix < N; ix++) {
        const x = (ix + 0.5) * vs - R;
        if (x * x + z * z > R * R) continue;
        miss.fill(0);
        for (const v of use) {
          const u = Math.floor(uOf(v, x, z));
          if (u < 0 || u >= v.w) { for (let iy = 0; iy < Ny; iy++) miss[iy]++; continue; }
          const base = u * Ny;
          for (let iy = 0; iy < Ny; iy++) if (!v.tab[base + iy]) miss[iy]++;
        }
        for (let iy = 0; iy < Ny; iy++) if (miss[iy] <= k) occ[(iy * N + iz) * N + ix] = 1;
      }
      if (iz % 8 === 0) { P('Carving the shape', iz / N); await tick(); }
    }
    largestComponent(occ, N, Ny);

    // 4. surface voxels and normals
    P('Finding the surface', 0); await tick();
    const at = (ix, iy, iz) => (ix < 0 || iy < 0 || iz < 0 || ix >= N || iy >= Ny || iz >= N) ? 0 : occ[(iy * N + iz) * N + ix];
    const surf = [];
    for (let iy = 0; iy < Ny; iy++) for (let iz = 0; iz < N; iz++) for (let ix = 0; ix < N; ix++) {
      if (!occ[(iy * N + iz) * N + ix]) continue;
      if (!at(ix - 1, iy, iz) || !at(ix + 1, iy, iz) || !at(ix, iy - 1, iz) || !at(ix, iy + 1, iz) || !at(ix, iy, iz - 1) || !at(ix, iy, iz + 1)) surf.push(ix, iy, iz);
    }
    const S = surf.length / 3;
    if (!S) throw new Error('Nothing was left after carving. The photos may not line up.');
    const nrm = new Float32Array(S * 3);
    const r = 2;
    for (let s = 0; s < S; s++) {
      const ix = surf[3 * s], iy = surf[3 * s + 1], iz = surf[3 * s + 2];
      let gx = 0, gy = 0, gz = 0;
      for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) for (let c = -r; c <= r; c++) {
        if (!at(ix + a, iy + b, iz + c)) { gx += a; gy += b; gz += c; }
      }
      // y index grows downward in the photo, so flip to world-up
      const L = Math.hypot(gx, gy, gz) || 1;
      nrm[3 * s] = gx / L; nrm[3 * s + 1] = -gy / L; nrm[3 * s + 2] = gz / L;
    }

    // 5. colours: z-buffer per view, then blend the views that see each point head-on
    const acc = new Float32Array(S * 4);
    const fb = new Float32Array(S * 4); // fallback: best-facing view even if barely facing
    for (let vi = 0; vi < use.length; vi++) {
      const v = use[vi], ca = Math.cos(v.rad), sa = Math.sin(v.rad);
      const bins = Math.ceil(v.w / vs) + 2;
      const zb = new Float32Array(bins * Ny).fill(-1e9);
      const us = new Float32Array(S), ds = new Float32Array(S);
      for (let s = 0; s < S; s++) {
        const x = (surf[3 * s] + 0.5) * vs - R, z = (surf[3 * s + 2] + 0.5) * vs - R;
        const u = v.m.cx + v.dx + x * ca + z * sa, d = -x * sa + z * ca;
        us[s] = u; ds[s] = d;
        const b = Math.floor(u / vs) + 1;
        if (b < 0 || b >= bins) continue;
        const idx = b * Ny + surf[3 * s + 1];
        if (d > zb[idx]) zb[idx] = d;
      }
      // toward-camera direction in body coordinates
      const cxv = -sa, czv = ca;
      for (let s = 0; s < S; s++) {
        const b = Math.floor(us[s] / vs) + 1;
        if (b < 0 || b >= bins) continue;
        if (ds[s] < zb[b * Ny + surf[3 * s + 1]] - 1.5 * vs) continue; // hidden
        const facing = nrm[3 * s] * cxv + nrm[3 * s + 2] * czv;
        const py = g.top + (surf[3 * s + 1] + 0.5) * vs;
        const col = sample(v, us[s], py);
        if (!col) continue;
        if (facing > 0.15) {
          const wgt = facing * facing * facing * facing;
          acc[4 * s] += col[0] * wgt; acc[4 * s + 1] += col[1] * wgt; acc[4 * s + 2] += col[2] * wgt; acc[4 * s + 3] += wgt;
        }
        if (facing + 1.01 > fb[4 * s + 3]) { fb[4 * s] = col[0]; fb[4 * s + 1] = col[1]; fb[4 * s + 2] = col[2]; fb[4 * s + 3] = facing + 1.01; }
      }
      P('Painting the colours', (vi + 1) / use.length);
      await tick();
    }

    // 6. points in metres: feet at y = 0, body centred on the turning axis
    const dens = Math.max(1, Math.round(o.density));
    const m = (o.heightCm / 100) / (g.bottom - g.top);
    const pos = new Float32Array(S * dens * 3), rgb = new Uint8Array(S * dens * 3), nOut = new Float32Array(S * dens * 3);
    let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let s = 0, o3 = 0; s < S; s++) {
      let c;
      if (acc[4 * s + 3] > 0) c = [acc[4 * s] / acc[4 * s + 3], acc[4 * s + 1] / acc[4 * s + 3], acc[4 * s + 2] / acc[4 * s + 3]];
      else if (fb[4 * s + 3] > 0) c = [fb[4 * s], fb[4 * s + 1], fb[4 * s + 2]];
      else c = [128, 128, 128];
      for (let d = 0; d < dens; d++, o3 += 3) {
        const jx = d ? rnd() - 0.5 : 0, jy = d ? rnd() - 0.5 : 0, jz = d ? rnd() - 0.5 : 0;
        pos[o3] = ((surf[3 * s] + 0.5 + jx) * vs - R) * m;
        pos[o3 + 1] = (g.bottom - (g.top + (surf[3 * s + 1] + 0.5 + jy) * vs)) * m;
        pos[o3 + 2] = ((surf[3 * s + 2] + 0.5 + jz) * vs - R) * m;
        rgb[o3] = c[0]; rgb[o3 + 1] = c[1]; rgb[o3 + 2] = c[2];
        nOut[o3] = nrm[3 * s]; nOut[o3 + 1] = nrm[3 * s + 1]; nOut[o3 + 2] = nrm[3 * s + 2];
      }
    }
    let solid = 0; for (let i = 0; i < occ.length; i++) solid += occ[i];
    Object.assign(info, {points: S * dens, surfaceVoxels: S, solidVoxels: solid, grid: [N, Ny, N], voxelMm: +(vs * m * 1000).toFixed(1), heightCm: o.heightCm});
    P('Done', 1);
    return {positions: pos, colors: rgb, normals: nOut, count: S * dens, info};
  }

  function sample(v, x, y) {
    const {w, h, rgb} = v;
    if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return null;
    const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), fx = x - x0, fy = y - y0;
    const o = [];
    for (let c = 0; c < 3; c++) {
      const a = rgb[(y0 * w + x0) * 4 + c], b = rgb[(y0 * w + x1) * 4 + c], d = rgb[(y1 * w + x0) * 4 + c], e = rgb[(y1 * w + x1) * 4 + c];
      o.push((a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy);
    }
    return o;
  }

  // ---------- PLY ----------
  function toPLY(pc) {
    const head = `ply\nformat binary_little_endian 1.0\ncomment made by Point cloud maker (silhouette carving), units: metres, y up\nelement vertex ${pc.count}\nproperty float x\nproperty float y\nproperty float z\nproperty float nx\nproperty float ny\nproperty float nz\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n`;
    const hb = new TextEncoder().encode(head), rec = 27;
    const buf = new ArrayBuffer(hb.length + rec * pc.count), dv = new DataView(buf);
    new Uint8Array(buf).set(hb);
    let o = hb.length;
    for (let i = 0; i < pc.count; i++, o += rec) {
      for (let c = 0; c < 3; c++) dv.setFloat32(o + 4 * c, pc.positions[3 * i + c], true);
      for (let c = 0; c < 3; c++) dv.setFloat32(o + 12 + 4 * c, pc.normals ? pc.normals[3 * i + c] : 0, true);
      for (let c = 0; c < 3; c++) dv.setUint8(o + 24 + c, pc.colors[3 * i + c]);
    }
    return new Uint8Array(buf);
  }

  // ---------- plain backdrop cutout (no AI) ----------
  // background colour taken from the photo's edges; person = pixels far from it
  function backdropMask(rgb, w, h, strength) {
    const samples = [];
    const step = Math.max(1, Math.floor((w + h) / 400));
    for (let x = 0; x < w; x += step) for (const y of [0, 1, 2, h - 3]) samples.push((y * w + x) * 4);
    for (let y = 0; y < h; y += step) for (const x of [0, 1, w - 2, w - 1]) samples.push((y * w + x) * 4);
    // a few background colours (simple k-means, k=4)
    let cent = [0, 1, 2, 3].map(i => { const p = samples[Math.floor(i * samples.length / 4)]; return [rgb[p], rgb[p + 1], rgb[p + 2]]; });
    for (let it = 0; it < 6; it++) {
      const sum = cent.map(() => [0, 0, 0, 0]);
      for (const p of samples) {
        let bi = 0, bd = 1e9;
        cent.forEach((c, i) => { const d = (rgb[p] - c[0]) ** 2 + (rgb[p + 1] - c[1]) ** 2 + (rgb[p + 2] - c[2]) ** 2; if (d < bd) { bd = d; bi = i; } });
        sum[bi][0] += rgb[p]; sum[bi][1] += rgb[p + 1]; sum[bi][2] += rgb[p + 2]; sum[bi][3]++;
      }
      cent = cent.map((c, i) => sum[i][3] ? [sum[i][0] / sum[i][3], sum[i][1] / sum[i][3], sum[i][2] / sum[i][3]] : c);
    }
    const thr = (strength || 40) ** 2;
    const m = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const r = rgb[4 * i], g = rgb[4 * i + 1], b = rgb[4 * i + 2];
      let bd = 1e9;
      for (const c of cent) { const d = (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2; if (d < bd) bd = d; }
      m[i] = bd > thr ? 1 : 0;
    }
    // close small gaps: dilate then erode by 2
    const d = dilate(m, w, h, 2), inv = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) inv[i] = d[i] ? 0 : 1;
    const e = dilate(inv, w, h, 2);
    for (let i = 0; i < w * h; i++) m[i] = e[i] ? 0 : 1;
    return m;
  }

  const api = {build, toPLY, backdropMask, cleanMask, poseFacts};
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PCCore = api;
})(typeof self !== 'undefined' ? self : this);
