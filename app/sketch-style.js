/* ==========================================================
   STYLE « DESSIN À L'ENCRE ET AU CRAYON » — passe de post-traitement
   ----------------------------------------------------------
   Transforme le rendu 3D en illustration :
     • contours à l'encre (marron foncé) aux silhouettes et aux arêtes, trait légèrement tremblé comme à la main ;
     • petites lignes d'encre autour des fenêtres, portes et ombres (détails de la façade) ;
     • hachures au crayon dans les zones d'ombre (en croix dans les plus sombres) ;
     • couleurs de peintre : saturation un peu plus forte, aplats doux, ombres bleutées, lumières chaudes ;
     • grain de papier.
   Les contours se calculent sur la profondeur de la scène (laplacien de 1/z : un plan, même vu de biais, ne donne aucune ligne).
   Réglages : palier « low » = désactivé (téléphones d'entrée de gamme) ; palier « mid » = sans hachures ;
   ?nostyle=1 dans l'adresse, ou localStorage 'taama.sketch' = '0' : désactivé.
   ========================================================== */
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const FRAG = `
precision highp float;
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uTexel;        // taille d'un pixel en UV
uniform float uNear;
uniform float uFar;
uniform float uStrength;    // 0 = image d'origine, 1 = dessin complet
uniform float uHatch;       // 0 = sans hachures, 1 = avec
uniform float uScale;       // épaisseur des traits en pixels écran (suit le pixel ratio)
uniform mat4 uInvProj;      // inverse de la projection caméra
uniform mat4 uCamWorld;     // matrice monde de la caméra
varying vec2 vUv;

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float viewDepth(vec2 uv){
  float d = texture2D(tDepth, uv).x;
  return (uNear * uFar) / (uFar - (uFar - uNear) * d);
}
vec3 viewPos(vec2 uv){
  float d = texture2D(tDepth, uv).x;
  vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
// 1 si la surface regarde vers le haut (sol, chemins) : le dessin n'y est pas appliqué
float groundMask(vec2 uv){
  vec2 t = uTexel * 2.0;
  vec3 c = viewPos(uv);
  vec3 dx1 = viewPos(uv + vec2(t.x, 0.0)) - c, dx2 = c - viewPos(uv - vec2(t.x, 0.0));
  vec3 dy1 = viewPos(uv + vec2(0.0, t.y)) - c, dy2 = c - viewPos(uv - vec2(0.0, t.y));
  vec3 dx = dot(dx1, dx1) < dot(dx2, dx2) ? dx1 : dx2;
  vec3 dy = dot(dy1, dy1) < dot(dy2, dy2) ? dy1 : dy2;
  vec3 n = normalize(cross(dx, dy));
  float ny = abs((uCamWorld * vec4(n, 0.0)).y);
  return smoothstep(0.86, 0.96, ny);
}
float luma(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }

void main(){
  vec3 base = texture2D(tColor, vUv).rgb;
  vec2 px = gl_FragCoord.xy;

  // --- trait tremblé : on décale légèrement les lectures avec un bruit lent ---
  vec2 wob = (vec2(vnoise(px * 0.035), vnoise(px * 0.035 + 17.3)) - 0.5) * 1.6;
  vec2 o = uTexel * uScale * 1.7;
  vec2 uv = vUv + wob * uTexel;

  // --- contours sur la profondeur : laplacien de l'inverse de la profondeur (nul sur un plan) ---
  float dc = viewDepth(uv), dl = viewDepth(uv - vec2(o.x, 0.0)), dr = viewDepth(uv + vec2(o.x, 0.0)), du = viewDepth(uv + vec2(0.0, o.y)), dd = viewDepth(uv - vec2(0.0, o.y));
  float ic = 1.0 / dc;
  float lap = abs(1.0 / dl + 1.0 / dr - 2.0 * ic) + abs(1.0 / du + 1.0 / dd - 2.0 * ic);
  float rel = lap / max(ic, 1e-5);
  float lineDepth = smoothstep(0.03, 0.11, rel);
  float far = 1.0 - smoothstep(170.0, 520.0, dc);                 // pas de trait à l'horizon (brume)
  lineDepth *= far;

  // --- petits traits sur la couleur : fenêtres, portes, bords d'ombre ---
  float lc = luma(base);
  float l1 = luma(texture2D(tColor, uv + vec2(o.x, 0.0)).rgb), l2 = luma(texture2D(tColor, uv - vec2(o.x, 0.0)).rgb);
  float l3 = luma(texture2D(tColor, uv + vec2(0.0, o.y)).rgb), l4 = luma(texture2D(tColor, uv - vec2(0.0, o.y)).rgb);
  float gl = length(vec2(l1 - l2, l3 - l4));
  float lineColor = smoothstep(0.075, 0.2, gl) * 0.55 * far;

  float line = clamp(lineDepth + lineColor, 0.0, 1.0);
  float sky = step(0.9999, texture2D(tDepth, vUv).x);              // le ciel n'est pas dessiné à la main

  // --- couleurs de peintre (calcul en espace perceptuel) ---
  vec3 cs = pow(max(base, vec3(0.0)), vec3(1.0 / 2.2));
  float l = luma(cs);
  cs = mix(vec3(l), cs, 1.34); cs *= 1.1;                                       // saturation
  float lq = floor(l * 5.0 + 0.5) / 5.0;                             // aplats : 5 niveaux de valeur, adoucis
  cs *= mix(1.0, (lq + 0.03) / (l + 0.03), 0.4 * (1.0 - sky));
  // ombre = plus sombre que les surfaces voisines (même profondeur) ; un mur foncé mais uniforme n'est pas « à l'ombre »
  float refL = l;
  if (sky < 0.5) {
    vec2 r = uTexel * uScale * 46.0;
    vec2 offs[4]; offs[0] = vec2(r.x, r.y); offs[1] = vec2(-r.x, r.y); offs[2] = vec2(r.x, -r.y); offs[3] = vec2(-r.x, -r.y);
    for (int i = 0; i < 4; i++) {
      vec2 tuv = vUv + offs[i];
      if (tuv.x < 0.0 || tuv.x > 1.0 || tuv.y < 0.0 || tuv.y > 1.0) continue;
      float td = viewDepth(tuv);
      if (abs(td - dc) > 0.12 * dc || texture2D(tDepth, tuv).x > 0.9999) continue;
      refL = max(refL, luma(pow(max(texture2D(tColor, tuv).rgb, vec3(0.0)), vec3(1.0 / 2.2))));
    }
  }
  float shade = smoothstep(0.035, 0.14, refL - l);                      // 0 = surface éclairée ou uniforme, 1 = franchement à l'ombre
  float shadowAmt = shade;
  cs = mix(cs, cs * vec3(0.84, 0.91, 1.08), shadowAmt * 0.4);       // ombres bleutées
  cs *= mix(vec3(1.0), vec3(1.09, 1.02, 0.88), smoothstep(0.55, 0.92, l) * 0.55);   // lumières chaudes

  // --- hachures au crayon dans les ombres ---
  float hatch = 0.0;
  if (uHatch > 0.5 && sky < 0.5) {
    float sp = 7.0 * uScale;
    float n1 = vnoise(px * 0.06) * 0.35;
    float a = abs(fract((px.x + px.y) / sp + n1) - 0.5) * 2.0;
    float strokes1 = smoothstep(0.62, 0.92, 1.0 - a);
    float b = abs(fract((px.x - px.y) / (sp * 1.15) + n1 + 0.31) - 0.5) * 2.0;
    float strokes2 = smoothstep(0.66, 0.94, 1.0 - b);
    float dark1 = max(shade * 0.8, 1.0 - smoothstep(0.08, 0.2, l));
    float dark2 = 1.0 - smoothstep(0.04, 0.11, l);                  // 2e sens de hachure (croisement) : seulement dans les noirs francs
    hatch = strokes1 * dark1 * 0.3 + strokes2 * dark2 * 0.24;
    hatch *= 0.55 + 0.45 * far;
  }
  cs *= 1.0 - hatch;

  // --- encre : marron très foncé, légèrement variable ---
  vec3 ink = vec3(0.10, 0.065, 0.05) * (0.8 + 0.4 * vnoise(px * 0.05));
  cs = mix(cs, ink, line * (1.0 - sky * 0.0) * 0.92);

  // --- grain de papier + vignette douce ---
  float grain = (hash(px) - 0.5) * 0.06 + (vnoise(px * 0.25) - 0.5) * 0.05;
  cs *= 1.0 + grain;
  vec2 q = vUv - 0.5; cs *= 1.0 - dot(q, q) * 0.28;

  vec3 styled = pow(max(cs, vec3(0.0)), vec3(2.2));
  float ground = sky > 0.5 ? 0.0 : groundMask(vUv);
  gl_FragColor = vec4(mix(base, styled, uStrength * (1.0 - ground)), 1.0);
}`;

