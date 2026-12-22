// The first-visit guide: ten steps, each one lights up one control and says what it does.
// Uses driver.js (MIT), loaded only when the guide runs. The rest of the page is dimmed and blurred.
const VER = '1.14.0', CDN = `https://cdn.jsdelivr.net/npm/driver.js@${VER}/dist/`;
const SEEN = 'hil-visualizer.guide-seen';

const STEPS = [
  [null, 'Welcome', 'Build your HIL test bench in 3D and ask for a quote. This guide shows you how, in 10 short steps.'],
  ['#view', 'The 3D view', 'Drag to turn the rack. Scroll to zoom. Right-drag to move the picture. Click a device or a cable to select it.', 'over'],
  ['#cube', 'View cube', 'Click a side of the cube to look from the front, the back, a side or the top.', 'left'],
  ['#mode', 'Rack, Desk or HIL Connect', 'Pick what you build: a full rack, a small setup on a desk, or your own HIL Connect.', 'left'],
  ['#tour-add', 'Add a product', 'Search or filter the list. Click a product, then choose a free place for it in the rack.', 'left'],
  ['#ed-custom-hc', 'Custom HIL Connect', 'Need your own mix of cards? Build a HIL Connect slot by slot, then add it to the rack.', 'left'],
  ['#tour-map', 'Your rack, top to bottom', 'Click a unit to select it. Then move it up or down, set it up, or remove it.', 'left'],
  ['#cab-routing', 'Cables', 'Cables are drawn for you. Here you choose how they run. The cable products you need are listed below.', 'left'],
  ['#tour-rack', 'Start over, examples, save', 'Undo a step, load an example rack, or save your rack. Rack height and door are just below.', 'left'],
  ['#rfq', 'Request a Quote', 'Done building? Send the setup to Typhoon HIL. You also get a PDF with pictures and the parts list.', 'top'],
];

let loading = null;
function load() {
  loading ??= (async () => {
    const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: CDN + 'driver.css' });
    const styled = new Promise((ok, no) => { css.onload = ok; css.onerror = () => no(new Error('guide style did not load')); });
    document.head.append(css);
    const [mod] = await Promise.all([import(CDN + 'driver.js.mjs'), styled]);
    return mod.driver;
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

/** Four blurred panes around the lit-up control; they follow it while the guide runs. */
function blurAround(pad) {
  const panes = [0, 1, 2, 3].map(() => Object.assign(document.createElement('div'), { className: 'tour-blur' }));
  document.body.append(...panes);
  let run = true;
  const place = () => {
    if (!run) return;
    const r = document.querySelector('.driver-active-element')?.getBoundingClientRect() ?? { left: 0, top: 0, right: 0, bottom: 0 };
    const W = innerWidth, H = innerHeight;
    const l = Math.max(0, r.left - pad), t = Math.max(0, r.top - pad), rt = Math.min(W, r.right + pad), b = Math.min(H, r.bottom + pad);
    const box = [[0, 0, W, t], [0, b, W, H - b], [0, t, l, b - t], [rt, t, W - rt, b - t]];
    panes.forEach((p, i) => { const [x, y, w, h] = box[i]; p.style.cssText = `left:${x}px;top:${y}px;width:${Math.max(0, w)}px;height:${Math.max(0, h)}px`; });
    requestAnimationFrame(place);
  };
  place();
  return () => { run = false; panes.forEach(p => p.remove()); };
}

let open = false;
/** Run the guide. `before` puts the page in the state the steps describe (rack mode). */
export async function startGuide(before) {
  if (open) return;
  open = true;
  try {
    const driver = await load();
    await before?.();
    const PAD = 6, unblur = blurAround(PAD);
    driver({
      showProgress: true, progressText: '{{current}} of {{total}}', stagePadding: PAD, stageRadius: 4,
      overlayColor: '#14161a', overlayOpacity: 0.45, popoverClass: 'hil-tour', disableActiveInteraction: true,
      nextBtnText: 'Next', prevBtnText: 'Back', doneBtnText: 'Start building',
      steps: STEPS.map(([element, title, description, side]) => ({ ...(element ? { element } : {}), popover: { title, description, ...(side ? { side, align: 'center' } : {}) } })),
      onDestroyed: () => { open = false; unblur(); document.querySelector('.panel')?.scrollTo({ top: 0 }); try { localStorage.setItem(SEEN, '1'); } catch {} },
    }).drive();
  } catch (e) { open = false; console.warn('The guide could not start:', e); }
}

/** First visit: the guide starts by itself. Afterwards only from the "Guide" button. */
export function firstVisit() { try { return localStorage.getItem(SEEN) !== '1'; } catch { return false; } }
