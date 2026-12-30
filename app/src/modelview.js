// The 3D view of the upload form (modelupload.js): the model that is being uploaded, what stands around it (the rack, or other models of the
// app), and its connectors.
// The model is turned and moved here with one matrix. Points go to modelfit.js in its own frame (mm, x right, y back, z up).
import * as THREE from 'three';
import { Preview3D } from './preview3d.js';
import { flatten, parseBytes, parseModel } from './library.js';
import { joiner } from './join.js';
import { PITCH, portSize, piecesOf, pieceBoxes } from './modelfit.js';

const DARK = 0x414042, RED = 0xe90c17, MM = 0.001;
const LOOKS = { angle: [0.75, 0.45, 1], front: [0, 0, 1], back: [0, 0, -1], top: [0, 1, 0.0001] };
/** The way a connector on this side looks, in the view's directions. */
const OUT = { front: new THREE.Vector3(0, 0, 1), back: new THREE.Vector3(0, 0, -1), top: new THREE.Vector3(0, 1, 0) };

/** A small word that always faces the viewer. */
function word(text, colour) {
  const c = document.createElement('canvas'), g = c.getContext('2d'), font = '700 34px Helvetica, Arial, sans-serif';
  g.font = font;
  c.width = Math.ceil(g.measureText(text).width) + 24; c.height = 52;
  g.fillStyle = colour; g.fillRect(0, 0, c.width, c.height);
  g.font = font; g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(text, 12, 27);
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, toneMapped: false }));
  s.scale.set(c.width / 52 * 0.013, 0.013, 1); s.renderOrder = 10;
  return s;
}

