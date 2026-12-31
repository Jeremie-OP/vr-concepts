# vr-concepts

Concepts AR pour Meta Quest 3 (WebXR, Three.js, physique Rapier). Aucune compilation : `index.html` et `main.js` sont servis tels quels.

- Démo : https://jeremie-op.github.io/vr-concepts/ (à ouvrir dans le navigateur du Quest)
- Sur PC, dans une pièce simulée : ajouter `?sim`
- Réglages faciles à modifier : `OBJETS` et `REGLAGES` en haut de `main.js`
- Test automatique : `npm i playwright-core && node tests/test.mjs` (Chrome requis)

Versions dans `vendor/` : three 0.188.0, @dimforge/rapier3d-compat 0.21.0, iwer, @iwer/sem et @iwer/devui 2.10.0.
