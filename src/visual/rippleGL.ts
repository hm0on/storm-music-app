/* The ripple on the GPU, same look as RippleField (canvas 2D) but no per-cell JavaScript and no
   pixel copies:
   1. cell pass: one fragment per grid cell writes its level (and, in a second draw, its glow
      colour) into tiny cols×rows textures — the rings come in as uniforms (≤ 16 per frame);
   2. composite: any GL program that includes RIPPLE_GLSL can ask for `ripple(p)` at a device
      pixel — crisp squares with hairline gaps over a smoothly upscaled glow.
   The screen canvas and every glass lens own a RippleGPU, so a lens renders its backdrop itself
   instead of reading pixels back from the screen canvas. */
import type { Palette } from './palette';
import { RippleModel, type FrameState, type RippleLayout } from './ripple';
import { MAX_CRESTS, MAX_WAKE, type ShoreFrame } from './sea';

export const MAX_RINGS = 16;
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

export const VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const CELL_FRAG = `
precision highp float;
uniform vec2 u_grid;
uniform vec2 u_center;
uniform vec4 u_ringA[${MAX_RINGS}]; // r, amp, thick, tail
uniform vec4 u_ringB[${MAX_RINGS}]; // reach, lead, round, -
uniform float u_count;
uniform float u_maxR;
uniform float u_coreR;
uniform float u_pulse;
uniform float u_gain;
uniform float u_mode; // 0: level, 1: glow colour
uniform vec4 u_glow3;
uniform vec4 u_glow4;
uniform sampler2D u_mask;
uniform sampler2D u_bayer;

uniform float u_style; // 0: rings, 1: the sea from the side (waves), 2: the beach from above (shore)
uniform vec4 u_sea;    // calm surface row, beach column, time, swell
uniform vec4 u_crestA[${MAX_CRESTS}]; // x, height, half-width, foam
uniform vec4 u_crestB[${MAX_CRESTS}]; // breaking 0..1, -, -, -
uniform float u_crests;
uniform vec4 u_wake[${MAX_WAKE}];     // x, age 0..1, y
uniform float u_wakes;
uniform vec4 u_splash; // x, age (s), strength (0: none), y
uniform vec4 u_diver;  // x, depth (rows), on, y

float sHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

/* The sea seen from the side, as a brightness 0..1 (0.25 a level). The surface is the formula in
   sea.ts: swell + crest bumps. Foam caps the crests, spray flies off their fronts, a broken
   crest washes up the beach; Spiky leaves a wake, a splash, and bubbles when it dives. */
float seaBand(vec2 cell, float dith) {
  float x = cell.x + 0.5;
  float y = cell.y + 0.5;
  float t = u_sea.z;
  float lift = u_sea.w * (0.55 * sin(x * 0.071 + t * 0.9) + 0.35 * sin(x * 0.023 - t * 0.55 + 1.3));
  float foam = 0.0;
  float spray = 0.0;
  float swash = 0.0;
  for (int i = 0; i < ${MAX_CRESTS}; i++) {
    if (float(i) >= u_crests) break;
    vec4 a = u_crestA[i];
    float brk = u_crestB[i].x;
    float u = (x - a.x) / a.z;
    float s = u < 0.0 ? u * 1.7 : u * 0.85;
    float shape = exp(-s * s) * (1.0 - brk);
    lift += a.y * shape;
    foam = max(foam, a.w * shape * (u < 0.35 ? 1.0 : 0.45));
    if (u < 0.0 && u > -1.0) spray = max(spray, a.w * (1.0 - brk) * smoothstep(-1.0, -0.45, u) * (1.0 - smoothstep(-0.25, 0.0, u)));
    if (brk > 0.0) {
      // the wash runs up the sand and slides back
      float reach = (5.0 + 12.0 * a.w) * sin(3.14159 * min(1.0, brk * 1.15));
      float into = u_sea.y - x;
      if (into > -4.0 && into < reach) swash = max(swash, a.w * (1.0 - brk * 0.7) * (1.0 - max(0.0, into) / max(reach, 1.0)));
    }
  }
  float surf = u_sea.x - lift;
  float sand = u_sea.x + 2.0 + (x - u_sea.y) * 0.45;
  float d = y - surf;
  float band = 0.0;

  if (y >= sand) {
    float e = y - sand;
    if (swash > 0.0 && e < 1.6 && dith < swash * 1.3) band = e < 0.8 ? 1.0 : 0.75;
    else if (e < 1.0) band = 0.75;
    else band = dith < 0.3 ? 0.5 : dith < 0.5 ? 0.25 : 0.0;
    if (d > 0.0 && d < 1.0) band = max(band, 0.75); // the waterline over the shallows
    return band;
  }
  if (d >= 0.0) {
    if (d < 1.0) band = 0.75;
    else if (d < 2.2) band = dith < 0.55 ? 0.5 : 0.25;
    else if (y < u_sea.x - 0.5) band = dith < 0.62 ? 0.5 : 0.25; // the body of a raised crest
    else {
      float density = 0.03 + 0.24 * exp(-d / 14.0);
      if (sin(y * 0.85 + x * 0.045 - t * 0.6) > 0.72) density += 0.12; // slow glints under the surface
      band = dith < density ? 0.25 : 0.0;
    }
    if (foam > 0.0 && d < 1.0 + 2.4 * foam && dith < foam * 1.15) band = d < 1.0 ? 1.0 : 0.75;
  } else if (spray > 0.0 && -d < 1.0 + 4.0 * spray) {
    if (sHash(cell + floor(t * 9.0)) < spray * 0.45 * (1.0 + d / (1.0 + 4.0 * spray))) band = 1.0;
  }

  for (int i = 0; i < ${MAX_WAKE}; i++) {
    if (float(i) >= u_wakes) break;
    vec4 w = u_wake[i];
    if (abs(x - w.x) < 1.6 + w.y * 1.5 && d > -1.0 && d < 1.6 && sHash(cell + w.x) < (1.0 - w.y) * 0.85) band = max(band, w.y < 0.35 ? 1.0 : 0.75);
  }
  if (u_splash.z > 0.0) {
    float a = u_splash.y;
    float r = 2.0 + 15.0 * a;
    float up = surf - y;
    float dist = length(vec2(x - u_splash.x, up * 1.7));
    if (up > -0.5 && abs(dist - r) < 1.3 && sHash(cell + floor(a * 10.0)) < (1.0 - a) * u_splash.z) band = 1.0;
    if (a < 0.35 && abs(x - u_splash.x) < 4.0 && d > -0.5 && d < 1.5) band = 1.0;
  }
  if (u_diver.z > 0.5 && d > 1.0 && d < u_diver.y + 3.0 && abs(x - u_diver.x) < 3.0) {
    if (sHash(vec2(cell.x, cell.y + floor(t * 7.0))) < 0.13) band = max(band, 0.75);
  }
  return band;
}

/* "Shore": the beach from above (see sea.ts). The result is a colour index, not a brightness:
   1 deep water, 2 shallow water and the wake of a crest, 3 sand, 4 foam. */
float shoreLine(float y) {
  return u_sea.y + 3.0 * sin(y * 0.045 + 1.3) + 2.0 * sin(y * 0.11 + 0.4) + 1.2 * sin(y * 0.23 + 2.0);
}

float shoreIndex(vec2 cell, float dith) {
  float x = cell.x + 0.5;
  float y = cell.y + 0.5;
  float t = u_sea.z;
  float sl = shoreLine(y);
  float lv = 0.0;
  if (x < sl) {
    // sand: drier and lighter away from the water, a darker wet strip along it
    lv = (sl - x < 2.5 && dith < 0.6) ? 2.0 : 3.0;
  } else {
    float shallow = exp(-(x - sl) / 26.0);
    lv = dith < shallow * 0.9 ? 2.0 : 1.0;
  }
  for (int i = 0; i < ${MAX_CRESTS}; i++) {
    if (float(i) >= u_crests) break;
    vec4 a = u_crestA[i]; // x from the shore, width, foam, progress
    vec4 b = u_crestB[i]; // seed, fade
    float s = b.x * 6.2832;
    float bend = 6.0 * sin(y * 0.05 + s) + 3.5 * sin(y * 0.13 + s * 2.7) + 1.8 * sin(y * 0.27 + s * 4.9);
    float k = smoothstep(0.0, 1.0, clamp((a.w - 0.2) / 0.8, 0.0, 1.0));
    float cx = u_sea.y + a.x + bend * (1.0 - k) + (sl - u_sea.y) * k;
    float d = x - cx;
    float w = a.y;
    float f = a.z * b.y;
    float h = sHash(cell + floor(b.x * 97.0));
    if (abs(d) < w * 0.5) {
      // the crest: a solid line of foam, ragged at its edges
      float e = abs(d) / (w * 0.5);
      if (e < 0.45 ? f > 0.12 : h < f * 1.6 * (1.0 - e)) lv = 4.0;
    } else if (d > 0.0 && d < w * 0.5 + 6.0 * w) {
      // the water it leaves behind is churned lighter for a moment, a few flecks still in it
      float back = (d - w * 0.5) / (6.0 * w);
      if (dith < 0.85 * f * (1.0 - back)) lv = max(lv, 2.0);
      if (back < 0.25 && h < 0.25 * f * (1.0 - back * 4.0)) lv = 4.0;
    } else if (d < 0.0 && d > -w * (1.0 + 4.0 * a.w)) {
      // flecks of foam show ahead of it, more as it nears the beach
      if (sHash(cell + floor(t * 6.0) + b.x) < 0.1 * f * a.w) lv = 4.0;
    }
  }
  for (int i = 0; i < ${MAX_WAKE}; i++) {
    if (float(i) >= u_wakes) break;
    vec4 wk = u_wake[i]; // x, age, y
    // a V behind Spiky: two arms spreading as the foam ages
    float spread = 1.0 + wk.y * 5.0;
    if (abs(x - wk.x) < 1.6 && abs(abs(y - wk.z) - spread * 0.6) < 0.9 && sHash(cell + wk.x) < (1.0 - wk.y) * 0.9) lv = 4.0;
  }
  if (u_splash.z > 0.0) {
    float r = 1.5 + 9.0 * u_splash.y;
    float dist = length(vec2(x - u_splash.x, y - u_splash.w));
    if (abs(dist - r) < 1.0 && sHash(cell + floor(u_splash.y * 10.0)) < (1.0 - u_splash.y) * u_splash.z) lv = 4.0;
  }
  if (u_diver.z > 0.5 && length(vec2(x - u_diver.x, y - u_diver.w)) < 3.5 && sHash(vec2(cell.x, cell.y + floor(t * 7.0))) < 0.18) lv = 4.0;
  return lv;
}

void main() {
  vec2 cell = floor(gl_FragCoord.xy);
  float dith = texture2D(u_bayer, (mod(cell, 4.0) + 0.5) / 4.0).r;
  if (u_style > 1.5) {
    // colour indices: the mask and the gain dim it later, as alpha (see ripple())
    float lv = shoreIndex(cell, dith);
    if (u_mode < 0.5) gl_FragColor = vec4(lv / 4.0, 0.0, 0.0, 1.0);
    else gl_FragColor = lv > 3.5 ? vec4(u_glow4.rgb * u_glow4.a, u_glow4.a) * 0.6 : vec4(0.0);
    return;
  }
  if (u_style > 0.5) {
    float lv = 0.0;
    // the sea only dims behind the title, it does not open a hole in the water
    float bv = seaBand(cell, dith) * (0.4 + 0.6 * texture2D(u_mask, (cell + 0.5) / u_grid).r) * u_gain;
    if (bv >= 0.1) lv = clamp(floor(bv * 4.0 + 0.5), 1.0, 4.0);
    if (u_mode < 0.5) {
      gl_FragColor = vec4(lv / 4.0, 0.0, 0.0, 1.0);
    } else {
      vec4 g = lv > 3.5 ? u_glow4 : lv > 2.5 ? u_glow3 : vec4(0.0);
      gl_FragColor = vec4(g.rgb * g.a, g.a);
    }
    return;
  }
  vec2 dv = cell - u_center;
  float d = length(dv);
  float dq = max(abs(dv.x), abs(dv.y));
  float band = 0.0;
  float glow = 0.0;
  if (dq < u_maxR) {
    for (int i = 0; i < ${MAX_RINGS}; i++) {
      if (float(i) >= u_count) break;
      vec4 a = u_ringA[i];
      vec4 b = u_ringB[i];
      float e = a.x - (dq + (d - dq) * b.z);
      if (e < -0.6 || e > b.x) continue;
      if (e <= a.z) band = max(band, a.y * (e < b.y ? 1.0 : 0.64));
      else glow = max(glow, a.y * 0.32 * exp(-(e - a.z) / a.w));
    }
  }
  if (d <= u_coreR) {
    float cv = d < 1.05 ? 0.5 + 0.5 * u_pulse : 0.25 + 0.75 * u_pulse * (d < 2.5 ? 1.0 : 0.5);
    band = max(band, cv);
  }
  float m = texture2D(u_mask, (cell + 0.5) / u_grid).r * u_gain;
  float lv = 0.0;
  float bv = band * m;
  if (bv >= 0.1) lv = clamp(floor(bv * 4.0 + 0.5), 1.0, 4.0);
  if (lv == 0.0 && glow > 0.0) {
    lv = min(floor(glow * m * 4.0 + dith), 1.0);
  }
  if (u_mode < 0.5) {
    gl_FragColor = vec4(lv / 4.0, 0.0, 0.0, 1.0);
  } else {
    vec4 g = lv > 3.5 ? u_glow4 : lv > 2.5 ? u_glow3 : vec4(0.0);
    gl_FragColor = vec4(g.rgb * g.a, g.a);
  }
}`;

