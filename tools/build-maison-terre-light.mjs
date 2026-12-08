/**
 * Allège la bibliothèque (maison-terre.glb) : simplification des maillages (meshoptimizer), noms et matériaux inchangés, recompression Draco.
 *   Maison_Terre / Interieur_Terre (murs sculptés), Plantes, Claustras, Livres : réduits ; le reste (torons, mobilier…) est conservé tel quel.
 * Usage : node tools/build-maison-terre-light.mjs <source.glb> <sortie.glb> [--walls 0.25] [--plants 0.4] [--other 0.5]
 * L'original n'est jamais modifié : la source est lue, la sortie est écrite ailleurs (le GLB d'origine reste dans git).
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRDracoMeshCompression } from '@gltf-transform/extensions';
import { weld, prune, dedup, compactPrimitive } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import draco3d from 'draco3d';
import fs from 'node:fs';

const argv = process.argv.slice(2);
const [SRC, OUT] = argv;
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? +argv[i + 1] : d; };
const RATIO = { Maison_Terre: arg('walls', 0.12), Interieur_Terre: arg('walls', 0.12), Plantes: arg('plants', 0.4), Claustras: arg('other', 0.5), Livres: arg('other', 0.5) };
const ERROR = arg('error', 0.02);
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(), 'draco3d.encoder': await draco3d.createEncoderModule(),
});
const doc = await io.read(SRC);
await doc.transform(weld({ tolerance: 0.0001 }));
const count = () => { let t = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) t += p.getIndices().getCount() / 3; return Math.round(t); };
const before = count();
for (const node of doc.getRoot().listNodes()) {
  const mesh = node.getMesh(), ratio = mesh && RATIO[node.getName()]; if (!ratio) continue;
  for (const prim of mesh.listPrimitives()) {
    const idx = prim.getIndices(), pos = prim.getAttribute('POSITION');
    const src = idx.getArray(), indices = src instanceof Uint32Array ? src : new Uint32Array(src);
    const target = Math.floor(indices.length * ratio / 3) * 3;
    const [out, err] = MeshoptSimplifier.simplify(indices, pos.getArray(), 3, target, ERROR, /^(Maison_Terre|Interieur_Terre|Plantes)$/.test(node.getName()) ? ['LockBorder'] : []);
    idx.setArray(out.length < 65535 * 3 && pos.getCount() < 65535 ? new Uint16Array(out) : new Uint32Array(out));
    console.log(node.getName().padEnd(16), (indices.length / 3) + ' -> ' + (out.length / 3), 'erreur', err.toFixed(4));
    compactPrimitive(prim);
  }
}
await doc.transform(prune(), dedup());
doc.createExtension(KHRDracoMeshCompression).setRequired(true).setEncoderOptions({ method: KHRDracoMeshCompression.EncoderMethod.EDGEBREAKER, quantizePosition: 14, quantizeNormal: 10 });
await io.write(OUT, doc);
console.log('triangles', before, '->', count(), '| taille', (fs.statSync(SRC).size / 1e6).toFixed(2), '->', (fs.statSync(OUT).size / 1e6).toFixed(2), 'Mo');
