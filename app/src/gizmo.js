// View cube drawn in a corner of the main canvas. It turns with the camera;
// clicking a face snaps the view to front, back, left, right or top.
import * as THREE from 'three';
import { redraw } from './redraw.js';
import { FONT } from './textures.js';

// BoxGeometry face order: +x, -x, +y, -y, +z, -z. The rack's front faces +z.
const FACES = ['right', 'left', 'top', 'bottom', 'front', 'back'];

export class ViewCube {
  constructor(renderer, el, onPick) {
    this.renderer = renderer;
    this.el = el;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1.05, 1.05, 1.05, -1.05, 0.1, 10);
    this.canvases = FACES.map(() => document.createElement('canvas'));
    this.materials = this.canvases.map(c => {
      c.width = c.height = 128;
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      return new THREE.MeshBasicMaterial({ map: t, toneMapped: false });
    });
    this.cube = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.15, 1.15), this.materials);
    this.scene.add(this.cube);
    this.hover = -1;
    this.colors = { face: '#ffffff', ink: '#414042', edge: '#d6d6d6', hot: '#414042', hotInk: '#ffffff' };
    this.ray = new THREE.Raycaster();
    const ndc = (e) => {
      const r = el.getBoundingClientRect();
      return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    };
    const faceAt = (e) => {
      this.ray.setFromCamera(ndc(e), this.camera);
      const hit = this.ray.intersectObject(this.cube)[0];
      return hit ? hit.face.materialIndex : -1;
    };
    el.addEventListener('pointermove', e => { const f = faceAt(e); if (f !== this.hover) { this.hover = f; this.paint(); } });
    el.addEventListener('pointerleave', () => { this.hover = -1; this.paint(); });
    el.addEventListener('click', e => { const f = faceAt(e); if (f >= 0 && FACES[f] !== 'bottom') onPick(FACES[f]); });
    this.paint();
  }

  setColors(c) { Object.assign(this.colors, c); this.paint(); }

  paint() {
    FACES.forEach((name, i) => {
      const c = this.canvases[i], g = c.getContext('2d'), hot = i === this.hover && name !== 'bottom';
      g.fillStyle = hot ? this.colors.hot : this.colors.face; g.fillRect(0, 0, 128, 128);
      g.strokeStyle = this.colors.edge; g.lineWidth = 6; g.strokeRect(3, 3, 122, 122);
      g.fillStyle = hot ? this.colors.hotInk : this.colors.ink;
      g.font = `700 ${name.length > 5 ? 22 : 26}px ${FONT}`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(name.toUpperCase(), 64, 66);
      this.materials[i].map.needsUpdate = true;
    });
    redraw();
  }

  /** Render into the element's rectangle (CSS pixels relative to the canvas). */
  render(mainCamera, target, canvasRect) {
    const r = this.el.getBoundingClientRect();
    const x = r.left - canvasRect.left, yTop = r.top - canvasRect.top;
    const y = canvasRect.height - yTop - r.height;
    const dir = mainCamera.position.clone().sub(target).normalize();
    this.camera.position.copy(dir.multiplyScalar(4));
    this.camera.up.copy(mainCamera.up);
    this.camera.lookAt(0, 0, 0);
    const R = this.renderer;
    R.setScissorTest(true);
    R.setScissor(x, y, r.width, r.height);
    R.setViewport(x, y, r.width, r.height);
    R.clearDepth();
    R.render(this.scene, this.camera);
    R.setScissorTest(false);
    R.setViewport(0, 0, canvasRect.width, canvasRect.height);
  }
}