/** Include in a fragment shader to get `vec4 ripple(vec2 p)` (premultiplied) at device pixel p. */
export const RIPPLE_GLSL = `
uniform vec2 u_rOff;
uniform float u_rCsd;
uniform float u_rGap;
uniform vec2 u_rGrid;
uniform vec3 u_rL1;
uniform vec3 u_rL2;
uniform vec3 u_rL3;
uniform vec3 u_rL4;
uniform sampler2D u_rCells;
uniform sampler2D u_rGlow;
uniform sampler2D u_rMask;
uniform float u_rStyle;   // 0: pixel cells (rings or sea), 1: gradient blob, 2: liquid, 3: cover echo, 4: shore
uniform vec2 u_rCenter;   // device px
uniform float u_rBlobR;   // device px
uniform float u_rTime;
uniform float u_rPulse;
uniform float u_rEnergy;
uniform float u_rGain;

uniform sampler2D u_rCover;
uniform float u_rHasCover;
uniform float u_rCoverHalf;          // device px
uniform vec4 u_rEcho[4];             // per echo: age 0..1, amp, -, -

float rHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

float rNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = rHash(i), b = rHash(i + vec2(1.0, 0.0)), c = rHash(i + vec2(0.0, 1.0)), d = rHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float rFbm(vec2 p) {
  return rNoise(p) * 0.55 + rNoise(p * 2.03 + 7.1) * 0.3 + rNoise(p * 4.01 + 3.7) * 0.15;
}

float rMaskAt(vec2 p) {
  vec2 q = (p - u_rOff) / u_rCsd;
  return texture2D(u_rMask, q / u_rGrid).r;
}

vec4 rFinish(vec3 col, float alpha, vec2 p) {
  alpha *= u_rGain * rMaskAt(p);
  alpha = clamp(alpha + (rHash(p) - 0.5) * (2.0 / 255.0), 0.0, 1.0); // dither: no banding
  return vec4(col * alpha, alpha);
}

/* A soft light behind the cover whose outline breathes: a few slow waves around the circle,
   a swell on every beat, more wobble when the music hits harder. Colour fades to nothing. */
vec4 blob(vec2 p) {
  vec2 d = p - u_rCenter;
  float dist = length(d);
  float ang = atan(d.y, d.x + 1e-4);
  float t = u_rTime;
  float e = 0.55 + 0.9 * u_rEnergy;
  float wob = 0.10 * sin(3.0 * ang + t * 0.7) + 0.07 * sin(5.0 * ang - t * 1.1 + 1.7)
            + 0.06 * sin(2.0 * ang + t * 0.45 + 0.4) + 0.035 * sin(7.0 * ang + t * 1.6 + 2.2);
  float k = dist / (u_rBlobR * (1.0 + wob * e + 0.16 * u_rPulse));
  float a = pow(1.0 - smoothstep(0.0, 1.0, k), 1.6);
  // a smaller, hotter shape turning the other way gives it depth
  float wob2 = 0.09 * sin(4.0 * ang - t * 0.9 + 0.8) + 0.05 * sin(6.0 * ang + t * 1.3);
  float k2 = dist / (u_rBlobR * 0.62 * (1.0 + wob2 * e + 0.22 * u_rPulse));
  float a2 = 1.0 - smoothstep(0.0, 1.2, k2);
  a2 *= a2;
  vec3 col = mix(mix(u_rL2, u_rL3, a), u_rL4, a2 * 0.8);
  float alpha = clamp(a * 0.95 + a2 * 0.45, 0.0, 1.0);
  vec2 q = (p - u_rOff) / u_rCsd;
  alpha *= u_rGain * texture2D(u_rMask, q / u_rGrid).r; // dimmed under the title
  alpha = clamp(alpha + (rHash(p) - 0.5) * (2.0 / 255.0), 0.0, 1.0); // dither: no banding
  return vec4(col * alpha, alpha);
}

/* Liquid: the cover's colours flowing slowly over the whole window (domain-warped noise),
   like Apple Music's background — steady motion only, no jolts on beats. */
vec4 liquid(vec2 p) {
  float scale = 1.0 / max(u_rGrid.x * u_rCsd, u_rGrid.y * u_rCsd);
  vec2 uv = (p - u_rCenter) * scale * 2.6;
  float t = u_rTime * 0.06;
  vec2 warp = vec2(rFbm(uv + vec2(t, -t * 0.7)), rFbm(uv + vec2(-t * 0.8, t) + 5.2));
  float n = rFbm(uv + warp * 1.8 + vec2(t * 0.5, t * 0.3));
  vec3 col = mix(u_rL1, u_rL2, smoothstep(0.25, 0.55, n));
  col = mix(col, u_rL3, smoothstep(0.5, 0.75, n));
  col = mix(col, u_rL4, smoothstep(0.72, 0.95, n) * 0.6);
  float vignette = 1.0 - smoothstep(0.35, 1.15, length((p - u_rCenter) * scale * 1.6));
  float alpha = (0.44 + 0.25 * smoothstep(0.3, 0.9, n)) * vignette;
  return rFinish(col, alpha, p);
}

/* One blurred copy of the cover, scale times its size, centred on it. */
vec4 coverCopy(vec2 p, float scale, float blur, float round, float feather) {
  vec2 local = (p - u_rCenter) / (u_rCoverHalf * scale); // -1..1 inside the copy
  vec2 a = abs(local);
  float edge = mix(max(a.x, a.y), length(local), round); // square → round
  if (edge > 1.0 + feather) return vec4(0.0);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float ang = float(i) * 0.785398;
    vec2 o = vec2(cos(ang), sin(ang)) * blur;
    sum += texture2D(u_rCover, clamp(local * 0.5 + 0.5 + o, 0.0, 1.0)).rgb;
  }
  float soft = 1.0 - smoothstep(1.0 - feather, 1.0 + feather, edge);
  return vec4(sum / 8.0, soft);
}

/* Echo: on every beat a bigger, blurrier copy of the cover leaves it and fades out; a large,
   very soft copy glows behind everything. */
vec4 echo(vec2 p) {
  vec4 base = blob(p) * 0.65; // the soft gradient glows underneath (premultiplied, masked)
  if (u_rHasCover < 0.5) return base;
  float m = u_rGain * rMaskAt(p);
  vec3 col = base.rgb;
  float alpha = base.a;
  for (int i = 0; i < 4; i++) {
    vec4 e = u_rEcho[i];
    if (e.y <= 0.0) continue;
    float age = e.x;
    vec4 c = coverCopy(p, 1.0 + age * 1.5, 0.01 + age * 0.05, 0.35, 0.12 + age * 0.25);
    float a = c.a * e.y * pow(1.0 - age, 1.6) * 0.5 * m;
    col = c.rgb * a + col * (1.0 - a);
    alpha = a + alpha * (1.0 - a);
  }
  return vec4(col, alpha);
}

/* The beach from above: the cells carry colour indices; water and sand let your wallpaper show
   through, foam stays nearly opaque; dimmed (not cut) under the title. */
vec4 shore(vec2 p) {
  vec2 q = (p - u_rOff) / u_rCsd;
  if (q.x < 0.0 || q.y < 0.0 || q.x >= u_rGrid.x || q.y >= u_rGrid.y) return vec4(0.0);
  float dim = u_rGain * (0.45 + 0.55 * texture2D(u_rMask, q / u_rGrid).r);
  vec4 col = texture2D(u_rGlow, q / u_rGrid) * dim;
  vec2 cell = floor(q);
  vec2 within = (p - u_rOff) - cell * u_rCsd;
  if (within.x < u_rCsd - u_rGap && within.y < u_rCsd - u_rGap) {
    float lv = floor(texture2D(u_rCells, (cell + 0.5) / u_rGrid).r * 4.0 + 0.5);
    vec3 c = lv > 3.5 ? u_rL4 : lv > 2.5 ? u_rL3 : lv > 1.5 ? u_rL2 : u_rL1;
    float a = (lv > 3.5 ? 0.95 : lv > 2.5 ? 0.62 : 0.7) * dim;
    col = vec4(c * a, a) + col * (1.0 - a);
  }
  return col;
}

vec4 ripple(vec2 p) {
  if (u_rStyle > 3.5) return shore(p);
  if (u_rStyle > 2.5) return echo(p);
  if (u_rStyle > 1.5) return liquid(p);
  if (u_rStyle > 0.5) return blob(p);
  vec2 q = (p - u_rOff) / u_rCsd;
  if (q.x < 0.0 || q.y < 0.0 || q.x >= u_rGrid.x || q.y >= u_rGrid.y) return vec4(0.0);
  vec4 col = texture2D(u_rGlow, q / u_rGrid);
  vec2 cell = floor(q);
  vec2 within = (p - u_rOff) - cell * u_rCsd;
  if (within.x < u_rCsd - u_rGap && within.y < u_rCsd - u_rGap) {
    float lv = floor(texture2D(u_rCells, (cell + 0.5) / u_rGrid).r * 4.0 + 0.5);
    if (lv > 3.5) col = vec4(u_rL4, 1.0);
    else if (lv > 2.5) col = vec4(u_rL3, 1.0);
    else if (lv > 1.5) col = vec4(u_rL2, 1.0);
    else if (lv > 0.5) col = vec4(u_rL1, 1.0);
  }
  return col;
}`;

