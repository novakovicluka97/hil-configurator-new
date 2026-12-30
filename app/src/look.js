// How the materials of the models answer the light.
// The models come from CAD with plain values. Here each kind of surface gets its shine, once, when a model is loaded:
//   glass        almost mirror-smooth, so the door shows the studio lights as clean streaks
//   bare metal   a little smoother than CAD says, with stronger reflections
//   paint, plastic  a soft sheen
// The reflections come from the studio light of the view (viewer.js hands it over with setStudio).
let studio = null;
/** What is not selected steps back into the shade: its colours are multiplied with this. The units (assembly.js) and the cables (cabledraw.js) use the same. */
export const SHADE = 0.3;
const done = new WeakSet();

export function setStudio(texture) { studio = texture; }

/** Tune one material of a model. Safe to call again for the same material. */
export function tune(m) {
  if (!m?.isMeshStandardMaterial || done.has(m)) return;
  done.add(m);
  let shine = null;
  if (m.transparent && !m.map) { m.roughness = 0.07; m.metalness = 0; shine = 1.5; }             // glass
  else if (m.map && m.metalness < 0.5) return;                                              // printed panels and artwork stay as they are
  else if (m.metalness >= 0.5) { m.roughness = Math.min(m.roughness, 0.36); shine = 0.85; }      // bare metal
  else { m.roughness = Math.min(m.roughness, 0.48); shine = 0.6; }                                // paint, plastic
  if (studio) { m.envMap = studio; m.envMapIntensity = shine; }
}
