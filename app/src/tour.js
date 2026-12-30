// The first-visit guides: each step lights up one control and says what it does. One guide per mode
// (rack, desk, HIL Connect); each starts by itself the first time its mode is opened.
// Uses driver.js (MIT), loaded only when a guide runs. The rest of the page is dimmed and blurred.
// The lit-up control stays usable, so the visitor can try what the step says. Only the X closes a guide.
const VER = '1.14.0', CDN = `https://cdn.jsdelivr.net/npm/driver.js@${VER}/dist/`;
const SEEN = (name) => `hil-visualizer.guide-seen${name === 'rack' ? '' : '.' + name}`;
const PHONE = matchMedia('(max-width:760px)');

// [control, title, text, side on a wide screen, options]. look: only shown, not usable (it would leave the guide).
// corner: the control fills the screen, so the text sits in its corner. phone: a smaller control to light up on a phone.
const GUIDES = {
  rack: [
    [null, 'Welcome', 'Build your HIL test bench in 3D and ask for a quote. This guide shows you how, in 9 short steps.'],
    ['#view', 'The 3D view', 'Try it now: drag to turn the rack, scroll or pinch to zoom. Click a device or a cable to select it. The View button shows or hides the doors, the desk and the sizes.', 'over', { corner: true }],
    ['#cube', 'View cube', 'Click a side of the cube to look from the front, the back, a side or the top.', 'left'],
    ['#mode', 'Rack, Desk or HIL Connect', 'Pick what you build: a full rack, a small setup on a desk, or a HIL Connect with your own mix of cards.', 'left'],
    ['#tour-rack', 'Your rack', 'Give it a name, open a ready-made rack to start from, and choose its size. The small buttons undo, redo, empty the rack, save it, and copy a link to it.', 'left'],
    ['#tour-add', 'Add a product', 'Search or filter the list. Click the + next to a product, or drag it onto the rack. Try it now.', 'left'],
    ['#tour-map', '2D view', 'Click a unit to select it. Drag it to move it, or use the small buttons that appear on it in the 3D view.', 'left'],
    ['#tour-cables', 'Cables', 'A new unit connects itself to the nearest HIL device. To change that, select a unit and click its cable button, then pick a green unit. The ✕ takes a cable off.', 'left'],
    ['#rfq', 'Request a Quote', 'Done building? This button sends the setup to Typhoon HIL®. You also get a PDF with pictures and the parts list.', 'top', { look: true }],
  ],
  desk: [
    ['#view', 'Your desk setup', 'A small setup on a lab desk. Drag to turn it, scroll or pinch to zoom.', 'over', { corner: true }],
    ['#tour-desk-hil', 'Your desk', 'Give it a name, pick the HIL device and how many you need. The small buttons undo, redo, empty the desk, save it, and copy a link to it.', 'left'],
    ['#desk-map', '2D view', 'The same stack from the side. Click a + to see which boards fit there. Then add a controller the same way. You can use a board as often as there is room.', 'left'],
    ['#desk-parts-slot', 'Parts list', 'Everything on the desk that is part of your setup. It follows every change.', 'left'],
    ['#rfq', 'Request a Quote', 'Done? This button sends the setup to Typhoon HIL®.', 'top', { look: true }],
  ],
  hilconnect: [
    ['#view', 'Your HIL Connect', 'You see it from behind, where the cards go in. Drag to turn it.', 'over', { corner: true }],
    ['#hc-presets', 'Start from', 'Begin with a ready mix of cards, or with an empty one.', 'left'],
    ['#hc-slots', 'Slots', 'Pick the slot you want to fill or change.', 'left'],
    ['#hc-picker', 'Cards', 'Then pick the card for that slot. The dark one is in the slot now.', 'left'],
    ['#hc-meter', 'Channels', 'Shows how many HIL channels your cards use, and the limit.', 'left'],
    ['#tour-hc-done', 'Save it or use it', 'Give it a name and save it for later, or add it to your rack straight away.', 'left', { look: true }],
  ],
};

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

/** Phone: the text is a sheet at the bottom of the screen, so the lit-up control goes to the top of it. */
function toTop(el) {
  if (!el || el.id === 'driver-dummy-element') return;
  const y = el.closest('.stage') ? 0 : el.getBoundingClientRect().top + scrollY - 14;
  scrollTo({ top: Math.max(0, y) });
}
/** Phone: spare room under the page while the guide runs. Without it a control at the very end cannot scroll up from under the text. */
function spareRoom(on) { const p = document.querySelector('.panel'); if (p) p.style.paddingBottom = on ? '80vh' : ''; }
const touchWords = (t) => t.replace('scroll or pinch', 'pinch').replace(/Click/g, 'Tap').replace(/click/g, 'tap');

let open = false;
/**
 * Run the guide of one mode. `ensure` puts the page back in that mode; it runs before the
 * guide starts and before every step, because a step may let the visitor switch modes.
 */
export async function startGuide(name, ensure = null) {
  const list = GUIDES[name];
  if (open || !list) return;
  open = true;
  try {
    const driver = await load();
    await ensure?.();
    const PAD = 6, unblur = blurAround(PAD), phone = PHONE.matches;
    const steps = list.map(([element, title, description, side, o = {}]) => ({
      ...(element ? { element: (phone && o.phone) || element } : {}),
      disableActiveInteraction: !!o.look,
      ...(phone ? { scrollIntoView: false } : {}),          // on a phone the guide scrolls by itself, see toTop
      popover: { title, description: phone ? touchWords(description) : description, ...(side ? { side, align: 'center' } : {}), popoverClass: `hil-tour${o.corner ? ' hil-tour-corner' : ''}` },
    }));
    const d = driver({
      steps, showProgress: true, progressText: '{{current}} of {{total}}', stagePadding: PAD, stageRadius: 0,
      overlayColor: '#000000', overlayOpacity: 0.45, popoverClass: 'hil-tour',
      overlayClickBehavior: 'none', allowKeyboardControl: false,          // only the X closes the guide
      nextBtnText: 'Next', prevBtnText: 'Back', doneBtnText: list.length > 6 ? 'Start building' : 'Got it',
      onHighlightStarted: (el) => { if (phone) toTop(el); },
      onNextClick: async () => { await ensure?.(); d.moveNext(); },
      onPrevClick: async () => { await ensure?.(); d.movePrevious(); },
      onDestroyed: () => {
        open = false; unblur(); spareRoom(false);
        document.querySelector('.panel')?.scrollTo({ top: 0 });
        if (phone) scrollTo({ top: 0 });
        try { localStorage.setItem(SEEN(name), '1'); } catch {}
      },
    });
    if (phone) spareRoom(true);
    d.drive();
  } catch (e) { open = false; spareRoom(false); console.warn('The guide could not start:', e); }
}

/** First time in this mode: its guide starts by itself. Afterwards only from the "Guide" button. */
export function firstVisit(name) { try { return localStorage.getItem(SEEN(name)) !== '1'; } catch { return false; } }
