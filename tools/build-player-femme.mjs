/**
 * Fabrique assets/models/personnage-femme.glb : le personnage féminin de Taama, exporté de Blender (Draco), mis aux conventions du jeu.
 *
 *  - os renommés comme le jeu les attend (`mixamorig:Hips`, `mixamorig:Spine`, `mixamorig:Spine1`, `mixamorig:Spine2`, `mixamorig:Neck`, `mixamorig:Head`…) ;
 *  - sac = `BP_Backpack`, point d'ancrage du drone = `DroneLandingPad` (déjà présent dans l'export) ;
 *  - clips renommés : Idle_7 → idle, Walking → walk, Running → run, Regular_Jump → jump ; Big_Wave_Hello (menu), Backflip_Jump et run_fast_6 gardés ;
 *  - bassin « sur place » (le jeu déplace le personnage lui-même : la course ne doit pas avancer d'elle-même) ;
 *  - sortie compressée en Draco (KHR_draco_mesh_compression), textures WebP.
 *
 * Usage : node tools/build-player-femme.mjs [export-blender.glb] [--dry]
 * L'export Blender est conservé dans tools/sources/ (le fichier source n'est jamais modifié).
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRDracoMeshCompression } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import draco3d from 'draco3d';
import { MeshoptDecoder } from 'meshoptimizer';
import fs from 'node:fs';
import { retargetAnimation } from './retarget-lib.mjs';

const argv = process.argv.slice(2);
const SRC = argv.find((a) => a.endsWith('.glb')) || 'tools/sources/femme-blender-export.glb';
const OUT = 'assets/models/personnage-femme.glb';
const DRY = argv.includes('--dry');

/* Os Blender (squelette à 28 os) → noms du jeu. Le haut du dos s'appelle « Spine » chez Blender et « Spine2 » dans le jeu. */
const BONES = {
  Hips: 'mixamorig:Hips', Spine02: 'mixamorig:Spine', Spine01: 'mixamorig:Spine1', Spine: 'mixamorig:Spine2',
  neck: 'mixamorig:Neck', Head: 'mixamorig:Head', head_end: 'mixamorig:HeadTop_End', headfront: 'mixamorig:HeadFront',
};
for (const side of ['Left', 'Right']) {
  Object.assign(BONES, {
    [`${side}Shoulder`]: `mixamorig:${side}Shoulder`, [`${side}Arm`]: `mixamorig:${side}Arm`, [`${side}ForeArm`]: `mixamorig:${side}ForeArm`,
    [`${side}Hand`]: `mixamorig:${side}Hand`, [`${side}Hand_End`]: `mixamorig:${side}Hand_End`,
    [`${side}UpLeg`]: `mixamorig:${side}UpLeg`, [`${side}Leg`]: `mixamorig:${side}Leg`, [`${side}Foot`]: `mixamorig:${side}Foot`,
    [`${side}ToeBase`]: `mixamorig:${side}ToeBase`, [`${side}Toe_end`]: `mixamorig:${side}Toe_End`,
  });
}
const NODES = { Mesh0: 'BP_Backpack', candidate: 'Taama_Femme' };
/* Clip Blender → nom dans le GLB (le jeu passe les noms en minuscules) */
const CLIPS = {
  Idle_7: 'idle', Walking: 'walk', Running: 'run', Regular_Jump: 'jump',
  Big_Wave_Hello: 'big_wave_hello', Backflip_Jump: 'backflip_jump', run_fast_6: 'run_fast',
};
/* Clips qui ne doivent pas avancer : on fige le bassin en x/z sur sa première position (on garde la hauteur et le balancement vertical). */
const IN_PLACE = new Set(Object.values(CLIPS));
/* Clips que le jeu attend et que le fichier Blender n'a pas : repris du personnage actuel (personnage-sahel.glb) et retargetés sur ce squelette (tools/retarget-lib.mjs).
   [clip source, nom dans le GLB] — les noms sont ceux que sanctuary-mode.js cherche (marche arrière, pas chassés, accroupi, nage, repos long, pilotage du drone). */