const SCREEN_FRAG = `
precision highp float;
uniform vec2 u_canvas;
${RIPPLE_GLSL}
void main() {
  gl_FragColor = ripple(vec2(gl_FragCoord.x, u_canvas.y - gl_FragCoord.y));
}`;

export const compileProgram = (gl: WebGLRenderingContext, vert: string, frag: string) => {
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader error');
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, vert));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, frag));
  gl.bindAttribLocation(prog, 0, 'a_pos');
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link error');
  return prog;
};

/** A full-screen quad on attribute 0, shared by every program in a context. */
export const quad = (gl: WebGLRenderingContext) => {
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
};

export const makeTexture = (gl: WebGLRenderingContext, filter: number) => {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
};

const unit = (c: number[] | null | undefined) => (c ? [c[0] / 255, c[1] / 255, c[2] / 255] : [0, 0, 0]);

type Target = { tex: WebGLTexture; fbo: WebGLFramebuffer };

/** The ripple's GPU resources in one GL context. */
export class RippleGPU {
  private gl: WebGLRenderingContext;
  private cellProg: WebGLProgram;
  private cu: Record<string, WebGLUniformLocation | null> = {};
  private level: Target;
  private glow: Target;
  private mask: WebGLTexture;
  private bayer: WebGLTexture;
  private cover: WebGLTexture;
  private coverSrc = '';
  private version = -1;
  private frame: FrameState | null = null;
  private cols = 0;
  private rows = 0;

