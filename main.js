import * as THREE from 'three';
import RAPIER from 'rapier';

// ---------- À modifier pour tester d'autres idées ----------
const OBJETS = {
  Balles:  { forme: 'boule', taille: 0.06, rebond: 0.8,  friction: 0.5, gravite: 1,     frein: 0.05, masse: 0.2 },
  Cubes:   { forme: 'cube',  taille: 0.09, rebond: 0.05, friction: 0.9, gravite: 1,     frein: 0.05, masse: 0.3 },
  Ballons: { forme: 'boule', taille: 0.13, rebond: 0.6,  friction: 0.3, gravite: -0.06, frein: 1.2,  masse: 0.03 },
};
const REGLAGES = { gravite: -9.81, vitesseTir: 4, maxObjets: 60 };
const COULEURS = [0xe8364f, 0x1f7ae0, 0xffcf24, 0x19b37d, 0xffffff];
// ------------------------------------------------------------

const NOMS = { floor: 'Sol', wall: 'Mur', ceiling: 'Plafond', table: 'Table', desk: 'Bureau', couch: 'Canapé', door: 'Porte',
  window: 'Fenêtre', shelf: 'Étagère', bed: 'Lit', screen: 'Écran', lamp: 'Lampe', plant: 'Plante', 'wall art': 'Cadre', chair: 'Chaise', other: 'Autre' };
const TEINTES = { floor: 0x19b37d, wall: 0x1f7ae0, ceiling: 0x8fa3b8, door: 0xff8a1f, window: 0x5cd6ff };
const $ = id => document.getElementById(id);
const etat = t => { $('etat').textContent = t; };
const sim = new URLSearchParams(location.search).has('sim');
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

let xrDevice;
if (sim) {
  const [{ XRDevice, metaQuest3 }, { SyntheticEnvironmentModule }, { DevUI }] = await Promise.all([import('iwer'), import('sem'), import('devui')]);
  xrDevice = new XRDevice(metaQuest3);
  xrDevice.installRuntime({ forceInstall: true });
  if (new URLSearchParams(location.search).get('sim') !== 'test') xrDevice.installDevUI(DevUI);
  xrDevice.installSEM(SyntheticEnvironmentModule);
  await xrDevice.sem.loadDefaultEnvironment('living_room');
}

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.shadowMap.enabled = true;
addEventListener('resize', () => { if (!renderer.xr.isPresenting) renderer.setSize(innerWidth, innerHeight); });

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 30);
scene.add(new THREE.HemisphereLight(0xffffff, 0x99907f, 2));
const soleil = new THREE.DirectionalLight(0xffffff, 2);
soleil.position.set(0.6, 6, 0.4);
soleil.castShadow = true;
soleil.shadow.mapSize.set(1024, 1024);
Object.assign(soleil.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 0.1, far: 12 });
soleil.shadow.bias = -0.002;
scene.add(soleil, soleil.target);

await RAPIER.init();
const monde = new RAPIER.World({ x: 0, y: REGLAGES.gravite, z: 0 });
const PAS = 1 / 90;
monde.timestep = PAS;
const evenements = new RAPIER.EventQueue(true);
// Groupes de collision (appartenance << 16 | filtre) : pièce 1, objets 2, mains 4.
const G_PIECE = 0x00010002, G_OBJET = 0x00020007, G_TENU = 0x00020003, G_MAIN = 0x00040002;
// Sol de secours, juste sous le vrai sol : rien ne tombe à l'infini si la pièce n'est pas scannée.
monde.createCollider(RAPIER.ColliderDesc.cuboid(15, 0.25, 15).setTranslation(0, -0.28, 0).setCollisionGroups(G_PIECE));

// ---------- La pièce réelle ----------
const surfaces = new Map(); // XRPlane ou XRMesh -> { corps, groupe, ... }
let montrerScan = true, maillageGlobal = false;
const matOcclusion = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 });
const matOmbre = new THREE.ShadowMaterial({ opacity: 0.4, depthWrite: false, side: THREE.DoubleSide });

