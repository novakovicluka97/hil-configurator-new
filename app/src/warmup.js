// Gets the graphics chip ready while the page still waits for its files.
// Every kind of surface needs a drawing program, and the chip needs a while to build one. What a program looks like
// depends only on the kind of surface (picture on it or not, see-through or not, one side or two...), not on the model.
// So the kinds of the first scene are asked for at the very start, on tiny stand-ins, and the chip builds them side by
// side in the background. When the models are in, their programs are there too.
// A kind that is missing here breaks nothing: it is built with the first picture, as before, only later. A new kind of
// surface in the rack, its cables or its dimensions can be added to the list below.
import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

/**
 * Ask for the drawing programs of the first scene. Does not wait.
 * -> f() for when the real things are drawn: throws the stand-ins away and says which programs were not asked for here. */
export function warmUp({ renderer, scene, camera, cube }) {
  const group = new THREE.Group(), shape = new THREE.PlaneGeometry(1, 1), picture = new THREE.Texture(), BOTH = THREE.DoubleSide;
  shape.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
  const once = (m) => group.add(new THREE.Mesh(shape, m));
  const many = (m) => { const i = new THREE.InstancedMesh(shape, m, 1); i.setColorAt(0, new THREE.Color()); group.add(i); };       // the units of a rack (assembly.js)
  const solid = (o) => new THREE.MeshStandardMaterial(o), flat = (o) => new THREE.MeshBasicMaterial({ toneMapped: false, ...o });
  const glass = { transparent: true };

  for (const o of [{}, { vertexColors: true }, { vertexColors: true, side: BOTH }, { map: picture }, { map: picture, ...glass }, { ...glass }, { ...glass, side: BOTH },
    { emissiveMap: picture, map: picture }]) once(solid(o));                                                                       // the rack, the cables, the desk
  for (const o of [{ vertexColors: true }, { vertexColors: true, side: BOTH }, { map: picture, ...glass }, { map: picture, ...glass, side: BOTH }, { map: picture, side: BOTH }]) many(solid(o));
  for (const o of [glass, { map: picture, ...glass }, { side: BOTH }, { vertexColors: true, side: THREE.BackSide, fog: false }]) once(flat(o));      // boxes, texts, arrow heads, the backdrop
  once(new THREE.MeshBasicMaterial({ map: picture, ...glass }));                                                                   // soft floor shadows
  group.add(new THREE.LineSegments(shape, new THREE.LineBasicMaterial({ toneMapped: false })), new LineSegments2(undefined, new LineMaterial({ toneMapped: false })),
    new THREE.Sprite(new THREE.SpriteMaterial({ map: picture, ...glass, toneMapped: false })));
  renderer.compile(group, camera, scene);
  renderer.compile(cube.scene, cube.camera);

  // the shadow picture has programs of its own. They are drawn onto a picture instead of the screen, and without fog,
  // which counts as another kind
  const shadows = new THREE.Group(), all = [group, shadows], target = new THREE.WebGLRenderTarget(1, 1), { fog } = scene;
  const depth = (side) => new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side });
  for (const side of [THREE.BackSide, BOTH]) {
    shadows.add(new THREE.Mesh(shape, depth(side)));
    const i = new THREE.InstancedMesh(shape, depth(side), 1);
    i.setColorAt(0, new THREE.Color());
    shadows.add(i);
  }
  renderer.setRenderTarget(target);
  scene.fog = null;
  renderer.compile(shadows, camera, scene);
  scene.fog = fog;
  renderer.setRenderTarget(null);
  const asked = Math.max(...renderer.info.programs.map((p) => p.id));
  return () => { const late = renderer.info.programs.filter((p) => p.id > asked).map((p) => p.name || p.type); for (const g of all) g.traverse((o) => { o.material?.dispose(); if (o.isInstancedMesh) o.dispose(); }); shape.dispose(); target.dispose(); return late; };
}

/** Hand the pictures of a parsed model to the graphics chip now, not all at once with the first picture. */
export function sendPictures(renderer, model) {
  model.traverse((o) => { for (const m of o.isMesh ? [o.material].flat() : []) for (const k of ['map', 'metalnessMap', 'roughnessMap', 'normalMap', 'emissiveMap']) if (m[k]) renderer.initTexture(m[k]); });
}
