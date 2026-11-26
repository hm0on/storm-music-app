/* Liquid glass, ported from prototype/js/glass.js, now fed entirely on the GPU.
   Each lens owns a GL context: it renders its own backdrop (the ripple via RippleGPU, the cover,
   the title text, the transport shade) into a framebuffer, then runs the lens shader over it:
   refraction at a squircle bezel, frosted blur, chromatic dispersion, rim light.
   No pixels are read back from the screen canvas. Without WebGL the CSS glass stays. */
import type { FrameState, RippleModel } from './ripple';
import { compileProgram, makeTexture, quad, RIPPLE_GLSL, RippleGPU, VERT } from './rippleGL';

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
  /** What the shaded glass tints towards: near-black smoke, or pale pink in Dora's light theme. */
  smoke?: string;
  /** Draw the dark gradient that sits under the transport controls. */
  transportShade?: boolean;
};

/** What is behind the glass this frame, in CSS px of the window. */
export type LensScene = {
  model: RippleModel;
  frame: FrameState;
  dpr: number;
  cover: { img: HTMLImageElement; rect: DOMRect; alpha: number; radius: number } | null;
  text: { canvas: HTMLCanvasElement; version: number; x: number; y: number; w: number; h: number; alpha: number } | null;
  shade: { top: number; bottom: number; opacity: number } | null;
  /** Your wallpaper under everything: the picture, where it lands (CSS px), and its veil 0…1. */
  wall?: { image: TexImageSource; version: number; rect: { x: number; y: number; w: number; h: number }; dim: number } | null;
};

const SCENE_FRAG = `
precision highp float;
uniform vec2 u_origin;      // region top-left, device px of the window
uniform vec3 u_bg;
uniform sampler2D u_wall;
uniform vec4 u_wallRect;    // device px
uniform float u_wallOn;
uniform float u_wallDim;
uniform sampler2D u_cover;
uniform vec4 u_coverRect;   // device px
uniform float u_coverAlpha;
uniform float u_coverRadius;
uniform sampler2D u_text;
uniform vec4 u_textRect;
uniform float u_textAlpha;
uniform vec2 u_shade;       // top, bottom (device px)
uniform float u_shadeAlpha;
${RIPPLE_GLSL}

float roundRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

void main() {
  vec2 p = u_origin + gl_FragCoord.xy; // framebuffer row 0 is the top of the region
  vec3 col = u_bg;
  if (u_wallOn > 0.0) {
    // the same picture and veil as the page behind the glass
    vec2 uv = clamp((p - u_wallRect.xy) / u_wallRect.zw, 0.0, 1.0);
    col = mix(texture2D(u_wall, uv).rgb, u_bg, u_wallDim);
  }
  vec4 r = ripple(p);
  if (u_wallOn > 0.0) {
    // as on the page: the waves, lifted, screened over the wallpaper
    vec3 lifted = min(r.rgb * 1.45, vec3(1.0));
    col = 1.0 - (1.0 - col) * (1.0 - lifted);
  } else {
    col = r.rgb + col * (1.0 - r.a);
  }
  if (u_coverAlpha > 0.0) {
    vec2 local = p - u_coverRect.xy;
    vec2 hb = u_coverRect.zw * 0.5;
    float inside = clamp(0.5 - roundRect(local - hb, hb, u_coverRadius), 0.0, 1.0);
    if (inside > 0.0) {
      vec3 c = texture2D(u_cover, local / u_coverRect.zw).rgb;
      col = mix(col, c, inside * u_coverAlpha);
    }
  }
  if (u_textAlpha > 0.0) {
    vec2 local = (p - u_textRect.xy) / u_textRect.zw;
    if (local.x >= 0.0 && local.y >= 0.0 && local.x <= 1.0 && local.y <= 1.0) {
      vec4 t = texture2D(u_text, local) * u_textAlpha;
      col = t.rgb + col * (1.0 - t.a);
    }
  }
  if (u_shadeAlpha > 0.0 && p.y >= u_shade.x) {
    float k = clamp((p.y - u_shade.x) / (u_shade.y - u_shade.x), 0.0, 1.0);
    float a = k < 0.7 ? 0.55 * k / 0.7 : 0.55 + 0.15 * (k - 0.7) / 0.3;
    col = mix(col, u_bg, a * u_shadeAlpha);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const GLASS_FRAG = `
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
uniform float u_shade;    // 0 = clear glass, 1 = fully smoked
uniform vec3 u_smoke;     // the smoke's colour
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
  col = mix(col * 0.9 + vec3(0.012, 0.012, 0.014), col, step(0.5, dot(u_smoke, vec3(0.333))));
  col = mix(col, u_smoke, u_shade);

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