/** Passe de post-traitement à insérer juste après la passe de rendu de la scène (la cible de rendu doit avoir une depthTexture). */
export class SketchPass extends Pass {
  constructor(camera, { hatch = true, strength = 0.6 } = {}) {
    super();
    this.camera = camera;
    this.needsSwap = true;
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: null }, tDepth: { value: null }, uTexel: { value: new THREE.Vector2(1, 1) },
        uNear: { value: 0.5 }, uFar: { value: 4000 }, uStrength: { value: strength }, uHatch: { value: hatch ? 1 : 0 }, uScale: { value: 1 }, uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() },
      },
      vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.material);
  }
  render(renderer, writeBuffer, readBuffer) {
    const u = this.material.uniforms;
    if (!readBuffer.depthTexture || u.uStrength.value <= 0) {                      // pas de profondeur / désactivé : simple recopie
      this.needsSwap = false; return;
    }
    this.needsSwap = true;
    u.tColor.value = readBuffer.texture; u.tDepth.value = readBuffer.depthTexture;
    u.uTexel.value.set(1 / readBuffer.width, 1 / readBuffer.height);
    u.uInvProj.value.copy(this.camera.projectionMatrixInverse); u.uCamWorld.value.copy(this.camera.matrixWorld);
    u.uNear.value = this.camera.near; u.uFar.value = this.camera.far;
    u.uScale.value = Math.max(1, readBuffer.height / 720);                         // trait ~1 px à 720p, plus épais en haute résolution
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }
  setSize() {}
  dispose() { this.material.dispose(); this.quad.dispose(); }
}

/** Faut-il le style ? (non sur le palier « low », ni avec ?nostyle=1, ni si le joueur l'a coupé) */
export function sketchWanted(level) {
  if (/[?&]nostyle=1/.test(location.search)) return false;
  try { if (localStorage.getItem('taama.sketch') === '0') return false; } catch (_) { /* stockage indisponible */ }
  return level !== 'low';
}

/** Ajoute une depthTexture aux deux cibles d'un EffectComposer (à faire avant le premier rendu). */
export function addDepthTargets(composer) {
  for (const t of [composer.renderTarget1, composer.renderTarget2]) {
    t.depthBuffer = true;
    t.depthTexture = new THREE.DepthTexture(t.width, t.height);
    t.depthTexture.type = THREE.UnsignedIntType;
  }
}