  constructor(gl: WebGLRenderingContext) {
    this.gl = gl;
    this.cellProg = compileProgram(gl, VERT, CELL_FRAG);
    for (const n of ['u_grid', 'u_center', 'u_ringA', 'u_ringB', 'u_count', 'u_maxR', 'u_coreR', 'u_pulse', 'u_gain', 'u_mode', 'u_glow3', 'u_glow4', 'u_mask', 'u_bayer',
      'u_style', 'u_sea', 'u_crestA', 'u_crestB', 'u_crests', 'u_wake', 'u_wakes', 'u_splash', 'u_diver']) {
      this.cu[n] = gl.getUniformLocation(this.cellProg, n);
    }
    const target = (filter: number): Target => {
      const tex = makeTexture(gl, filter);
      const fbo = gl.createFramebuffer()!;
      return { tex, fbo };
    };
    this.level = target(gl.NEAREST);
    this.glow = target(gl.LINEAR);
    this.mask = makeTexture(gl, gl.LINEAR); // exact at cell centres, smooth for the gradient
    this.cover = makeTexture(gl, gl.LINEAR);
    this.bayer = makeTexture(gl, gl.NEAREST);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 4, 4, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE,
      Uint8Array.from(BAYER.map((v) => Math.round(((v + 0.5) / 16) * 255))));
  }

  /* Grid size or text mask changed: resize the cell targets, upload the mask. */
  private sync(model: RippleModel) {
    const { gl } = this;
    if (model.version === this.version) return;
    this.version = model.version;
    const { cols, rows } = model;
    if (cols !== this.cols || rows !== this.rows) {
      this.cols = cols;
      this.rows = rows;
      for (const t of [this.level, this.glow]) {
        gl.bindTexture(gl.TEXTURE_2D, t.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    const bytes = new Uint8Array(cols * rows);
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.round(model.mask[i] * 255);
    gl.bindTexture(gl.TEXTURE_2D, this.mask);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, cols, rows, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, bytes);
  }

  /** Run the cell pass for this frame. */
  update(model: RippleModel, frame: FrameState) {
    const { gl, cu } = this;
    this.sync(model);
    this.frame = frame;
    const img = model.cover;
    if (model.style === 'echo' && img?.complete && img.naturalWidth && img.currentSrc !== this.coverSrc) {
      this.coverSrc = img.currentSrc;
      gl.bindTexture(gl.TEXTURE_2D, this.cover);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      } catch {
        this.coverSrc = ''; // not CORS-clean (yet): try again next frame
      }
    }
    const side = model.style === 'waves' && model.sea && 'surface' in model.sea ? model.sea : null;
    const top = model.style === 'shore' && model.sea && !('surface' in model.sea) ? (model.sea as ShoreFrame) : null;
    const sea = side ?? top;
    if (!this.cols || (model.style !== 'pixels' && !sea)) return; // only the pixel styles need the cell pass
    gl.useProgram(this.cellProg);
    gl.uniform1f(cu.u_style, side ? 1 : top ? 2 : 0);
    if (sea) {
      const ca = new Float32Array(MAX_CRESTS * 4);
      const cb = new Float32Array(MAX_CRESTS * 4);
      if (side) {
        side.crests.slice(-MAX_CRESTS).forEach((c, i) => {
          ca.set([c.x, c.height, c.half, c.foam], i * 4);
          cb.set([c.brk, 0, 0, 0], i * 4);
        });
      } else {
        top!.crests.slice(-MAX_CRESTS).forEach((c, i) => {
          ca.set([c.x, c.width, c.foam, c.p], i * 4);
          cb.set([c.seed, c.fade, 0, 0], i * 4);
        });
      }
      const crests = sea.crests.slice(-MAX_CRESTS);
      const wk = new Float32Array(MAX_WAKE * 4);
      const wake = sea.wake.slice(-MAX_WAKE);
      wake.forEach((w, i) => wk.set([w.x, w.age, w.y, 0], i * 4));
      gl.uniform4f(cu.u_sea, side?.surface ?? 0, sea.shore, sea.time, side?.swell ?? 0);
      gl.uniform4fv(cu.u_crestA, ca);
      gl.uniform4fv(cu.u_crestB, cb);
      gl.uniform1f(cu.u_crests, crests.length);
      gl.uniform4fv(cu.u_wake, wk);
      gl.uniform1f(cu.u_wakes, wake.length);
      gl.uniform4f(cu.u_splash, sea.splash?.x ?? 0, sea.splash?.age ?? 0, sea.splash?.strength ?? 0, sea.splash?.y ?? 0);
      gl.uniform4f(cu.u_diver, sea.diver?.x ?? 0, sea.diver?.depth ?? 0, sea.diver ? 1 : 0, sea.diver?.y ?? 0);
    }
    const a = new Float32Array(MAX_RINGS * 4);
    const b = new Float32Array(MAX_RINGS * 4);
    const rings = frame.rings.slice(0, MAX_RINGS);
    rings.forEach((r, i) => {
      a.set([r.r, r.amp, r.thick, r.tail], i * 4);
      b.set([r.reach, r.lead, r.round, 0], i * 4);
    });
    gl.uniform2f(cu.u_grid, model.cols, model.rows);
    gl.uniform2f(cu.u_center, model.ccx, model.ccy);
    gl.uniform4fv(cu.u_ringA, a);
    gl.uniform4fv(cu.u_ringB, b);
    gl.uniform1f(cu.u_count, rings.length);
    gl.uniform1f(cu.u_maxR, frame.maxR);
    gl.uniform1f(cu.u_coreR, frame.coreR);
    gl.uniform1f(cu.u_pulse, frame.pulse);
    gl.uniform1f(cu.u_gain, frame.gain);
    const g3 = model.palette.glow[3] ?? [0, 0, 0, 0];
    const g4 = model.palette.glow[4] ?? [0, 0, 0, 0];
    gl.uniform4f(cu.u_glow3, g3[0] / 255, g3[1] / 255, g3[2] / 255, g3[3] / 255);
    gl.uniform4f(cu.u_glow4, g4[0] / 255, g4[1] / 255, g4[2] / 255, g4[3] / 255);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.mask);
    gl.uniform1i(cu.u_mask, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.bayer);
    gl.uniform1i(cu.u_bayer, 1);
    gl.viewport(0, 0, model.cols, model.rows);
    gl.disable(gl.BLEND);
    for (const [mode, t] of [[0, this.level], [1, this.glow]] as const) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
      gl.uniform1f(cu.u_mode, mode);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Point a program that includes RIPPLE_GLSL at this frame (uses texture units 0 and 1). */
  bind(prog: WebGLProgram, model: RippleModel) {
    const { gl } = this;
    const u = (n: string) => gl.getUniformLocation(prog, n);
    gl.uniform2f(u('u_rOff'), model.oxd, model.oyd);
    gl.uniform1f(u('u_rCsd'), model.csd);
    gl.uniform1f(u('u_rGap'), model.gapd);
    gl.uniform2f(u('u_rGrid'), model.cols, model.rows);
    // the beach has its own colours (from your wallpaper, or sand and sea)
    const pal = (model.style === 'shore' && model.shoreColors ? model.shoreColors : (model.palette as Palette)).rgb;
    gl.uniform3fv(u('u_rL1'), unit(pal[1]));
    gl.uniform3fv(u('u_rL2'), unit(pal[2]));
    gl.uniform3fv(u('u_rL3'), unit(pal[3]));
    gl.uniform3fv(u('u_rL4'), unit(pal[4]));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.level.tex);
    gl.uniform1i(u('u_rCells'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.glow.tex);
    gl.uniform1i(u('u_rGlow'), 1);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.mask);
    gl.uniform1i(u('u_rMask'), 4);
    const f = this.frame;
    gl.uniform1f(u('u_rStyle'), { pixels: 0, blob: 1, liquid: 2, echo: 3, waves: 0, shore: 4 }[model.style]);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, this.cover);
    gl.uniform1i(u('u_rCover'), 5);
    gl.uniform1f(u('u_rHasCover'), this.coverSrc ? 1 : 0);
    gl.uniform1f(u('u_rCoverHalf'), Math.max(1, model.r0 * model.csd));
    const echoes = new Float32Array(16);
    (f?.rings ?? []).slice().sort((x, y) => x.age - y.age).slice(0, 4).forEach((r, i) => echoes.set([r.age, r.amp > 0 ? 1 : 0, 0, 0], i * 4));
    gl.uniform4fv(u('u_rEcho'), echoes);
    gl.uniform2f(u('u_rCenter'), model.oxd + (model.ccx + 0.5) * model.csd, model.oyd + (model.ccy + 0.5) * model.csd);
    // a little wider than the cover; a fixed share of the window without one
    gl.uniform1f(u('u_rBlobR'), Math.max(model.r0 * model.csd * 3.6, Math.min(model.cw, model.ch) * 0.3));
    gl.uniform1f(u('u_rTime'), model.wall);
    gl.uniform1f(u('u_rPulse'), f?.pulse ?? 0);
    gl.uniform1f(u('u_rEnergy'), f?.energy ?? 0);
    gl.uniform1f(u('u_rGain'), f?.gain ?? 1);
  }
}

