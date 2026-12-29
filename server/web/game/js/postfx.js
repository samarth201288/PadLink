// =====================================================================
// Shadow Clash — cinematic post-processing passes
//   SSR (wet-stone screen-space reflections), Atmosphere (volumetric height
//   fog + crepuscular god rays), Vapor (ray-marched arena steam), Anamorphic
//   lens streaks, and color grading through a 3D LUT (16^3 stored 256x16).
// =====================================================================
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const QUAD_VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const DEPTH_COMMON = `
  uniform sampler2D tDepth; uniform float uNear; uniform float uFar;
  uniform mat4 uInvViewProj; uniform vec3 uCamPos; uniform vec2 uResolution;
  #include <packing>
  float linearViewDepth(vec2 uv) {
    float d = texture2D(tDepth, uv).x;
    return -perspectiveDepthToViewZ(d, uNear, uFar);
  }
  vec3 worldFromDepth(vec2 uv, float d) {
    vec4 ndc = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    vec4 w = uInvViewProj * ndc;
    return w.xyz / w.w;
  }
`;

class PostPass extends Pass {
  constructor(fragmentShader, uniforms) {
    super();
    this.uniforms = uniforms;
    this.material = new THREE.ShaderMaterial({
      uniforms, vertexShader: QUAD_VERT, fragmentShader, depthTest: false, depthWrite: false,
    });
    this.fsQuad = new FullScreenQuad(this.material);
    this._w = 1; this._h = 1;
  }
  setSize(w, h) {
    this._w = w; this._h = h;
    if (this.uniforms.uResolution) this.uniforms.uResolution.value.set(w, h);
  }
  render(renderer, writeBuffer, readBuffer) {
    this.uniforms.tDiffuse.value = readBuffer.texture;
    // depth always comes from the scene target (fixed texture), never from the
    // buffer we are about to write into
    if (this.uniforms.tDepth) this.uniforms.tDepth.value = this.depthTex || readBuffer.depthTexture;
    this._beforeRender && this._beforeRender();
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (this.clear) renderer.clear();
    this.fsQuad.render(renderer);
  }
  dispose() { this.material.dispose(); this.fsQuad.dispose(); }
}

