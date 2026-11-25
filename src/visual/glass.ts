/* Liquid glass, ported 1:1 from prototype/js/glass.js.
   The backdrop is our own canvas, so we sample the live artwork under the element every frame and
   run it through a WebGL lens: refraction at a squircle bezel, frosted blur, chromatic dispersion,
   rim light. Without WebGL the CSS glass stays as the fallback. */

export type LensOptions = {
  bezel?: number;
  refract?: number;
  mag?: number;
  blur?: number;
  preblur?: number;
  disperse?: number;
  light?: number;
  shade?: number;
  background?: string;
  paintOver?: ((ctx: CanvasRenderingContext2D) => void) | null;
};

const VERT = `
    attribute vec2 a_pos;
    varying vec2 v_uv;
    void main() {
      v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }`;

const FRAG = `
    precision highp float;
    varying vec2 v_uv;
    uniform sampler2D u_tex;
    uniform vec2 u_size;      // lens size, device px
    uniform vec2 u_texSize;   // backdrop region size, device px
    uniform vec2 u_offset;    // lens top-left inside the region
    uniform float u_radius;
    uniform float u_bezel;
    uniform float u_refract;
    uniform float u_mag;
    uniform float u_blur;
    uniform float u_disperse;
    uniform float u_dpr;
    uniform float u_press;
    uniform float u_shade;    // 0 = clear glass, 1 = dark smoked
    uniform float u_light;    // highlight strength

    float sdRoundRect(vec2 p, vec2 b, float r) {
      vec2 q = abs(p) - b + r;
      return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
    }

    // convex squircle surface: flat top, steep rim
    float height(float t) {
      t = clamp(t, 0.0, 1.0);
      return pow(1.0 - pow(1.0 - t, 4.0), 0.25);
    }

    vec3 blurAt(vec2 px) {
      vec3 acc = vec3(0.0);
      for (int i = 0; i < 16; i++) {
        float fi = float(i);
        float r = sqrt((fi + 0.5) / 16.0) * u_blur;
        float a = fi * 2.39996323;
        vec2 o = vec2(cos(a), sin(a)) * r;
        acc += texture2D(u_tex, clamp((px + o) / u_texSize, vec2(0.0), vec2(1.0))).rgb;
      }
      return acc / 16.0;
    }

    void main() {
      vec2 hb = u_size * 0.5;
      vec2 p = v_uv * u_size - hb;
      float sd = sdRoundRect(p, hb, u_radius);
      float cover = clamp(0.5 - sd, 0.0, 1.0);
      if (cover <= 0.0) discard;

      float e = 0.75;
      vec2 n = normalize(vec2(
        sdRoundRect(p + vec2(e, 0.0), hb, u_radius) - sdRoundRect(p - vec2(e, 0.0), hb, u_radius),
        sdRoundRect(p + vec2(0.0, e), hb, u_radius) - sdRoundRect(p - vec2(0.0, e), hb, u_radius)
      ) + 1e-5);

      float depth = -sd;
      float t = depth / u_bezel;
      float slope = clamp((height(t + 0.03) - height(t)) / 0.03, 0.0, 5.0) / 5.0;

      // refraction: sample inward along the rim, magnify the middle
      vec2 bend = -n * slope * u_refract;
      vec2 base = u_offset + hb + p / (u_mag + u_press * 0.04);
      vec3 col;
      col.r = blurAt(base + bend * (1.0 + u_disperse)).r;
      col.g = blurAt(base + bend).g;
      col.b = blurAt(base + bend * (1.0 - u_disperse)).b;

      // glass body: dark smoked glass — keep the backdrop's darkness, only a whisper of tint
      float luma = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(luma), col, 1.35);
      col = col * 0.9 + vec3(0.012, 0.012, 0.014);
      col = mix(col, vec3(0.028, 0.028, 0.03), u_shade);

      // light
      float bez = 1.0 - clamp(t, 0.0, 1.0);
      vec2 L = normalize(vec2(-0.55, -0.85));
      float key = pow(max(dot(n, L), 0.0), 1.6) * bez * bez;
      float bounce = pow(max(dot(n, -L), 0.0), 2.0) * bez * bez;
      float rim = 1.0 - smoothstep(0.0, 1.25 * u_dpr, depth);
      float sheen = smoothstep(0.0, 1.0, 1.0 - v_uv.y) * 0.015;
      col += vec3(1.0) * (key * 0.26 + bounce * 0.08 + rim * 0.14 + sheen) * u_light;
      col += vec3(1.0, 0.92, 0.82) * key * 0.04 * u_light;

      // soft inner shade toward the bottom edge
      col *= 1.0 - smoothstep(0.35, 1.0, v_uv.y) * 0.12 * (1.0 - bez);

      gl_FragColor = vec4(clamp(col, 0.0, 1.0) * cover, cover);
    }`;

const compile = (gl: WebGLRenderingContext, type: number, src: string) => {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader error');
  return s;
};

const UNIFORMS = ['u_tex', 'u_size', 'u_texSize', 'u_offset', 'u_radius', 'u_bezel', 'u_refract', 'u_mag', 'u_blur', 'u_disperse', 'u_dpr', 'u_press', 'u_shade', 'u_light'] as const;