function etiquette(texte) {
  const c = Object.assign(document.createElement('canvas'), { width: 256, height: 64 }), g = c.getContext('2d');
  g.fillStyle = '#17130a'; g.beginPath(); g.roundRect(0, 0, 256, 64, 20); g.fill();
  g.fillStyle = '#fff'; g.font = '600 36px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(texte, 128, 34);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false }));
  s.renderOrder = 5;
  s.scale.set(0.24, 0.06, 1);
  return s;
}
function retirerSurface(cle) {
  const s = surfaces.get(cle);
  if (!s) return;
  monde.removeRigidBody(s.corps);
  s.groupe.removeFromParent();
  s.groupe.traverse(o => { o.geometry?.dispose(); if (o.isSprite) { o.material.map.dispose(); o.material.dispose(); } if (o.userData.teinte) o.material.dispose(); });
  surfaces.delete(cle);
}
function ajouterSurface(cle, estPlan) {
  const nom = (cle.semanticLabel || 'other').toLowerCase(), global = nom === 'global mesh';
  const groupe = new THREE.Group(), corps = monde.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  let geo, collision;
  if (estPlan) {
    const pts = cle.polygon, pos = [], idx = [];
    if (pts.length < 3) return monde.removeRigidBody(corps);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of pts) { pos.push(p.x, 0, p.z); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
    for (const t of THREE.ShapeUtils.triangulateShape(pts.map(p => new THREE.Vector2(p.x, p.z)), [])) idx.push(...t);
    geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // Dalle épaisse placée derrière la surface, pour que rien ne la traverse à grande vitesse.
    const structure = ['floor', 'wall', 'ceiling'].includes(nom), e = structure ? 0.1 : 0.02;
    collision = RAPIER.ColliderDesc.cuboid((x1 - x0) / 2, e, (z1 - z0) / 2).setTranslation((x0 + x1) / 2, -e, (z0 + z1) / 2);
  } else {
    const v = new Float32Array(cle.vertices), i = new Uint32Array(cle.indices);
    if (i.length < 3) return monde.removeRigidBody(corps);
    geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(v, 3));
    geo.setIndex(new THREE.BufferAttribute(i, 1));
    collision = RAPIER.ColliderDesc.trimesh(v, i);
  }
  const collider = monde.createCollider(collision.setCollisionGroups(G_PIECE).setFriction(0.8).setRestitution(0.4), corps);
  const occlusion = new THREE.Mesh(geo, matOcclusion);
  occlusion.renderOrder = -10;
  const visuel = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: global ? 0xffffff : TEINTES[nom] ?? 0xe8364f, transparent: true,
    opacity: global ? 0.07 : 0.25, wireframe: !estPlan, side: THREE.DoubleSide, depthWrite: false, depthTest: false }));
  visuel.userData.teinte = true;
  groupe.add(occlusion, visuel);
  let label;
  if (!global) {
    geo.computeBoundingBox();
    label = etiquette(NOMS[nom] ?? nom);
    geo.boundingBox.getCenter(label.position);
    if (estPlan) label.position.y += 0.05; else label.position.y = geo.boundingBox.max.y + 0.06;
    groupe.add(label);
  }
  if (estPlan && ['floor', 'table', 'desk', 'couch', 'bed', 'shelf'].includes(nom)) {
    const ombre = new THREE.Mesh(geo, matOmbre);
    ombre.position.y = 0.015; // au-dessus du bruit du capteur de profondeur
    ombre.receiveShadow = true;
    groupe.add(ombre);
  }
  scene.add(groupe);
  surfaces.set(cle, { corps, collider, groupe, occlusion, visuel, label, estPlan, nom, global, change: cle.lastChangedTime });
}
function lireLaPiece(frame, espace) {
  const vus = new Set();
  let modifie = false;
  for (const [liste, estPlan] of [[frame.detectedPlanes, true], [frame.detectedMeshes, false]]) {
    for (const cle of liste ?? []) {
      vus.add(cle);
      const connu = surfaces.get(cle);
      if (!connu || connu.change !== cle.lastChangedTime) { retirerSurface(cle); ajouterSurface(cle, estPlan); modifie = true; }
      const s = surfaces.get(cle), pose = s && frame.getPose(estPlan ? cle.planeSpace : cle.meshSpace, espace);
      if (!pose) continue;
      const { position: p, orientation: q } = pose.transform;
      if (!s.place || s.groupe.position.distanceToSquared(p) > 1e-6 || Math.abs(s.groupe.quaternion.dot(q)) < 0.99999) {
        s.groupe.position.copy(p); s.groupe.quaternion.copy(q);
        s.corps.setTranslation(p, false); s.corps.setRotation(q, false);
        s.place = true;
      }
    }
  }
  for (const cle of [...surfaces.keys()]) if (!vus.has(cle)) { retirerSurface(cle); modifie = true; }
  if (modifie) {
    // Le maillage complet de la pièce est plus fidèle que les boîtes autour des meubles.
    maillageGlobal = [...surfaces.values()].some(s => s.global);
    for (const s of surfaces.values()) s.collider.setEnabled(!maillageGlobal || s.global || ['floor', 'wall', 'ceiling'].includes(s.nom));
    dessinerPanneau();
  }
  const profondeur = renderer.xr.hasDepthSensing();
  for (const s of surfaces.values()) {
    s.visuel.visible = montrerScan;
    if (s.label) s.label.visible = montrerScan;
    s.occlusion.visible = !profondeur && s.collider.isEnabled();
  }
}

