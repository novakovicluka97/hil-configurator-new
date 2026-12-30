// Small ready-made pictures of the products (drawn by scripts/render.mjs into packed/thumbs/).
// packed/renders.json lists the ones that exist.

/** The picture name of something the rack list offers (`cand`: the item it would add), or of a model. */
export function thumbId(cand) {
  // a model's own picture gets "m-" in front: a product and its model may differ only in upper and lower case (hil606, HIL606)
  const id = typeof cand === 'string' ? `m-${cand}` : cand.carries ? `${cand.product}+${cand.carries}` : cand.product;
  return id.replace(/[^A-Za-z0-9+_.-]/g, '-');
}

/**
 * The side a product is shown from at first (x right, y up, z front), for the still pictures and the 3D view alike.
 * A HIL Connect card has its plate and connectors at the back of the HIL Connect. From the front it is only a bare board.
 * `turn`: how far the lamps go round with the camera, so the side that is shown is also the lit one.
 */
export const firstLook = (kind) => (kind === 'card' ? { from: [-0.75, 0.3, -1], turn: Math.PI } : { from: [0.85, 0.5, 1], turn: 0 });

let have = null;
/** Load the list of pictures once. Without it (never drawn yet) there are simply no pictures. */
export async function loadThumbs(adapter) {
  try { have = new Set((await adapter.loadJSON('packed/renders.json')).thumbs); } catch { have = new Set(); }
  thumbUrl.adapter = adapter;
}

/** Address of the picture, or null when there is none. */
export function thumbUrl(cand) {
  const own = thumbUrl.adapter?.pictureOf?.(typeof cand === 'string' ? cand : cand.carries ?? cand.product);      // of an uploaded model
  if (own) return own;
  const id = thumbId(cand);
  return have?.has(id) ? thumbUrl.adapter.assetURL(`packed/thumbs/${id}.webp`) : null;
}