export class LiquidLens {
  host: HTMLElement;
  source: HTMLCanvasElement;
  opts: Required<LensOptions>;
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  tex: WebGLTexture;
  u = {} as Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
  region: HTMLCanvasElement;
  rctx: CanvasRenderingContext2D;
  pressed = false;
  private radiusCss = NaN;
  private shadeCss = NaN;

  constructor(host: HTMLElement, source: HTMLCanvasElement, opts: LensOptions) {
    this.host = host;
    this.source = source;
    this.opts = { bezel: 15, refract: 16, mag: 1.12, blur: 3.2, preblur: 0, disperse: 0.16, light: 1, shade: 0, background: '#050505', paintOver: null, ...opts };

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'glass__gl';
    this.canvas.setAttribute('aria-hidden', 'true');
    const gl = this.canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error('webgl unavailable');
    this.gl = gl;

    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link error');
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    this.tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    for (const name of UNIFORMS) this.u[name] = gl.getUniformLocation(prog, name);

    this.region = document.createElement('canvas');
    this.rctx = this.region.getContext('2d', { willReadFrequently: false })!;
    host.addEventListener('pointerdown', () => { this.pressed = true; });
    const release = () => { this.pressed = false; };
    host.addEventListener('pointerup', release);
    host.addEventListener('pointerleave', release);
    host.prepend(this.canvas);
    host.classList.add('glass--gl');
  }

  /** Re-read the host's CSS (corner radius, --glass-shade); cached because getComputedStyle is costly per frame. */
  measure() {
    const cs = getComputedStyle(this.host);
    this.radiusCss = parseFloat(cs.borderTopLeftRadius) || 0;
    this.shadeCss = parseFloat(cs.getPropertyValue('--glass-shade'));
  }

  /* Copy the backdrop under the lens (plus a margin for refraction and blur), then shade it. */
  render() {
    const { gl, host, source, opts } = this;
    if (host.hidden) return;
    if (Number.isNaN(this.radiusCss)) this.measure();
    const rect = host.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = source.width / window.innerWidth;
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const m = Math.ceil((opts.refract + opts.blur + opts.preblur * 2 + 6) * dpr);
    const rw = w + m * 2;
    const rh = h + m * 2;
    if (this.region.width !== rw || this.region.height !== rh) {
      this.region.width = rw;
      this.region.height = rh;
    }
    const sx = Math.round(rect.left * dpr) - m;
    const sy = Math.round(rect.top * dpr) - m;
    const r = this.rctx;
    r.setTransform(1, 0, 0, 1, 0, 0);
    r.fillStyle = opts.background;
    r.fillRect(0, 0, rw, rh);
    const cx0 = Math.max(0, sx);
    const cy0 = Math.max(0, sy);
    const cx1 = Math.min(source.width, sx + rw);
    const cy1 = Math.min(source.height, sy + rh);
    if (cx1 > cx0 && cy1 > cy0) {
      // optional frost before the lens: smooths heavy blur without extra shader taps
      if (opts.preblur && 'filter' in r) r.filter = `blur(${opts.preblur * dpr}px)`;
      r.drawImage(source, cx0, cy0, cx1 - cx0, cy1 - cy0, cx0 - sx, cy0 - sy, cx1 - cx0, cy1 - cy0);
      if ('filter' in r) r.filter = 'none';
    }
    // layers that sit between the artwork and the lens (e.g. the cover, the transport shade)
    if (opts.paintOver) {
      r.setTransform(dpr, 0, 0, dpr, -sx, -sy);
      opts.paintOver(r);
      r.setTransform(1, 0, 0, 1, 0, 0);
    }

    gl.viewport(0, 0, w, h);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.region);

    const radius = Math.min(this.radiusCss, rect.width / 2, rect.height / 2) * dpr;
    gl.uniform1i(this.u.u_tex, 0);
    gl.uniform2f(this.u.u_size, w, h);
    gl.uniform2f(this.u.u_texSize, rw, rh);
    gl.uniform2f(this.u.u_offset, m, m);
    gl.uniform1f(this.u.u_radius, radius);
    gl.uniform1f(this.u.u_bezel, Math.min(opts.bezel * dpr, radius || opts.bezel * dpr));
    gl.uniform1f(this.u.u_refract, opts.refract * dpr);
    gl.uniform1f(this.u.u_mag, opts.mag);
    gl.uniform1f(this.u.u_blur, opts.blur * dpr);
    gl.uniform1f(this.u.u_disperse, opts.disperse);
    gl.uniform1f(this.u.u_dpr, dpr);
    gl.uniform1f(this.u.u_press, this.pressed ? 1 : 0);
    gl.uniform1f(this.u.u_shade, Number.isFinite(this.shadeCss) ? this.shadeCss : opts.shade);
    gl.uniform1f(this.u.u_light, opts.light);

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  destroy() {
    this.canvas.remove();
    this.host.classList.remove('glass--gl');
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

export const createLens = (host: HTMLElement, source: HTMLCanvasElement, opts: LensOptions): LiquidLens | null => {
  try {
    return new LiquidLens(host, source, opts);
  } catch (err) {
    console.warn('Liquid glass falls back to CSS:', err);
    return null;
  }
};