// ---------- Objets virtuels ----------
const objets = [], parCollider = new Map();
let genre = 'Balles', numero = 0;
function creerObjet(pos) {
  if (objets.length >= REGLAGES.maxObjets) supprimer(objets.find(o => !o.tenu));
  const t = OBJETS[genre], boule = t.forme === 'boule';
  const mesh = new THREE.Mesh(boule ? new THREE.SphereGeometry(t.taille, 32, 20) : new THREE.BoxGeometry(t.taille, t.taille, t.taille),
    new THREE.MeshStandardMaterial({ color: COULEURS[numero++ % COULEURS.length], roughness: 0.35 }));
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  const corps = monde.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(pos.x, pos.y, pos.z)
    .setCcdEnabled(true).setGravityScale(t.gravite).setLinearDamping(t.frein).setAngularDamping(1));
  const forme = boule ? RAPIER.ColliderDesc.ball(t.taille) : RAPIER.ColliderDesc.cuboid(t.taille / 2, t.taille / 2, t.taille / 2);
  const collider = monde.createCollider(forme.setRestitution(t.rebond).setFriction(t.friction).setMass(t.masse)
    .setCollisionGroups(G_OBJET).setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS), corps);
  const o = { mesh, corps, collider, taille: t.taille, vitesse: 0, dernierSon: 0 };
  objets.push(o);
  parCollider.set(collider.handle, o);
  return o;
}
function supprimer(o) {
  if (!o) return;
  parCollider.delete(o.collider.handle);
  monde.removeRigidBody(o.corps);
  o.mesh.removeFromParent(); o.mesh.geometry.dispose(); o.mesh.material.dispose();
  objets.splice(objets.indexOf(o), 1);
  for (const m of mains) if (m.objet === o) m.objet = null;
}

let audio;
function son(o, force) {
  const t = performance.now();
  if (!audio || t - o.dernierSon < 80) return;
  o.dernierSon = t;
  const osc = audio.createOscillator(), vol = audio.createGain(), pan = audio.createStereoPanner(), n = audio.currentTime;
  const local = o.mesh.position.clone().applyMatrix4(tete.matrixWorldInverse);
  pan.pan.value = THREE.MathUtils.clamp(local.x / (local.length() + 0.1), -1, 1);
  osc.frequency.setValueAtTime(260 + 9 / o.taille, n); osc.frequency.exponentialRampToValueAtTime(90, n + 0.1);
  vol.gain.setValueAtTime(Math.min(0.35, force * 0.07) / (1 + local.length() * 0.4), n); vol.gain.exponentialRampToValueAtTime(0.0005, n + 0.13);
  osc.connect(vol).connect(pan).connect(audio.destination);
  osc.start(n); osc.stop(n + 0.14);
}