/** The screen ripple: same API as RippleField, drawn by the GPU. */
export class RippleGLField extends RippleModel {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  gpu: RippleGPU;
  private prog: WebGLProgram;
  /** The last rendered frame, for the glass lenses to draw the same rings. */
  lastFrame: FrameState | null = null;

  constructor(canvas: HTMLCanvasElement) {
    super();
    const gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error('webgl unavailable');
    this.canvas = canvas;
    this.gl = gl;
    quad(gl);
    this.gpu = new RippleGPU(gl);
    this.prog = compileProgram(gl, VERT, SCREEN_FRAG);
  }

  configure(layout: RippleLayout) {
    super.configure(layout);
    if (this.canvas.width !== this.cw) this.canvas.width = this.cw;
    if (this.canvas.height !== this.ch) this.canvas.height = this.ch;
  }

  render(t: number, sway = 0) {
    if (!this.preset || !this.cols) return;
    const { gl } = this;
    const frame = this.frame(t, sway);
    this.lastFrame = frame;
    this.gpu.update(this, frame);
    gl.useProgram(this.prog);
    this.gpu.bind(this.prog, this);
    gl.uniform2f(gl.getUniformLocation(this.prog, 'u_canvas'), this.cw, this.ch);
    gl.viewport(0, 0, this.cw, this.ch);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}
