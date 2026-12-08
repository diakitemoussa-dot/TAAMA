/**
 * Allège le personnage Sahel (personnage-sahel.glb) : retire le pistolet (nœud « Pistol », son maillage et ses matériaux)
 * et les animations que le jeu n'utilise pas (combat, fusil, pistolet, victoire, salut…), puis recompresse en Meshopt.
 * Clips conservés : ceux que le jeu joue (repos, marche, course, saut, nage, pas de côté, marche arrière, accroupi).
 * Usage : node tools/build-sahel-light.mjs <source.glb> <sortie.glb>      (l'original n'est jamais modifié)
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { prune, dedup } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import fs from 'node:fs';

const [SRC, OUT] = process.argv.slice(2);
const KEEP = new Set(['Idle', 'Walk', 'Run', 'Walk Backward', 'Strafe Left', 'Strafe Right', 'Jump', 'Land', 'Crouch Idle', 'idle_look', 'control_idle', 'Swim', 'Swim_Idle']);
const WEAPON = /pistol|rifle|gun|gadget|nexus|GN_Blue/i;
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(SRC), root = doc.getRoot();

// 1. armes : on retire chaque nœud d'arme (et ses enfants : maillage, bouche du canon)
const kill = (n) => { n.listChildren().forEach(kill); n.setMesh(null); n.dispose(); };
for (const n of root.listNodes().filter((x) => WEAPON.test(x.getName()) && !x.isDisposed())) kill(n);
for (const n of root.listNodes()) if (!n.getMesh() && !n.getName() && n.listChildren().length === 0 && !root.listSkins().some((s) => s.listJoints().includes(n))) n.dispose();   // nœuds vides laissés par le retrait

// 2. animations inutilisées
let removed = 0;
for (const a of root.listAnimations()) if (!KEEP.has(a.getName())) { a.listChannels().forEach((c) => c.dispose()); a.listSamplers().forEach((s) => s.dispose()); a.dispose(); removed++; }
const missing = [...KEEP].filter((k) => !root.listAnimations().some((a) => a.getName() === k));
if (missing.length) throw new Error('clips à conserver introuvables : ' + missing.join(', '));

await doc.transform(prune({ keepLeaves: true }), dedup());
const ext = root.listExtensionsUsed().find((e) => e.extensionName === 'EXT_meshopt_compression') || doc.createExtension(EXTMeshoptCompression);
ext.setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
await io.write(OUT, doc);
console.log('animations retirées', removed, '| restantes', root.listAnimations().length, '| matériaux', root.listMaterials().map((m) => m.getName()).filter((n) => /Gun/.test(n)).length ? 'ARMES ENCORE LÀ' : 'sans arme', '|', (fs.statSync(SRC).size / 1e6).toFixed(2), '->', (fs.statSync(OUT).size / 1e6).toFixed(2), 'Mo');
