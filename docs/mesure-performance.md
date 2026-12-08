# Mesurer et localiser un ralentissement (téléphone)

Le PC sert le jeu (`npm run serve` dans le dossier du projet) ; le téléphone, sur le même Wi-Fi, ouvre
`http://<adresse du PC>:8123/` (la console du serveur l'affiche, ou `ipconfig` → Adresse IPv4).

## 1. Voir les chiffres : `?perf=1`
Un encadré en haut à gauche affiche chaque seconde : images/s (et pire seconde sur 30 s), temps d'image (moyenne et pire 5 %),
appels de dessin, triangles, géométries/textures en mémoire vidéo, mémoire JavaScript (Chrome Android), résolution réelle,
et la liste des interrupteurs actifs. Appui long (1 s) : masquer / réafficher. `PerfHud.report()` (console) : résumé de la séance.

## 2. Éteindre un élément à la fois
Ajoute les interrupteurs à l'adresse, séparés par `&` : `http://…:8123/?perf=1&noshadows=1`.
Même parcours à chaque essai, et on note les images/s. L'interrupteur qui fait remonter les images est le suspect.

| Interrupteur | Effet |
|---|---|
| `quality=low` / `mid` / `high` | force le palier graphique (`low` : sans le style dessin, ombres et résolution réduites) |
| `dpr=1` | limite la résolution de dessin (1 = un pixel dessiné par pixel d'écran ; `dpr=0.75` encore plus léger) |
| `noshadows=1` | aucune ombre portée |
| `nostyle=1` | sans le style « encre et crayon » (passe de post-traitement plein écran, active sur `mid` et `high`) |
| `notrees=1` | aucun arbre |
| `nowater=1` | pas de fleuve |
| `nofoule=1` | pas de PNJ qui marchent |
| `nopirogue=1` | pas de pirogues |
| `nomud=1` | matériaux d'origine, sans le style terre |
| `noroads=1` | sans le tracé des routes |
| `bubble=0` | ville entière (sans la bulle de 400 m) |

## 3. Lire les résultats
| Constat | Cause probable |
|---|---|
| Les images remontent avec `dpr=1` ou `nostyle=1` | trop de pixels à dessiner (GPU) |
| Elles remontent avec `noshadows=1` | les ombres coûtent trop |
| Beaucoup de triangles (> 300 k) et ça ralentit quand on regarde la ville | trop de géométrie |
| Appels de dessin élevés (> 300) | trop d'objets séparés (processeur) |
| Pics isolés, images correctes sinon | un chargement ou un calcul ponctuel (tuiles, foule) |
| Ralentit peu à peu, l'onglet se recharge | mémoire qui grossit |