const GLASS_UNIFORMS = ['u_tex', 'u_size', 'u_texSize', 'u_offset', 'u_radius', 'u_bezel', 'u_refract', 'u_mag', 'u_blur', 'u_disperse', 'u_dpr', 'u_press', 'u_shade', 'u_light', 'u_smoke'] as const;
const SCENE_UNIFORMS = ['u_origin', 'u_bg', 'u_wall', 'u_wallRect', 'u_wallOn', 'u_wallDim', 'u_cover', 'u_coverRect', 'u_coverAlpha', 'u_coverRadius', 'u_text', 'u_textRect', 'u_textAlpha', 'u_shade', 'u_shadeAlpha'] as const;

const hexRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

export class LiquidLens {
  host: HTMLElement;
  opts: Required<LensOptions>;
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  gpu: RippleGPU;
  pressed = false;
  private glassProg: WebGLProgram;
  private sceneProg: WebGLProgram;
  private gu = {} as Record<(typeof GLASS_UNIFORMS)[number], WebGLUniformLocation | null>;
  private su = {} as Record<(typeof SCENE_UNIFORMS)[number], WebGLUniformLocation | null>;
  private regionTex: WebGLTexture;
  private regionFbo: WebGLFramebuffer;
  private regionSize = [0, 0];
  private coverTex: WebGLTexture;
  private coverSrc = '';
  private textTex: WebGLTexture;
  private wallTex: WebGLTexture;
  private wallVersion = -1;
  private textVersion = -1;
  private radiusCss = NaN;
  private shadeCss = NaN;

