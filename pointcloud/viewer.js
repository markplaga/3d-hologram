/* Point cloud viewer: WebGL points with orbit, zoom, true-colour and hologram looks.
   new PCViewer(canvas) ; .setCloud({positions, colors, count}) ; .mode = 'color'|'holo' ;
   .spin = true|false ; .size = number ; .reset() */
(function (root) {
  'use strict';
  const VS = `
attribute vec3 p; attribute vec3 c;
uniform mat4 mvp; uniform float sz; uniform float vh; uniform float t; uniform float h;
varying vec3 vc; varying float vy;
void main(){
  vec4 q = mvp * vec4(p, 1.0);
  gl_Position = q;
  gl_PointSize = max(1.0, sz * vh / q.w);
  vc = c; vy = p.y / max(h, 0.01);
}`;
  const FS = `
precision mediump float;
varying vec3 vc; varying float vy;
uniform float holo; uniform float t; uniform float base; uniform float gain;
void main(){
  vec2 d = gl_PointCoord - 0.5; float r = dot(d, d);
  if (r > 0.25) discard;
  if (holo < 0.5) { gl_FragColor = vec4(vc, 1.0); return; }
  float lum = dot(vc, vec3(0.3, 0.59, 0.11));
  vec3 tint = mix(vec3(0.15, 0.55, 1.0), vec3(0.55, 1.0, 1.0), lum);
  float scan = 0.65 + 0.35 * step(0.5, fract(vy * 70.0 - t * 0.6));
  float sweep = exp(-pow((vy - fract(t * 0.18) * 1.3 + 0.15) * 14.0, 2.0)) * 1.6;
  float flick = 0.92 + 0.08 * sin(t * 37.0 + vy * 9.0);
  float soft = 1.0 - r * 3.2;
  vec3 col = tint * (0.25 + 1.1 * lum) * scan * flick + vec3(0.6, 1.0, 1.0) * sweep * 0.35;
  if (base > 0.5) col = vec3(0.2, 0.75, 1.0) * 0.55;
  gl_FragColor = vec4(col * soft * (base > 0.5 ? 0.55 : gain), 1.0);
}`;

  function mul(a, b) { const o = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; } return o; }
  function persp(fov, asp, n, f) { const t = 1 / Math.tan(fov / 2), o = new Float32Array(16); o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f); return o; }
  function look(eye, at) {
    const z = norm([eye[0] - at[0], eye[1] - at[1], eye[2] - at[2]]), x = norm(cross([0, 1, 0], z)), y = cross(z, x);
    return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
  }
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  class PCViewer {
    constructor(canvas) {
      this.cv = canvas;
      const gl = this.gl = canvas.getContext('webgl', {antialias: true, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: false});
      this.ok = !!gl;
      this.mode = 'color'; this.spin = true; this.size = 1; this.yaw = 0.5; this.pitch = 0.12; this.dist = 3; this.h = 1.7;
      this.count = 0; this.t0 = performance.now();
      if (!gl) return;
      const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
      const pr = this.pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
      this.u = {}; for (const n of ['mvp', 'sz', 'vh', 't', 'h', 'holo', 'base', 'gain']) this.u[n] = gl.getUniformLocation(pr, n);
      this.aP = gl.getAttribLocation(pr, 'p'); this.aC = gl.getAttribLocation(pr, 'c');
      this.bp = gl.createBuffer(); this.bc = gl.createBuffer();
      this.ring = this._ringBuffers();
      this._input();
      const loop = () => { this._frame(); this.raf = requestAnimationFrame(loop); };
      this.raf = requestAnimationFrame(loop);
    }
    destroy() { cancelAnimationFrame(this.raf); this.raf = 0; const gl = this.gl; try { gl && gl.getExtension('WEBGL_lose_context') && gl.getExtension('WEBGL_lose_context').loseContext(); } catch (e) {} }
    _ringBuffers() {
      const gl = this.gl, pts = [], col = [];
      for (const [rad, n] of [[0.42, 260], [0.36, 220], [0.3, 180]]) for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; pts.push(Math.cos(a) * rad, -0.005, Math.sin(a) * rad); col.push(.3, .8, 1); }
      const bp = gl.createBuffer(), bc = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, bp); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, bc); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(col), gl.STATIC_DRAW);
      return {bp, bc, n: pts.length / 3};
    }
    setCloud(pc) {
      if (!this.ok) return;
      const gl = this.gl, n = pc.count, c = new Float32Array(n * 3);
      for (let i = 0; i < n * 3; i++) c[i] = pc.colors[i] / 255;
      let top = 0, maxR = 0.2;
      for (let i = 0; i < n; i++) { top = Math.max(top, pc.positions[3 * i + 1]); maxR = Math.max(maxR, Math.hypot(pc.positions[3 * i], pc.positions[3 * i + 2])); }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bp); gl.bufferData(gl.ARRAY_BUFFER, pc.positions, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bc); gl.bufferData(gl.ARRAY_BUFFER, c, gl.STATIC_DRAW);
      this.count = n; this.h = top || 1.7; this.r = maxR;
      // point size from spacing: about one voxel
      this.baseSize = pc.spacing || Math.cbrt(this.h * maxR * maxR * 4 / Math.max(1, n)) * 1.0;
      this.reset();
    }
    reset() { this.yaw = 0.35; this.pitch = 0.1; this.dist = Math.max(1.2, this.h * 1.65); }
    _input() {
      const cv = this.cv, pts = new Map();
      let pinch0 = 0, dist0 = 0;
      cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); this.held = true; if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a[0] - b[0], a[1] - b[1]); dist0 = this.dist; } });
      cv.addEventListener('pointermove', e => {
        if (!pts.has(e.pointerId)) return;
        const prev = pts.get(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]);
        if (pts.size === 1) { this.yaw -= (e.clientX - prev[0]) * 0.008; this.pitch = Math.max(-1.2, Math.min(1.2, this.pitch + (e.clientY - prev[1]) * 0.006)); }
        else if (pts.size === 2 && pinch0) { const [a, b] = [...pts.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); this.dist = Math.max(0.3, Math.min(12, dist0 * pinch0 / d)); }
      });
      const up = e => { pts.delete(e.pointerId); if (pts.size < 2) pinch0 = 0; if (!pts.size) this.held = false; };
      cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
      cv.addEventListener('wheel', e => { e.preventDefault(); this.dist = Math.max(0.3, Math.min(12, this.dist * Math.exp(e.deltaY * 0.0012))); }, {passive: false});
      cv.addEventListener('dblclick', () => this.reset());
    }
    _frame() {
      const gl = this.gl, cv = this.cv, dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
      if (!W || !H) return;
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
      const t = (performance.now() - this.t0) / 1000, dt = this._last ? t - this._last : 0; this._last = t;
      const still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (this.spin && !this.held && !still) this.yaw += dt * 0.45;
      gl.viewport(0, 0, W, H);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const holo = this.mode === 'holo';
      const at = [0, this.h * 0.5, 0];
      const eye = [at[0] + Math.sin(this.yaw) * Math.cos(this.pitch) * this.dist, at[1] + Math.sin(this.pitch) * this.dist, at[2] + Math.cos(this.yaw) * Math.cos(this.pitch) * this.dist];
      const mvp = mul(persp(0.75, W / H, 0.05, 50), look(eye, at));
      gl.useProgram(this.pr);
      gl.uniformMatrix4fv(this.u.mvp, false, mvp);
      gl.uniform1f(this.u.vh, H / (2 * Math.tan(0.375)));
      gl.uniform1f(this.u.t, still ? 0 : t); gl.uniform1f(this.u.h, this.h); gl.uniform1f(this.u.holo, holo ? 1 : 0);
      gl.uniform1f(this.u.gain, Math.min(0.5, 0.075 / (this.size * this.size)) * (this.glow || 1));
      if (holo) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.disable(gl.DEPTH_TEST); }
      else { gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); }
      const draw = (bp, bc, n, base, sz) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, bp); gl.enableVertexAttribArray(this.aP); gl.vertexAttribPointer(this.aP, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, bc); gl.enableVertexAttribArray(this.aC); gl.vertexAttribPointer(this.aC, 3, gl.FLOAT, false, 0, 0);
        gl.uniform1f(this.u.base, base); gl.uniform1f(this.u.sz, sz); gl.drawArrays(gl.POINTS, 0, n);
      };
      if (holo) draw(this.ring.bp, this.ring.bc, this.ring.n, 1, 0.012);
      if (this.count) draw(this.bp, this.bc, this.count, 0, (this.baseSize || 0.012) * this.size * (holo ? 1.15 : 1));
    }
    snapshot() { this._frame(); return this.cv.toDataURL('image/png'); }
  }
  root.PCViewer = PCViewer;
})(self);