// ---------- Mains et manettes ----------
const rayon = new THREE.Raycaster(), tete = new THREE.PerspectiveCamera();
const mains = [0, 1].map(i => {
  const visee = renderer.xr.getController(i), poignee = renderer.xr.getControllerGrip(i), main = renderer.xr.getHand(i);
  const trait = new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(), V(0, 0, -1)]), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 }));
  trait.scale.z = 0.2;
  visee.add(trait);
  scene.add(visee, poignee, main);
  const contacts = [0.045, 0.018].map(r => {
    const corps = monde.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    monde.createCollider(RAPIER.ColliderDesc.ball(r).setCollisionGroups(G_MAIN).setRestitution(0.5), corps);
    corps.setEnabled(false);
    return corps;
  });
  const m = { visee, poignee, main, trait, contacts, trace: [], objet: null, source: null, pos: V() };
  visee.addEventListener('connected', e => { m.source = e.data; });
  visee.addEventListener('disconnected', () => { if (m.objet) lacher(m); m.source = null; });
  visee.addEventListener('selectstart', () => saisir(m));
  visee.addEventListener('selectend', () => { if (m.objet) lacher(m); });
  return m;
});
const articulation = (m, nom) => { const j = m.main.joints?.[nom]; return m.source?.hand && j?.visible ? j.getWorldPosition(V()) : null; };
function positionMain(m) {
  const pouce = articulation(m, 'thumb-tip'), index = articulation(m, 'index-finger-tip');
  if (pouce && index) return pouce.add(index).multiplyScalar(0.5);
  return (m.source?.gripSpace && !m.source.hand && m.poignee.visible ? m.poignee : m.visee).getWorldPosition(V());
}
function viser(m) {
  m.visee.updateWorldMatrix(true, false);
  rayon.ray.origin.setFromMatrixPosition(m.visee.matrixWorld);
  rayon.ray.direction.set(0, 0, -1).transformDirection(m.visee.matrixWorld);
  return rayon.intersectObject(panneau)[0];
}
function saisir(m) {
  const touche = viser(m);
  if (touche) return cliquerPanneau(touche.uv);
  const p = positionMain(m);
  // Un objet à portée de main est repris, sinon on en crée un nouveau.
  let o = objets.filter(x => !x.tenu && x.mesh.position.distanceTo(p) < x.taille + 0.08).sort((a, b) => a.mesh.position.distanceTo(p) - b.mesh.position.distanceTo(p))[0];
  m.nouveau = !o;
  o ??= creerObjet(p);
  o.tenu = true;
  o.corps.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
  o.collider.setCollisionGroups(G_TENU);
  Object.assign(m, { objet: o, debut: performance.now(), trace: [] });
}
function lacher(m) {
  const o = m.objet, a = m.trace[0], b = m.trace.at(-1), v = V();
  m.objet = null; o.tenu = false;
  if (a && b && b.t > a.t) v.subVectors(b.p, a.p).divideScalar((b.t - a.t) / 1000);
  // Appui bref sans mouvement : l'objet part tout droit. Sinon : vrai lancer ou simple dépôt.
  if (m.nouveau && performance.now() - m.debut < 250 && v.length() < 0.6) { viser(m); v.copy(rayon.ray.direction).multiplyScalar(REGLAGES.vitesseTir); }
  o.corps.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
  o.corps.setLinvel(v, true);
  o.corps.setAngvel(V(), true);
  o.liberer = performance.now() + 300;
}
function suivreMains(t) {
  for (const m of mains) {
    const actif = !!m.source && m.visee.visible;
    const pts = !actif ? [] : m.source.hand ? [articulation(m, 'middle-finger-metacarpal'), articulation(m, 'index-finger-tip')] : [positionMain(m)];
    m.contacts.forEach((c, i) => {
      const p = pts[i];
      if (!p) return c.setEnabled(false);
      if (!c.isEnabled()) { c.setEnabled(true); c.setTranslation(p, true); }
      c.setNextKinematicTranslation(p);
    });
    if (!actif) continue;
    const touche = viser(m);
    m.trait.scale.z = touche ? touche.distance : 0.2;
    if (m.objet) {
      const p = positionMain(m);
      m.trace.push({ p, t });
      while (m.trace.length > 2 && t - m.trace[0].t > 90) m.trace.shift();
      m.objet.corps.setNextKinematicTranslation(p);
    }
  }
}