  constructor(host: HTMLElement, opts: LensOptions) {
    this.host = host;
    this.opts = { bezel: 15, refract: 16, mag: 1.12, blur: 3.2, preblur: 0, disperse: 0.16, light: 1, shade: 0, background: '#050505', smoke: '#070708', transportShade: false, ...opts };
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'glass__gl';
    this.canvas.setAttribute('aria-hidden', 'true');
    const gl = this.canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error('webgl unavailable');
    this.gl = gl;
    try {
      quad(gl);
      this.gpu = new RippleGPU(gl);
      this.glassProg = compileProgram(gl, VERT, GLASS_FRAG);
      this.sceneProg = compileProgram(gl, VERT, SCENE_FRAG);
    } catch (err) {
      // give the context back right away: browsers allow only a handful of them per page
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      throw err;
    }
    for (const n of GLASS_UNIFORMS) this.gu[n] = gl.getUniformLocation(this.glassProg, n);
    for (const n of SCENE_UNIFORMS) this.su[n] = gl.getUniformLocation(this.sceneProg, n);
    this.regionTex = makeTexture(gl, gl.LINEAR);
    this.regionFbo = gl.createFramebuffer()!;
    this.coverTex = makeTexture(gl, gl.LINEAR);
    this.textTex = makeTexture(gl, gl.LINEAR);
    this.wallTex = makeTexture(gl, gl.LINEAR);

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

  private upload(tex: WebGLTexture, source: TexImageSource, premultiply: boolean) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    } finally {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    }
  }

  render(scene: LensScene) {
    const { gl, host, opts } = this;
    if (host.hidden) return;
    if (Number.isNaN(this.radiusCss)) this.measure();
    const rect = host.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const { dpr, model } = scene;
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    const blur = opts.blur + opts.preblur * 1.2;
    const m = Math.ceil((opts.refract + blur + 6) * dpr);
    const rw = w + m * 2;
    const rh = h + m * 2;
    const sx = Math.round(rect.left * dpr) - m;
    const sy = Math.round(rect.top * dpr) - m;

    // backdrop: the ripple, cover, title and shade under this lens
    this.gpu.update(model, scene.frame);
    if (this.regionSize[0] !== rw || this.regionSize[1] !== rh) {
      this.regionSize = [rw, rh];
      gl.bindTexture(gl.TEXTURE_2D, this.regionTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, rw, rh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.regionFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.regionTex, 0);
    }
    const su = this.su;
    gl.useProgram(this.sceneProg);
    this.gpu.bind(this.sceneProg, model);
    gl.uniform2f(su.u_origin, sx, sy);
    gl.uniform3fv(su.u_bg, hexRgb(opts.background));
    const cover = scene.cover;
    if (cover && cover.img.complete && cover.img.naturalWidth) {
      if (cover.img.currentSrc !== this.coverSrc) {
        this.coverSrc = cover.img.currentSrc;
        this.upload(this.coverTex, cover.img, false);
      }
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.coverTex);
      gl.uniform1i(su.u_cover, 2);
      gl.uniform4f(su.u_coverRect, cover.rect.left * dpr, cover.rect.top * dpr, cover.rect.width * dpr, cover.rect.height * dpr);
      gl.uniform1f(su.u_coverAlpha, cover.alpha);
      gl.uniform1f(su.u_coverRadius, cover.radius * dpr);
    } else {
      gl.uniform1f(su.u_coverAlpha, 0);
    }
    const wall = scene.wall;
    if (wall) {
      if (wall.version !== this.wallVersion) {
        this.wallVersion = wall.version;
        this.upload(this.wallTex, wall.image, false);
      }
      gl.activeTexture(gl.TEXTURE6); // 0, 1, 4 and 5 belong to the ripple; WebGL has at least 8
      gl.bindTexture(gl.TEXTURE_2D, this.wallTex);
      gl.uniform1i(su.u_wall, 6);
      gl.uniform4f(su.u_wallRect, wall.rect.x * dpr, wall.rect.y * dpr, wall.rect.w * dpr, wall.rect.h * dpr);
      gl.uniform1f(su.u_wallDim, wall.dim);
      gl.uniform1f(su.u_wallOn, 1);
    } else {
      gl.uniform1f(su.u_wallOn, 0);
    }
    const text = scene.text;
    if (text && text.alpha > 0 && text.canvas.width) {
      if (text.version !== this.textVersion) {
        this.textVersion = text.version;
        this.upload(this.textTex, text.canvas, true);
      }
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.textTex);
      gl.uniform1i(su.u_text, 3);
      gl.uniform4f(su.u_textRect, text.x * dpr, text.y * dpr, text.w * dpr, text.h * dpr);
      gl.uniform1f(su.u_textAlpha, text.alpha);
    } else {
      gl.uniform1f(su.u_textAlpha, 0);
    }
    if (opts.transportShade && scene.shade && scene.shade.opacity > 0) {
      gl.uniform2f(su.u_shade, scene.shade.top * dpr, scene.shade.bottom * dpr);
      gl.uniform1f(su.u_shadeAlpha, scene.shade.opacity);
    } else {
      gl.uniform1f(su.u_shadeAlpha, 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.regionFbo);
    gl.viewport(0, 0, rw, rh);
    gl.disable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // the lens itself
    const gu = this.gu;
    gl.useProgram(this.glassProg);
    gl.viewport(0, 0, w, h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.regionTex);
    const radius = Math.min(this.radiusCss, rect.width / 2, rect.height / 2) * dpr;
    gl.uniform1i(gu.u_tex, 0);
    gl.uniform2f(gu.u_size, w, h);
    gl.uniform2f(gu.u_texSize, rw, rh);
    gl.uniform2f(gu.u_offset, m, m);
    gl.uniform1f(gu.u_radius, radius);
    gl.uniform1f(gu.u_bezel, Math.min(opts.bezel * dpr, radius || opts.bezel * dpr));
    gl.uniform1f(gu.u_refract, opts.refract * dpr);
    gl.uniform1f(gu.u_mag, opts.mag);
    gl.uniform1f(gu.u_blur, blur * dpr);
    gl.uniform1f(gu.u_disperse, opts.disperse);
    gl.uniform1f(gu.u_dpr, dpr);
    gl.uniform1f(gu.u_press, this.pressed ? 1 : 0);
    gl.uniform1f(gu.u_shade, Number.isFinite(this.shadeCss) ? this.shadeCss : opts.shade);
    gl.uniform1f(gu.u_light, opts.light);
    gl.uniform3fv(gu.u_smoke, hexRgb(opts.smoke));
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

export const createLens = (host: HTMLElement, opts: LensOptions): LiquidLens | null => {
  try {
    return new LiquidLens(host, opts);
  } catch (err) {
    console.warn('Liquid glass falls back to CSS:', err);
    return null;
  }
};