export class ModelView extends Preview3D {
  /** onpick({ x, y, z, face }): a click on the model, in mm. Set `behind` when the side that counts is the back, as on a HIL Connect card: then every look goes round to it. */
  constructor(adapter, onpick) {
    super(adapter);
    this.behind = false;
    this.model = new THREE.Group(); this.model.matrixAutoUpdate = false;
    this.guides = new THREE.Group(); this.marks = new THREE.Group(); this.others = new THREE.Group();
    this.scene.add(this.model, this.guides, this.marks, this.others);
    this.ray = new THREE.Raycaster();
    this.under = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.0005);     // hides the feet
    let down = null;
    this.el.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
    this.el.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;      // that was a turn, not a click
      const p = this.at(e); if (p) onpick(p);
    });
  }

  /** Take the bytes of a GLB. */
  async open(bytes) {
    const parts = joiner('Upload', flatten((await parseBytes(bytes)).scene)).drawParts();
    for (const o of [...this.model.children]) { o.geometry.dispose(); this.model.remove(o); }
    for (const p of parts) this.model.add(new THREE.Mesh(p.geometry, p.material));
    this.pieces = null;
    const raw = this.raw = [];
    for (const { geometry: g } of parts) { const P = g.attributes.position, I = g.index; for (let k = 0; k < I.count; k++) { const i = I.getX(k); raw.push(P.getX(i), P.getY(i), P.getZ(i)); } }
  }

  /** Put the model in its place. matrix: THREE.Matrix4, from the file to the app's metres. feet: are they shown? */
  place(matrix, feet = true) {
    this.model.matrix.copy(matrix); this.model.updateMatrixWorld(true);
    this.feet = feet;
    this.renderer.clippingPlanes = feet ? [] : [this.under];
    this.draw();
  }

  /** The pieces the model is made of, in their place: [{ lo, hi }] in mm. A click on a connector finds its middle with them (modelfit.js, snap). */
  boxes() { this.pieces ??= piecesOf(this.raw); return pieceBoxes(this.points(true), this.pieces); }

  /** Every corner of every triangle in its place, in mm. Without the feet, when they are left out. `all`: with them all the same. */
  points(all = false) {
    const m = this.model.matrix.elements, R = this.raw, out = new Float32Array(R.length);
    let n = 0;
    for (let i = 0; i < R.length; i += 9) {
      let top = -Infinity;
      for (let k = i; k < i + 9; k += 3) {
        const x = R[k], y = R[k + 1], z = R[k + 2], at = n + k - i;
        out[at] = (m[0] * x + m[4] * y + m[8] * z + m[12]) * 1000;
        out[at + 1] = -(m[2] * x + m[6] * y + m[10] * z + m[14]) * 1000;
        out[at + 2] = (m[1] * x + m[5] * y + m[9] * z + m[13]) * 1000;
        top = Math.max(top, out[at + 2]);
      }
      if (all || this.feet !== false || top > 0.5) n += 9;
    }
    return out.subarray(0, n);
  }

  /** The front rails and the rack units the device takes, the shelf it stands on, or the table top ('desk'). null: nothing. */
  guide(what) {
    for (const o of [...this.guides.children]) { o.geometry.dispose(); o.material.dispose(); this.guides.remove(o); }
    const box = (w, h, d, x, y, z, colour, opacity) => {
      const o = new THREE.Mesh(new THREE.BoxGeometry(w * MM, h * MM, d * MM), new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity, depthWrite: false, toneMapped: false }));
      o.position.set(x * MM, z * MM, -y * MM); this.guides.add(o);
    };
    if (what?.mount === 'ears') {
      const h = what.units * PITCH;
      for (const s of [-1, 1]) box(25, h + 90, 40, s * 237.5, 23, h / 2, DARK, 0.45);
      for (let u = 0; u <= what.units; u++) box(520, u % what.units ? 0.6 : 1.6, 1, 0, -1, u * PITCH, RED, u % what.units ? 0.35 : 0.9);
    } else if (what?.mount === 'desk') box(560, 2, 460, 0, 0, -1, DARK, 0.2);
    else if (what) box(440, 2, 400, 0, 200, -1, DARK, 0.35);
    this.draw();
  }

  /**
   * Other models of the app around it: [{ entry: its row in the model index, at: [x, y, z] in mm, turn: degrees round the upright axis, faint }].
   * faint: only a shadow of it, so the model that is being uploaded stays the one that counts. The last call wins.
   */
  async around(list) {
    const sig = JSON.stringify(list.map((o) => [o.entry.id, o.at, o.turn, o.faint]));
    if (this.aroundSig === sig) return;
    this.aroundSig = sig;
    const got = await Promise.all(list.map(async (o) => ({ ...o, scene: (await parseModel(this.adapter, o.entry)).scene })));
    if (this.aroundSig !== sig) return;
    this._clearAround();
    for (const { scene, at, turn = 0, faint } of got) {
      const g = new THREE.Group();
      for (const m of flatten(scene)) {
        const o = new THREE.Mesh(m.geometry, faint ? new THREE.MeshStandardMaterial({ color: 0x8c9199, transparent: true, opacity: 0.32, depthWrite: false, roughness: 0.8 }) : m.material);
        o.userData.own = !!faint; o.matrixAutoUpdate = false; o.matrix.copy(m.matrix); g.add(o);
      }
      g.position.set(at[0] * MM, at[2] * MM, -at[1] * MM); g.rotation.y = THREE.MathUtils.degToRad(turn);
      this.others.add(g);
    }
    this.draw();
  }
  _clearAround() { this.others.traverse((o) => { if (o.userData.own) o.material.dispose(); }); this.others.clear(); }       // the shapes belong to the app's models and stay

  /** The connectors: [{ name, text, x, y, z, face, on, size? }]. on: the one that is being placed. size: [width, out, height], when it is not one of modelfit.js. */
  mark(list) {
    for (const o of [...this.marks.children]) { o.geometry?.dispose(); o.material.map?.dispose(); o.material.dispose(); this.marks.remove(o); }
    for (const p of list) {
      const [w, d, h] = p.size ?? portSize(p.name), out = OUT[p.face], colour = p.on ? RED : DARK, up = p.face === 'top', at = new THREE.Vector3(p.x, p.z, -p.y).multiplyScalar(MM);
      const o = new THREE.Mesh(new THREE.BoxGeometry(w * MM, (up ? d : h) * MM, (up ? h : d) * MM), new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.55, toneMapped: false }));
      o.position.copy(at).addScaledVector(out, d / 2 * MM);
      const t = word(p.text, p.on ? '#e90c17' : '#414042');
      t.position.copy(at).addScaledVector(out, 12 * MM);
      if (up) t.position.z -= (h / 2 + 8) * MM; else t.position.y += (h / 2 + 9) * MM;
      if (list.length > 12) t.scale.multiplyScalar(0.6);      // many small ones close together
      this.marks.add(o, t);
    }
    this.draw();
  }

  /** Look at the model from 'angle', 'front', 'back' or 'top'. `wide`: with what stands around it. */
  look(side, wide = false) {
    const flip = this.behind && side !== 'top', box = new THREE.Box3().setFromObject(this.model);
    if (wide && this.others.children.length) box.expandByObject(this.others);
    const ball = box.getBoundingSphere(new THREE.Sphere()), size = box.getSize(new THREE.Vector3()), half = THREE.MathUtils.degToRad(this.camera.fov / 2);
    // straight from the front or the back it fills the view, so a click on a connector is exact
    const away = side === 'angle' ? ball.radius / Math.sin(half) * 1.1 / Math.min(1, this.camera.aspect) 
      : Math.max(size.x / this.camera.aspect, side === 'top' ? size.z : size.y) / 2 / Math.tan(half) * 1.12 + (side === 'top' ? size.y : size.z) / 2;
    this.others.visible = side !== 'back' || this.behind;                    // from the back they would stand in front of the model
    this.controls.target.copy(ball.center);
    this.controls.minDistance = ball.radius * 0.3; this.controls.maxDistance = away * 3;
    this.lamps.rotation.y = (side === 'back') !== flip ? Math.PI : 0;
    this.camera.near = ball.radius / 100; this.camera.far = away * 10; this.camera.updateProjectionMatrix();
    this.camera.position.copy(ball.center).addScaledVector(new THREE.Vector3(...LOOKS[side]).multiply(flip ? new THREE.Vector3(-1, 1, -1) : new THREE.Vector3(1, 1, 1)).normalize(), away);
    this.controls.update();
    this.draw();
  }

  /**
   * The place on the model under the pointer. A connector is often a hole: the outermost point close by counts, because there the plug sits.
   * this.face: the side the connector has to be on ('front', 'back', 'top'). Without one it is the side the camera is on.
   */
  at(e) {
    const r = this.el.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), this.camera);
    const shown = (h) => this.feet !== false || h.point.y > -0.0005, hit = this.ray.intersectObject(this.model, true).find(shown);
    if (!hit) return null;
    const face = this.face ?? (this.camera.position.z > hit.point.z ? 'front' : 'back'), out = OUT[face], up = face === 'top', dir = out.clone().negate(), far = hit.point.clone().addScaledVector(out, 0.03);
    let most = hit.point.dot(out);
    for (let i = -2; i <= 2; i++) for (let k = -1; k <= 1; k++) {
      this.ray.set(far.clone().add(up ? new THREE.Vector3(i * 0.002, 0, k * 0.003) : new THREE.Vector3(i * 0.004, k * 0.005, 0)), dir);
      const near = this.ray.intersectObject(this.model, true)[0];
      if (near) most = Math.max(most, near.point.dot(out));
    }
    const at = hit.point.clone().addScaledVector(out, most - hit.point.dot(out));
    return { x: at.x * 1000, y: -at.z * 1000, z: at.y * 1000, face };
  }

  /** The small picture for the lists, as base64 WebP. */
  picture() {
    const { width, height } = this.renderer.domElement, ratio = this.renderer.getPixelRatio();
    this.renderer.setPixelRatio(1); this.renderer.setSize(480, 320, false);
    this.camera.aspect = 1.5; this.camera.updateProjectionMatrix();
    this.look('angle');
    this.guides.visible = this.marks.visible = this.others.visible = false;
    this.draw();
    const url = this.el.toDataURL('image/webp', 0.85);
    this.guides.visible = this.marks.visible = this.others.visible = true;
    this.renderer.setPixelRatio(ratio); this.renderer.setSize(width / ratio, height / ratio, false);
    this.fit();
    if (!url.startsWith('data:image/webp')) throw new Error('This browser cannot make the small picture. Use Chrome, Edge or Firefox.');
    return url.slice(url.indexOf(',') + 1);
  }

  close() { this._clearAround(); this.renderer.dispose(); this.renderer.forceContextLoss(); }
}