// ---------------------------------------------------------------------
// 1. Screen-space reflections on wet low-lying stone (HDR, before bloom)
// ---------------------------------------------------------------------
export const SSR_FRAG = `
  uniform sampler2D tDiffuse;
  uniform mat4 uProj; uniform mat4 uView; uniform mat4 uViewProj;
  uniform float uStrength; uniform float uStepSize; uniform float uTime;
  varying vec2 vUv;
  ${DEPTH_COMMON}
  void main() {
    vec3 base = texture2D(tDiffuse, vUv).rgb;
    float d0 = texture2D(tDepth, vUv).x;
    if (d0 >= 0.99995) { gl_FragColor = vec4(base, 1.0); return; }
    vec3 P = worldFromDepth(vUv, d0);
    vec2 px = 1.0 / uResolution;
    vec3 PL = worldFromDepth(vUv - vec2(px.x, 0.0), texture2D(tDepth, vUv - vec2(px.x, 0.0)).x);
    vec3 PR = worldFromDepth(vUv + vec2(px.x, 0.0), texture2D(tDepth, vUv + vec2(px.x, 0.0)).x);
    vec3 PD = worldFromDepth(vUv - vec2(0.0, px.y), texture2D(tDepth, vUv - vec2(0.0, px.y)).x);
    vec3 PU = worldFromDepth(vUv + vec2(0.0, px.y), texture2D(tDepth, vUv + vec2(0.0, px.y)).x);
    vec3 N = normalize(cross(PR - PL, PU - PD));
    if (dot(N, uCamPos - P) < 0.0) N = -N;
    // wet upward-facing stone near floor level only (arena floor, step top, low ground)
    float flatW = smoothstep(0.60, 0.93, N.y);
    float lowW = 1.0 - smoothstep(0.22, 0.62, P.y);
    float nearW = 1.0 - smoothstep(8.5, 13.5, length(P.xz));
    float wet = flatW * lowW * nearW;
    if (wet < 0.015) { gl_FragColor = vec4(base, 1.0); return; }

    vec3 V = normalize(P - uCamPos);
    vec3 R = reflect(V, N);
    float F = 0.04 + 0.68 * pow(1.0 - clamp(dot(-V, N), 0.0, 1.0), 4.0);
    float dither = fract(sin(dot(vUv * uResolution, vec2(12.9898, 78.233))) * 43758.5453);
    float t = 0.16 + 0.38 * dither;
    float hit = 0.0; vec3 hitCol = vec3(0.0); vec2 hitUv = vUv; float hitT = 0.0;
    float thickness = 0.55;
    vec3 ro = P + N * 0.05;
    vec2 lastUv = vUv; float sky = 0.0; vec3 skyCol = vec3(0.0);

    for (int i = 0; i < 32; i++) {
      t += uStepSize * (1.0 + t * 0.085);
      if (t > 40.0) break;
      vec3 pos = ro + R * t;
      if (pos.y > 14.0) break;
      vec4 clip = uViewProj * vec4(pos, 1.0);
      if (clip.w <= 0.001) break;
      vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
      if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
      lastUv = uv;
      float sd = texture2D(tDepth, uv).x;
      float rayZ = -(uView * vec4(pos, 1.0)).z;
      if (sd < 0.99995) {
        float sceneZ = -perspectiveDepthToViewZ(sd, uNear, uFar);
        float diff = rayZ - sceneZ;
        if (diff > 0.0 && diff < thickness + t * 0.065) {
          hitUv = uv; hitT = t;
          // soften the reflection the further the ray has travelled
          vec2 br = px * (1.0 + t * 0.07);
          vec3 c = texture2D(tDiffuse, uv).rgb * 0.4;
          c += 0.15 * (texture2D(tDiffuse, uv + vec2(br.x, 0.0)).rgb + texture2D(tDiffuse, uv - vec2(br.x, 0.0)).rgb
                     + texture2D(tDiffuse, uv + vec2(0.0, br.y)).rgb + texture2D(tDiffuse, uv - vec2(0.0, br.y)).rgb);
          hitCol = c;
          hit = smoothstep(0.0, 0.07, diff) * (1.0 - smoothstep(thickness * 0.55, thickness + t * 0.065, diff));
          break;
        }
      } else if (pos.y > 4.5) {
        skyCol = texture2D(tDiffuse, uv).rgb; sky = 1.0; hitUv = uv; hitT = t;
        break;
      }
    }

    vec3 refl; float fade;
    if (hit > 0.4) {
      refl = min(hitCol, vec3(1.6));
      vec2 ef = smoothstep(vec2(0.0), vec2(0.06), hitUv) * smoothstep(vec2(0.0), vec2(0.06), 1.0 - hitUv);
      fade = ef.x * ef.y * (1.0 - smoothstep(20.0, 36.0, hitT));
    } else if (sky > 0.5) {
      refl = min(skyCol, vec3(1.0)) * 0.34;
      vec2 ef = smoothstep(vec2(0.0), vec2(0.06), hitUv) * smoothstep(vec2(0.0), vec2(0.06), 1.0 - hitUv);
      fade = ef.x * ef.y * 0.65;
    } else {
      vec2 ef = smoothstep(vec2(0.0), vec2(0.14), lastUv) * smoothstep(vec2(0.0), vec2(0.14), 1.0 - lastUv);
      refl = min(texture2D(tDiffuse, clamp(lastUv, 0.003, 0.997)).rgb, vec3(1.0)) * 0.32;
      fade = ef.x * ef.y * 0.45;
    }
    float amount = wet * (0.04 + 0.28 * F) * uStrength * fade;
    vec3 col = base * (1.0 - amount * 0.35) + refl * amount * vec3(0.80, 0.90, 1.06);
    gl_FragColor = vec4(col, 1.0);
  }`;

export function makeSSRPass() {
  return new PostPass(SSR_FRAG, {
    tDiffuse: { value: null }, tDepth: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) }, uNear: { value: 0.1 }, uFar: { value: 240 },
    uInvViewProj: { value: new THREE.Matrix4() }, uProj: { value: new THREE.Matrix4() }, uView: { value: new THREE.Matrix4() }, uViewProj: { value: new THREE.Matrix4() },
    uCamPos: { value: new THREE.Vector3() }, uStrength: { value: 1.0 }, uStepSize: { value: 0.55 }, uTime: { value: 0 },
  });
}

