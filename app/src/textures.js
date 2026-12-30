// Text the app draws itself (testbed name on the door, HIL Connect front text,
// the scale label) as canvas textures on flat planes.
import * as THREE from 'three';
import { redraw } from './redraw.js';

/** The page's typeface for text drawn on canvases: the same list as --sans in index.html. */
export const FONT = '"Helvetica Neue LT Pro","Helvetica Neue LT Std","Helvetica Neue",Helvetica,Arial,sans-serif';

function canvasTexture(canvas, renderer) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = renderer ? renderer.capabilities.getMaxAnisotropy() : 4;
  return t;
}

/** Plane of w x h metres facing +Z with a canvas drawn at `ppm` pixels per metre. */
export function textPlane(w, h, ppm, draw, renderer) {
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.round(w * ppm));
  c.height = Math.max(2, Math.round(h * ppm));
  const ctx = c.getContext('2d');
  draw(ctx, c.width, c.height);
  const mat = new THREE.MeshBasicMaterial({ map: canvasTexture(c, renderer), transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, toneMapped: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  mesh.userData.redraw = (fn = draw) => { ctx.clearRect(0, 0, c.width, c.height); fn(ctx, c.width, c.height); mat.map.needsUpdate = true; redraw(); };
  return mesh;
}

/** Testbed name on the door frame: white, reading bottom to top, "Typhoon HIL" bold. */
export function drawDoorText(text) {
  return (ctx, W, H) => {
    const m = /^(Typhoon HIL)\s*(.*)$/i.exec(text);
    const bold = m ? m[1] : '', rest = m ? m[2] : text;
    ctx.save();
    ctx.translate(0, H);
    ctx.rotate(-Math.PI / 2);                 // x now runs up the door, y across it
    const len = H * 0.97, thick = W;
    let size = thick * 0.88;                  // cap height ~ 0.63 of the stile width, as door_text.png
    const measure = s => {
      ctx.font = `700 ${s}px ${FONT}`; const a = bold ? ctx.measureText(bold + ' ').width : 0;
      ctx.font = `500 ${s}px ${FONT}`; return a + ctx.measureText(rest).width;
    };
    // measured once: the width grows with the size, and measuring large letters over and over is slow
    for (const wide = measure(100) / 100; wide * size > len && size > 4;) size *= 0.95;
    const base = thick / 2 + size * 0.35;
    ctx.fillStyle = '#ffffff';
    let x = H * 0.015;
    if (bold) { ctx.font = `700 ${size}px ${FONT}`; ctx.fillText(bold, x, base); x += ctx.measureText(bold + ' ').width; }
    ctx.font = `500 ${size}px ${FONT}`;
    ctx.fillText(rest, x, base);
    ctx.restore();
  };
}

/** HIL Connect front text: grey, left-aligned on its baseline. */
export function drawFrontText(text, capPx, basePx) {
  return (ctx) => {
    ctx.font = `700 ${capPx / 0.7}px ${FONT}`;
    ctx.fillStyle = '#414042';
    ctx.fillText(text, 0, basePx);
  };
}

export function drawLabel(text, color) {
  return (ctx, W, H) => {
    let px = H * 0.62;
    ctx.font = `700 ${px}px ${FONT}`;
    const w = ctx.measureText(text).width;
    if (w > W) { px *= W / w; ctx.font = `700 ${px}px ${FONT}`; }   // shrink to fit
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 0, H / 2);
  };
}
