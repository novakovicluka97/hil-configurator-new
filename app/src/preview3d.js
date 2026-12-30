// A small 3D view of one product for the admin panel: drag to turn it, scroll to come closer.
// It draws only when something changed, and one view is shared by the whole panel.
// Loaded on demand (admin.js), so neither the visitors' page nor the admin sign-in waits for it.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { parseModel, flatten, resize } from './library.js';
import { stretch } from './racks.js';
import { rackBox } from './assembly.js';
import { firstLook } from './thumbs.js';

export class Preview3D {
  constructor(adapter) {
    this.adapter = adapter;
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NeutralToneMapping;
    this.el = r.domElement;
    this.scene = new THREE.Scene();
    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
    this.scene.environmentIntensity = 0.8;
    const key = new THREE.DirectionalLight(0xffffff, 1.5); key.position.set(2, 3, 4);
    const fill = new THREE.DirectionalLight(0xffffff, 0.5); fill.position.set(-3, 1, 2);
    this.lamps = new THREE.Group(); this.lamps.add(key, fill);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f96, 0.7), this.lamps);
    this.camera = new THREE.PerspectiveCamera(26, 1.5, 0.005, 50);
    this.controls = new OrbitControls(this.camera, this.el);
    this.controls.enablePan = false;
    this.controls.addEventListener('change', () => this.draw());
    new ResizeObserver(() => this.fit()).observe(this.el);
    this.token = 0;
  }

  fit() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.draw();
  }

  draw() { this.renderer.render(this.scene, this.camera); }

  /** Show a model (`entry`: its row in packed/models.index.json) or a plain rack box ({ units, hex, name, depth }). `size`: a rack at another size than its model's (`desc`: of the model as it lies in the file). */
  async show({ entry, box, size, desc }) {
    const mine = ++this.token;
    let obj;
    if (box) {
      const b = rackBox({ units: box.units, pitch: 44.45, z0: 0, depth: box.depth, colour: box.hex }, box.name, this.renderer);
      obj = new THREE.Group();
      obj.add(b.body, b.plate, b.label);
    } else {
      obj = (await parseModel(this.adapter, entry)).scene;
      const f = size ? stretch(desc, size) : null;
      if (f) {
        const parts = resize(flatten(obj), f, desc);
        obj = new THREE.Group();
        for (const m of parts) obj.add(new THREE.Mesh(m.geometry, m.material));
        obj.userData.own = true;                     // made for this view: thrown away with it
      }
    }
    if (mine !== this.token) return;                 // another product was picked meanwhile
    if (this.shown) { this.scene.remove(this.shown); if (this.shown.userData.own) this.shown.traverse((o) => o.geometry?.dispose()); }
    this.scene.add(this.shown = obj);
    const ball = new THREE.Box3().setFromObject(obj).getBoundingSphere(new THREE.Sphere());
    const away = ball.radius / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2));
    this.controls.target.copy(ball.center);
    this.controls.minDistance = ball.radius * 0.8;
    this.controls.maxDistance = away * 2.5;
    const look = firstLook(entry?.kind);
    this.lamps.rotation.y = look.turn;
    this.camera.position.copy(ball.center).addScaledVector(new THREE.Vector3(...look.from).normalize(), away);
    this.controls.update();
    this.fit();
  }
}