// ---------------------------------------------------------------------
// 2. Atmosphere: analytic exponential height fog (volumetric fog) with
//    drifting density + in-scattering, plus screen-space crepuscular rays.
// ---------------------------------------------------------------------
export const ATMOS_FRAG = `
  uniform sampler2D tDiffuse;
  uniform mat4 uView;
  uniform float uTime; uniform float uFlash; uniform float uFogStrength; uniform float uGodStrength;
  uniform float uFogDensity; uniform float uFogFalloff; uniform float uFogBase;
  uniform vec2 uMoonScreen; uniform vec3 uMoonDir; uniform vec3 uMoonColor; uniform vec3 uFogColor; uniform float uAspect;
  uniform int uGodSteps;
  varying vec2 vUv;
  ${DEPTH_COMMON}
  float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vnoise(vec2 p) {
    vec2 i = floor(p); vec2 f = p - i; f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fbm2(vec2 p) { return 0.62 * vnoise(p) + 0.38 * vnoise(p * 2.13 + vec2(7.1, -3.3)); }

  void main() {
    vec3 base = texture2D(tDiffuse, vUv).rgb;
    float d = texture2D(tDepth, vUv).x;
    bool sky = d >= 0.99995;
    vec3 rd;
    float dist;
    if (sky) {
      rd = normalize(worldFromDepth(vUv, 1.0) - uCamPos);
      dist = 170.0;
    } else {
      vec3 Pw = worldFromDepth(vUv, d);
      vec3 dv = Pw - uCamPos;
      dist = length(dv); rd = dv / max(dist, 0.0001);
    }
    // ---- volumetric height fog: integral of rho0 * exp(-k * (y - base)) along the view ray
    float maxD = min(dist, 170.0);
    float camH = max(0.0, uCamPos.y - uFogBase);
    float dy = rd.y * maxD;
    float kd = uFogFalloff * dy;
    float integ;
    if (abs(kd) < 0.0005) integ = maxD;
    else integ = (1.0 - exp(-kd)) / (uFogFalloff * rd.y);
    float tau = uFogDensity * exp(-uFogFalloff * camH) * integ;
    vec2 mph = uCamPos.xz + rd.xz * (maxD * 0.45);
    float mist = fbm2(mph * 0.065 + vec2(uTime * 0.032, -uTime * 0.018));
    tau *= mix(0.45, 1.55, mist) * uFogStrength;
    tau = clamp(tau, 0.0, 2.6);
    float T = exp(-tau);
    float md = max(dot(rd, uMoonDir), 0.0);
    vec3 fogCol = uFogColor * (0.62 + 0.5 * mist);
    fogCol += uMoonColor * (pow(md, 12.0) * 0.20 + pow(md, 3.0) * 0.035) * (1.0 + uFlash * 2.2);
    // warm scatter low over the brazier-lit arena
    float low = smoothstep(1.9, 0.1, abs(rd.y * maxD + uCamPos.y - 0.8));
    float nearA = exp(-length(mph - vec2(0.0, -1.5)) * 0.075) * low;
    fogCol += vec3(0.40, 0.17, 0.06) * nearA * 0.16;
    vec3 col = base * T + fogCol * (1.0 - T);

    // ---- god rays: radial march toward the moon; distant bright emitters (moon disc, halos,
    // sky, clouds, skyline) scatter into shafts, near scene geometry blocks them
    if (uGodStrength > 0.001 && uGodSteps > 0) {
      int steps = uGodSteps;
      vec2 delta = (vUv - uMoonScreen) / float(steps);
      vec2 suv = vUv;
      float illum = 0.0, wsum = 0.0;
      for (int i = 0; i < 24; i++) {
        if (i >= steps) break;
        suv -= delta;
        if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) break;
        float sd = texture2D(tDepth, suv).x;
        vec3 sc = texture2D(tDiffuse, suv).rgb;
        float lum = dot(sc, vec3(0.2126, 0.7152, 0.0722));
        float bright = clamp(lum - 0.36, 0.0, 1.05);
        float sz = -perspectiveDepthToViewZ(sd, uNear, uFar);
        float emitter = smoothstep(14.0, 30.0, sz);
        float w = 1.0 - float(i) / float(steps);
        illum += bright * emitter * w;
        wsum += w;
      }
      illum /= max(1.0, wsum);
      vec2 dv2 = (vUv - uMoonScreen) * vec2(uAspect, 1.0);
      float r = length(dv2);
      float ang = atan(dv2.y, dv2.x);
      float spokeA = 0.5 + 0.5 * sin(ang * 13.0 + 1.7 + 0.7 * sin(uTime * 0.23 + ang * 3.0));
      float spokeB = 0.5 + 0.5 * sin(ang * 7.0 - 2.1 + uTime * 0.11);
      float spokes = 0.25 + 0.75 * spokeA * (0.55 + 0.45 * spokeB);
      float radial = smoothstep(0.03, 0.12, r) * exp(-r * 2.15);
      vec3 rayCol = vec3(0.56, 0.72, 1.0) * (1.0 + uFlash * 1.6);
      col += rayCol * illum * radial * spokes * uGodStrength * 0.78 * (0.4 + 0.6 * T);
    }
    gl_FragColor = vec4(col, 1.0);
  }`;