// ---------- Panneau de réglages ----------
const toile = Object.assign(document.createElement('canvas'), { width: 1024, height: 420 }), g2 = toile.getContext('2d');
const texPanneau = new THREE.CanvasTexture(toile);
texPanneau.colorSpace = THREE.SRGBColorSpace;
const panneau = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.205), new THREE.MeshBasicMaterial({ map: texPanneau, transparent: true, depthTest: false }));
panneau.renderOrder = 100;
panneau.visible = false;
scene.add(panneau);
let message = '';
const boutons = [
  ...Object.keys(OBJETS).map((nom, i) => ({ x: 24 + i * 330, y: 24, l: 316, h: 130, texte: () => nom, actif: () => genre === nom, action: () => { genre = nom; } })),
  { x: 24, y: 170, l: 481, h: 130, texte: () => montrerScan ? 'Cacher le scan' : 'Voir le scan', actif: () => montrerScan, action: () => { montrerScan = !montrerScan; } },
  { x: 519, y: 170, l: 481, h: 130, texte: () => 'Tout effacer', actif: () => false, action: () => { [...objets].forEach(supprimer); } },
];
function dessinerPanneau() {
  g2.clearRect(0, 0, 1024, 420);
  g2.fillStyle = '#17130a'; g2.beginPath(); g2.roundRect(0, 0, 1024, 420, 40); g2.fill();
  g2.textAlign = 'center'; g2.textBaseline = 'middle';
  for (const b of boutons) {
    g2.fillStyle = b.actif() ? '#ffcf24' : '#453d2c'; g2.beginPath(); g2.roundRect(b.x, b.y, b.l, b.h, 26); g2.fill();
    g2.fillStyle = b.actif() ? '#17130a' : '#fff'; g2.font = '700 48px system-ui,sans-serif'; g2.fillText(b.texte(), b.x + b.l / 2, b.y + b.h / 2);
  }
  const s = [...surfaces.values()], n = s.filter(x => x.estPlan).length, v = s.filter(x => !x.estPlan && !x.global).length;
  g2.fillStyle = '#fff'; g2.font = '500 34px system-ui,sans-serif';
  g2.fillText(message || `${n} surfaces, ${v} meubles, relief complet : ${maillageGlobal ? 'oui' : 'non'}, profondeur : ${renderer.xr.hasDepthSensing() ? 'oui' : 'non'}`, 512, 360, 980);
  texPanneau.needsUpdate = true;
}
function cliquerPanneau(uv) {
  const x = uv.x * 1024, y = (1 - uv.y) * 420, b = boutons.find(b => x > b.x && x < b.x + b.l && y > b.y && y < b.y + b.h);
  if (b) { b.action(); dessinerPanneau(); }
}
function placerPanneau() {
  const p = V().setFromMatrixPosition(tete.matrixWorld), d = V(0, 0, -1).transformDirection(tete.matrixWorld).setY(0).normalize();
  const vers = panneau.position.clone().sub(p).setY(0);
  // Il ne revient devant toi que s'il est loin ou sorti du champ de vision.
  if (panneau.visible && vers.length() < 1.6 && vers.length() > 0.3 && vers.angleTo(d) < 1.2) return;
  panneau.visible = true;
  panneau.position.copy(p).addScaledVector(d.applyAxisAngle(V(0, 1, 0), 0.45), 0.8).y -= 0.3;
  panneau.lookAt(p);
}