const SAHEL_SRC = 'assets/models/personnage-sahel.glb';
const EXTRA = [];   // aucun clip emprunté : chaque personnage garde ses propres animations (la femme n'a que celles de son fichier Blender)

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(),
  'draco3d.encoder': await draco3d.createEncoderModule(),
  'meshopt.decoder': MeshoptDecoder,
});
const doc = await io.read(SRC);
const root = doc.getRoot();
const f = (v) => Array.from(v).map((x) => +x.toFixed(3));

/* 1. Os et nœuds */
const missing = [];
for (const n of root.listNodes()) {
  const name = n.getName();
  if (BONES[name]) n.setName(BONES[name]);
  else if (NODES[name]) n.setName(NODES[name]);
  else if (/^(Armature|DroneLandingPad)$/.test(name)) { /* conservés tels quels */ }
  else missing.push(name);
}
if (missing.length) console.log('Nœuds non renommés :', missing.join(', '));
const byName = (n) => root.listNodes().find((x) => x.getName() === n);
for (const need of ['mixamorig:Hips', 'mixamorig:Spine2', 'mixamorig:Head', 'BP_Backpack', 'DroneLandingPad']) {
  if (!byName(need)) throw new Error('nœud introuvable après renommage : ' + need);
}

/* 2. Clips */
for (const a of root.listAnimations()) {
  const to = CLIPS[a.getName()];
  if (!to) { console.log('Clip non repris (supprimé) :', a.getName()); a.dispose(); continue; }
  a.setName(to);
  const hips = a.listChannels().find((c) => c.getTargetNode() === byName('mixamorig:Hips') && c.getTargetPath() === 'translation');
  if (!hips) { console.log(to.padEnd(16), 'sans translation du bassin'); continue; }
  const arr = hips.getSampler().getOutput().getArray(), n = arr.length / 3;
  let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], arr[i * 3 + k]); mx[k] = Math.max(mx[k], arr[i * 3 + k]); }
  const t = hips.getSampler().getInput().getArray();
  console.log(to.padEnd(16), `${n} images, ${t[t.length - 1].toFixed(2)} s | bassin x ${f([mn[0], mx[0]])} y ${f([mn[1], mx[1]])} z ${f([mn[2], mx[2]])} (écart ${f([mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]])})`);
  if (IN_PLACE.has(to)) {
    // x et z ramenés à la position de repos du bassin (le jeu déplace le personnage ; sans cela Big_Wave_Hello décale le corps de 15 cm et run_fast avance de 1,8 m)
    const rest = byName('mixamorig:Hips').getTranslation();
    const out = Float32Array.from(arr);
    for (let i = 0; i < n; i++) { out[i * 3] = rest[0]; out[i * 3 + 2] = rest[2]; }
    if (!DRY) hips.getSampler().getOutput().setArray(out);
  }
}
for (const n of ['LeftArm', 'RightArm', 'LeftUpLeg']) { const o = byName('mixamorig:' + n); console.log(n, 'repos : translation', f(o.getTranslation()), 'rotation', f(o.getRotation())); }
if (DRY) process.exit(0);

/* 3. Clips repris du personnage actuel, retargetés (pose de repos différente : voir tools/retarget-lib.mjs) */
{
  const docS = await io.read(SAHEL_SRC);
  for (const [src, dst] of EXTRA) {
    const a = docS.getRoot().listAnimations().find((x) => x.getName() === src);
    if (!a) throw new Error(`clip introuvable dans ${SAHEL_SRC} : ${src}`);
    const r = retargetAnimation(docS, a, doc, dst);
    console.log(`Clip ${dst.padEnd(16)} : ${r.frames} images, ${r.duration.toFixed(2)} s, ${r.bones} os, échelle du bassin ${r.pelvisScale.toFixed(3)}`);
  }
}

/* 4. Écriture en Draco */
await doc.transform(prune({ keepLeaves: true }));
doc.createExtension(KHRDracoMeshCompression).setRequired(true).setEncoderOptions({
  method: KHRDracoMeshCompression.EncoderMethod.EDGEBREAKER,
  encodeSpeed: 5, decodeSpeed: 5,
  quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12, quantizeColor: 8, quantizeGeneric: 12,
});
await io.write(OUT, doc);
console.log(`Écrit ${OUT} : ${(fs.statSync(OUT).size / 1048576).toFixed(2)} Mo, ${root.listAnimations().length} clips`);