export function makeAtmospherePass() {
  return new PostPass(ATMOS_FRAG, {
    tDiffuse: { value: null }, tDepth: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) }, uNear: { value: 0.1 }, uFar: { value: 240 },
    uInvViewProj: { value: new THREE.Matrix4() }, uView: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() },
    uTime: { value: 0 }, uFlash: { value: 0 },
    uFogStrength: { value: 1.0 }, uGodStrength: { value: 1.0 }, uGodSteps: { value: 20 },
    uFogDensity: { value: 0.0045 }, uFogFalloff: { value: 0.22 }, uFogBase: { value: -1.1 },
    uMoonScreen: { value: new THREE.Vector2(0.3, 0.7) }, uMoonDir: { value: new THREE.Vector3(-7.6, 3.85, -56.6).normalize() },
    uMoonColor: { value: new THREE.Color(0.72, 0.82, 1.0) }, uFogColor: { value: new THREE.Color(0.030, 0.050, 0.105) },
    uAspect: { value: 16 / 9 },
  });
}

// ---------------------------------------------------------------------
// 3. Ray-marched vapor: incandescent steam over the arena, fading to blue
//    moonlit haze. Additive-inside-a-volume, depth-occluded, blue-noise dither.
// ---------------------------------------------------------------------
export const VAPOR_FRAG = `
  uniform sampler2D tDiffuse;
  uniform mat4 uView; uniform mat4 uProj;
  uniform float uTime; uniform float uFlash; uniform float uVaporStrength;
  uniform int uSteps;
  varying vec2 vUv;
  ${DEPTH_COMMON}
  float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vnoise(vec2 p) {
    vec2 i = floor(p); vec2 f = p - i; f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fbm2(vec2 p) { return 0.64 * vnoise(p) + 0.36 * vnoise(p * 2.17 + vec2(4.1, -6.3)); }
  float ventD(vec3 p, vec2 c) {
    vec2 q = p.xz - c;
    float up = max(0.0, p.y - 2.25) * 0.62;
    return exp(-dot(q, q) * 0.5 - up * up);
  }
  float vaporDensity(vec3 p) {
    float layer = exp(-max(0.0, p.y) * 1.25) * 0.62;
    vec2 w = p.xz * 0.46 + vec2(uTime * 0.055, -uTime * 0.034);
    vec2 adv = vec2(p.y * 0.55 - uTime * 0.24, p.y * 0.2 + 2.7);
    float n = fbm2(w + adv) * 0.68 + fbm2(w * 2.1 - adv * 0.8 + vec2(11.0, 3.0)) * 0.32;
    float wisps = smoothstep(0.43, 0.8, n);
    float vent = 0.0;
    vent += ventD(p, vec2(-6.15, 2.55)) + ventD(p, vec2(6.15, 2.55));
    vent += ventD(p, vec2(-5.45, -3.35)) + ventD(p, vec2(5.45, -3.35));
    vent += ventD(p, vec2(-4.35, -4.55)) + ventD(p, vec2(4.35, -4.55));
    float rr = length(p.xz);
    float ring = exp(-pow((rr - 7.2) * 0.82, 2.0)) * exp(-max(0.0, p.y) * 1.15) * 0.85;
    float side = smoothstep(0.0, 0.4, abs(p.x) - 2.6) * exp(-max(0.0, p.y) * 0.85) * 0.38;
    float dens = layer * (0.2 + wisps) * 1.05 + vent * (0.42 + 0.58 * wisps) * 1.5 + ring * (0.35 + 0.65 * wisps) + side * (0.3 + 0.7 * wisps);
    return dens * 0.115; // extinction per metre: wispy 20-45% veil across the volume, never opaque
  }
  void main() {
    vec3 base = texture2D(tDiffuse, vUv).rgb;
    vec3 ro = uCamPos;
    vec3 rd = normalize(worldFromDepth(vUv, 1.0) - ro);
    vec3 bmin = vec3(-9.5, 0.02, -6.2), bmax = vec3(9.5, 3.8, 4.6);
    vec3 inv = 1.0 / rd;
    vec3 t0 = (bmin - ro) * inv, t1 = (bmax - ro) * inv;
    vec3 tsm = min(t0, t1), tbg = max(t0, t1);
    float tn = max(max(tsm.x, tsm.y), tsm.z), tf = min(min(tbg.x, tbg.y), tbg.z);
    if (tf <= max(tn, 0.0) || uSteps <= 0) { gl_FragColor = vec4(base, 1.0); return; }
    tn = max(tn, 0.0);
    float sceneZ = linearViewDepth(vUv);
    float steps = float(uSteps);
    float stride = (tf - tn) / steps;
    float dither = hash21(vUv * uResolution + fract(uTime) * 37.0);
    float t = tn + stride * dither;
    vec3 acc = vec3(0.0);
    float trans = 1.0;
    for (int i = 0; i < 16; i++) {
      if (i >= uSteps) break;
      vec3 p = ro + rd * t;
      float rayZ = -(uView * vec4(p, 1.0)).z;
      if (rayZ > sceneZ + 0.06) break;
      float dens = vaporDensity(p) * uVaporStrength;
      if (dens > 0.003) {
        float rr = length(p.xz);
        float warm = exp(-max(0.0, p.y) * 0.85) * (0.32 + 0.68 * exp(-pow((rr - 6.0) * 0.3, 2.0)));
        float flick = 0.86 + 0.14 * sin(uTime * 8.0 + p.x * 1.7 + p.z);
        vec3 light = mix(vec3(0.11, 0.16, 0.30), vec3(0.92, 0.40, 0.14), clamp(warm, 0.0, 1.0) * flick);
        light *= 0.6 + 0.5 * clamp(p.y / 2.4, 0.0, 1.0);
        light += vec3(0.30, 0.40, 0.75) * uFlash * 0.9;
        float a = 1.0 - exp(-dens * stride);
        acc += trans * light * a;
        trans *= 1.0 - a;
        if (trans < 0.06) break;
      }
      t += stride;
    }
    gl_FragColor = vec4(base * trans + acc, 1.0);
  }`;

