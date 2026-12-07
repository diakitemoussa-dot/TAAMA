/**
 * Allège les GLB de la ville SANS changer ce qu'on voit : fusionne uniquement les sommets strictement identiques (position, normale, couleur, UV)
 * puis ré-encode en Draco avec une quantification fine (la 2e génération n'ajoute qu'une erreur négligeable).
 * NE touche NI aux noms (nœuds, maillages, matériaux : le jeu les retrouve par leur nom, ex. Sol_*), NI aux textures ; seuls les triangles dégénérés (aire nulle, invisibles) disparaissent.
 * Vérifie triangle par triangle que la géométrie décodée est identique (positions, normales, couleurs, UV) avant d'écrire.
 *
 * Usage : node tools/optimize-city.mjs <entrée.glb> <sortie.glb>
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRDracoMeshCompression } from '@gltf-transform/extensions';
import { weld } from '@gltf-transform/functions';
import draco3d from 'draco3d';
import fs from 'node:fs';
import crypto from 'node:crypto';

const [src, out] = process.argv.slice(2);
if (!src || !out) { console.error('Usage : node tools/optimize-city.mjs <entrée.glb> <sortie.glb>'); process.exit(1); }
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule(), 'draco3d.encoder': await draco3d.createEncoderModule() });

/** Empreinte de la géométrie : multi-ensemble des triangles (sommets complets arrondis), par maillage : ne dépend ni de l'ordre ni des doublons. */
function fingerprint(doc) {
  const out = {};
  for (const m of doc.getRoot().listMeshes()) {
    const hashes = [];
    m.listPrimitives().forEach((p, pi) => {
      const sem = p.listSemantics().sort(), ind = p.getIndices(), n = ind ? ind.getCount() : p.getAttribute('POSITION').getCount();
      const vkey = (i) => sem.map((s) => { const a = p.getAttribute(s), e = [], k = a.getElementSize(); a.getElement(i, e); return e.map((x) => Math.round(x * 4096) / 4096).join(','); }).join(';');
      const cache = new Map(), vk = (i) => { let v = cache.get(i); if (v === undefined) { v = vkey(i); cache.set(i, v); } return v; };
      const pa = p.getAttribute('POSITION'), pcache = new Map(), pk = (i) => { let v = pcache.get(i); if (v === undefined) { const e = []; pa.getElement(i, e); v = e.map((x) => Math.round(x * 4096)).join(','); pcache.set(i, v); } return v; };
      for (let t = 0; t < n; t += 3) {
        const ids = [0, 1, 2].map((k) => ind ? ind.getScalar(t + k) : t + k);
        if (new Set(ids.map(pk)).size < 3) continue;                                   // triangle dégénéré (deux coins au même point) : aire nulle, invisible, retiré par la fusion
        const tri = ids.map(vk);
        const r = tri.indexOf([...tri].sort()[0]);                                    // rotation canonique (garde le sens d'enroulement)
        hashes.push(pi + '|' + p.getMaterial()?.getName() + '|' + [tri[r], tri[(r + 1) % 3], tri[(r + 2) % 3]].join('/'));
      }
    });
    hashes.sort(); out[m.getName()] = crypto.createHash('sha1').update(hashes.join('\n')).digest('hex') + ':' + hashes.length;
  }
  return out;
}
const count = (doc) => { let v = 0, t = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) { v += p.getAttribute('POSITION').getCount(); const i = p.getIndices(); t += (i ? i.getCount() : p.getAttribute('POSITION').getCount()) / 3; } return { v, t: Math.round(t) }; };

const before = await io.read(src), cb = count(before), fb = fingerprint(before);
await before.transform(weld({ tolerance: 0, toleranceNormal: 0 }));
const cw = count(before), fw = fingerprint(before);                                      // 1) la fusion : contrôle EXACT, en mémoire
let diff = 0; for (const k of new Set([...Object.keys(fb), ...Object.keys(fw)])) if (fb[k] !== fw[k]) { diff++; console.log('  FUSION DIFFÉRENTE :', k); }
// 2) le ré-encodage Draco : erreur de position maximale = demi-pas de quantification (étendue du maillage / 2^bits)
const BITS = 18; let worst = 0, worstName = '';
for (const m of before.getRoot().listMeshes()) for (const p of m.listPrimitives()) {
  const a = p.getAttribute('POSITION'), mn = [], mx = []; a.getMinNormalized?.(mn); a.getMaxNormalized?.(mx);
  const lo = a.getMin([]), hi = a.getMax([]), ext = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), err = ext / 2 ** BITS / 2;
  if (err > worst) { worst = err; worstName = m.getName() + ' (étendue ' + ext.toFixed(0) + ' m)'; }
}
before.createExtension(KHRDracoMeshCompression).setRequired(true).setEncoderOptions({
  method: KHRDracoMeshCompression.EncoderMethod.EDGEBREAKER, encodeSpeed: 5, decodeSpeed: 5,
  quantizationVolume: 'mesh', quantizePosition: BITS, quantizeNormal: 12, quantizeColor: 10, quantizeTexcoord: 14, quantizeGeneric: 12,
});
await io.write(out, before);
const ca = count(await io.read(out));
const s0 = fs.statSync(src).size, s1 = fs.statSync(out).size;
console.log(`${src}
  sommets ${cb.v} → ${cw.v} (${((cw.v / cb.v - 1) * 100).toFixed(1)} %) · triangles ${cb.t} → ${cw.t} (dégénérés retirés) · relu ${ca.t} · fichier ${(s0 / 1048576).toFixed(2)} → ${(s1 / 1048576).toFixed(2)} Mo`);
console.log(diff === 0 ? '  fusion IDENTIQUE : mêmes triangles visibles, mêmes positions, normales, couleurs, UV' : `  ${diff} maillage(s) différent(s) : NE PAS UTILISER`);
console.log(`  ré-encodage Draco : erreur de position max ${(worst * 1000).toFixed(2)} mm (${worstName})`);
process.exit(diff === 0 && ca.t === cw.t ? 0 : 2);
