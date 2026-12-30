// What can start before the server has answered.
// main.js imports this file first, so it runs before the rest of the app's code. It needs nothing from the server:
//   - the 3D view is set up (drawing surface, light)
//   - the graphics chip starts on its drawing programs (warmup.js)
//   - the models of the sample rack are unpacked. The page asked for their files at once (see scripts/pack.mjs),
//     so by the time the catalogue is ready they are too.
import { PACK } from './pack.js';
import { Viewer } from './viewer.js';
import { parseModel } from './library.js';
import { warmUp, sendPictures } from './warmup.js';
import { createArtifactAdapter } from './adapters/artifact.js';

export let viewer = null, error = null;
/** Called once the first picture is drawn. */
export let cooled = () => [];
try {
  viewer = new Viewer(document.querySelector('#view'), document.querySelector('#cube'));
  viewer.hold();             // until start() in main.js has the first scene ready
  viewer.setBackground(getComputedStyle(document.documentElement).getPropertyValue('--scene-bg').trim() || '#e6e7e8');
  cooled = warmUp(viewer);
  if (PACK?.first) {
    const adapter = createArtifactAdapter('./'), index = new Map(PACK.json['packed/models.index.json'].models.map((m) => [m.id, m]));
    for (const id of PACK.first) if (index.has(id)) parseModel(adapter, index.get(id)).then((m) => sendPictures(viewer.renderer, m.scene)).catch(() => {});   // a failure shows later, when the scene asks for the model
  }
} catch (e) { error = e; }   // no 3D on this device: main.js says so on the page