export function makeVaporPass() {
  return new PostPass(VAPOR_FRAG, {
    tDiffuse: { value: null }, tDepth: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) }, uNear: { value: 0.1 }, uFar: { value: 240 },
    uInvViewProj: { value: new THREE.Matrix4() }, uView: { value: new THREE.Matrix4() }, uProj: { value: new THREE.Matrix4() },
    uCamPos: { value: new THREE.Vector3() }, uTime: { value: 0 }, uFlash: { value: 0 },
    uVaporStrength: { value: 1.0 }, uSteps: { value: 14 },
  });
}

// ---------------------------------------------------------------------
// 4. Anamorphic lens: horizontal blue streak from bright highlights (LDR)
// ---------------------------------------------------------------------
export const ANAMORPHIC_SHADER = {
  uniforms: {
    tDiffuse: { value: null }, uTaps: { value: 16 }, uStep: { value: 0.0085 }, uThreshold: { value: 0.78 },
    uStrength: { value: 0.62 }, uTint: { value: new THREE.Color(0.24, 0.5, 1.0) },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform int uTaps; uniform float uStep; uniform float uThreshold; uniform float uStrength; uniform vec3 uTint;
    varying vec2 vUv;
    vec3 bright(vec2 uv) {
      vec3 c = texture2D(tDiffuse, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
      float l = max(c.r, max(c.g, c.b));
      float k = max(0.0, l - uThreshold);
      return c * (k / (1.0 + k * 2.0));
    }
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      if (uTaps > 0) {
        vec3 acc = bright(vUv); float wsum = 1.0;
        for (int i = 1; i <= 16; i++) {
          if (i > uTaps) break;
          float fi = float(i);
          float w = exp(-fi * 0.19);
          acc += (bright(vUv + vec2(fi * uStep, 0.0)) + bright(vUv - vec2(fi * uStep, 0.0))) * w;
          wsum += 2.0 * w;
        }
        acc /= wsum;
        // slight vertical smear gives the classic anamorphic "blade" instead of a hairline
        vec3 v2 = (bright(vUv + vec2(0.0, 0.004)) + bright(vUv - vec2(0.0, 0.004))) * 0.5;
        acc = acc * 0.8 + v2 * 0.2;
        c += acc * uTint * uStrength * 2.4;
      }
      gl_FragColor = vec4(max(c, 0.0), 1.0);
    }`,
};
export function makeAnamorphicPass() { return new ShaderPass(ANAMORPHIC_SHADER); }

// ---------------------------------------------------------------------
// 5. Color grading: 3D LUT (16^3 packed in a 256x16 strip) + chromatic
//    aberration, flash exposure, cinematic vignette and luminance-weighted grain.
// ---------------------------------------------------------------------
export const GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null }, tLUT: { value: null }, uLUTMix: { value: 0.94 }, uTime: { value: 0 },
    uVignette: { value: 0.58 }, uGrain: { value: 0.03 }, uCA: { value: 0.0022 }, uFlash: { value: 0 }, uExposure: { value: 1.0 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform sampler2D tLUT;
    uniform float uLUTMix; uniform float uTime; uniform float uVignette; uniform float uGrain; uniform float uCA; uniform float uFlash; uniform float uExposure;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
    vec3 lut(vec3 c) {
      c = clamp(c, 0.0, 1.0);
      float b = c.b * 15.0; float f = fract(b); float s0 = floor(b); float s1 = min(15.0, s0 + 1.0);
      float u = c.r * 15.0 + 0.5; float v = c.g * 15.0 + 0.5;
      vec3 a = texture2D(tLUT, vec2((s0 * 16.0 + u) / 256.0, v / 16.0)).rgb;
      vec3 d = texture2D(tLUT, vec2((s1 * 16.0 + u) / 256.0, v / 16.0)).rgb;
      return mix(a, d, f);
    }
    void main() {
      vec2 q = vUv - 0.5;
      float r2 = dot(q, q);
      // radial chromatic aberration: red / blue fringes grow toward the frame edge
      vec2 dir = q * (uCA * (0.4 + r2 * 2.8));
      vec3 c;
      c.r = texture2D(tDiffuse, vUv + dir).r;
      c.g = texture2D(tDiffuse, vUv).g;
      c.b = texture2D(tDiffuse, vUv - dir).b;
      c *= uExposure * (1.0 + uFlash * 0.09);
      // 3D LUT grade: filmic S-curve, teal/warm split tone, cool lifted blacks, vibrance
      vec3 graded = lut(c);
      c = mix(c, graded, uLUTMix);
      // cinematic vignette
      float d = length(q * vec2(1.06, 1.26));
      float vig = smoothstep(0.30, 0.84, d);
      c *= 1.0 - uVignette * vig;
      // luminance-weighted film grain (heavier in the shadows, calmer in the highlights)
      float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
      float n = hash(gl_FragCoord.xy * 0.71 + fract(uTime) * 113.0) - 0.5;
      c += n * uGrain * (1.0 - 0.45 * lum) * (1.0 - vig * 0.6);
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
};
export function makeGradePass(lutTexture) {
  const pass = new ShaderPass(GRADE_SHADER);
  pass.uniforms.tLUT.value = lutTexture;
  return pass;
}