// ---------- Session AR ----------
let debut = 0, scanDemande = false, dernier = 0, cumul = 0, profondeurVue = false, imagesLues = 0;
function boucle(t, frame) {
  if (!frame) return;
  const espace = renderer.xr.getReferenceSpace(), session = frame.session, vue = frame.getViewerPose(espace);
  if (!vue) return;
  tete.matrixWorld.fromArray(vue.transform.matrix); tete.matrixWorldInverse.copy(tete.matrixWorld).invert();
  debut ||= t;
  if (imagesLues++ % 10 === 0) lireLaPiece(frame, espace);
  if (profondeurVue !== renderer.xr.hasDepthSensing()) { profondeurVue = !profondeurVue; dessinerPanneau(); }
  if (!surfaces.size && t - debut > 5000 && !scanDemande) {
    scanDemande = true;
    const droits = session.enabledFeatures?.some(f => f === 'plane-detection' || f === 'mesh-detection') ?? true;
    message = droits ? 'Pièce inconnue : scanne-la puis relance la démo' : 'Autorise les « données spatiales » pour ce site';
    dessinerPanneau();
    if (droits) session.initiateRoomCapture?.().catch(e => console.warn('Scan refusé', e));
  } else if (surfaces.size && message) { message = ''; dessinerPanneau(); }
  placerPanneau();
  suivreMains(t);

  cumul = Math.min(cumul + (t - (dernier || t)) / 1000, 0.05);
  dernier = t;
  while (cumul >= PAS) {
    for (const o of objets) { const v = o.corps.linvel(); o.vitesse = Math.hypot(v.x, v.y, v.z); }
    monde.step(evenements);
    evenements.drainCollisionEvents((a, b, commence) => {
      if (commence) for (const o of [parCollider.get(a), parCollider.get(b)]) if (o && !o.tenu && o.vitesse > 0.5) son(o, o.vitesse);
    });
    cumul -= PAS;
  }
  for (const o of [...objets]) {
    const p = o.corps.translation();
    if (p.y < -3 || Math.hypot(p.x, p.z) > 14 || p.y > 12) { supprimer(o); continue; }
    o.mesh.position.copy(p); o.mesh.quaternion.copy(o.corps.rotation());
    if (o.liberer && t > o.liberer && !o.tenu) { o.collider.setCollisionGroups(G_OBJET); o.liberer = 0; }
  }
  // Le masque de profondeur de three n'écrit aucune couleur : sans ceci, WebGL refuse de le dessiner.
  const masque = renderer.xr.getDepthSensingMesh();
  if (masque) masque.material.colorWrite = false;
  renderer.render(scene, camera);
}

async function demarrer() {
  $('ar').disabled = true;
  try {
    audio ??= new AudioContext(); audio.resume();
    const base = { requiredFeatures: ['local-floor'], optionalFeatures: ['plane-detection', 'mesh-detection', 'hand-tracking'] };
    const profondeur = { ...base, optionalFeatures: [...base.optionalFeatures, 'depth-sensing'],
      depthSensing: { usagePreference: ['gpu-optimized'], dataFormatPreference: ['unsigned-short', 'float32', 'luminance-alpha'] } };
    const session = await navigator.xr.requestSession('immersive-ar', profondeur)
      .catch(e => { console.warn('Sans profondeur', e); return navigator.xr.requestSession('immersive-ar', base); });
    session.addEventListener('end', () => {
      renderer.setAnimationLoop(null); renderer.domElement.remove();
      [...objets].forEach(supprimer); [...surfaces.keys()].forEach(retirerSurface);
      debut = dernier = cumul = 0; scanDemande = panneau.visible = false; message = '';
      $('ar').disabled = false; etat('Session terminée.');
    });
    document.body.append(renderer.domElement);
    await renderer.xr.setSession(session);
    // Un recentrage déplace tout le repère : on repart d'une pièce vide.
    renderer.xr.getReferenceSpace().addEventListener('reset', () => { [...objets].forEach(supprimer); panneau.visible = false; });
    dessinerPanneau();
    renderer.setAnimationLoop(boucle);
    etat('');
  } catch (e) {
    $('ar').disabled = false;
    etat(`L'AR n'a pas démarré : ${e.name}, ${e.message}`);
  }
}
$('ar').onclick = demarrer;
$('ar').textContent = 'Entrer en AR';
const ok = await navigator.xr?.isSessionSupported('immersive-ar').catch(() => false);
$('ar').disabled = !ok;
etat(ok ? (sim ? 'Mode simulation prêt.' : 'Casque prêt. Accepte l\'accès aux données spatiales et aux mains.')
  : !isSecureContext ? 'Cette page doit être ouverte en HTTPS.'
  : 'Pas d\'AR ici. Ouvre ce lien dans le navigateur de ton Quest 3.');
if (sim) window.demo = { THREE, xrDevice, renderer, scene, objets, surfaces, mains, panneau, monde, OBJETS, tete, get genre() { return genre; }, get montrerScan() { return montrerScan; } };
