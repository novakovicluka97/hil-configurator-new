// What can start before the server has answered.
// main.js imports this file first. Everything else in main.js waits for session.js, and session.js waits for the
// server's answer about the site. This file needs nothing from the server, so it runs right away:
//   - the 3D view is set up (drawing surface, light)
//   - the models of the sample rack are unpacked. The page asked for their files at once (see scripts/pack.mjs),
//     so by the time the catalogue is ready they are too.
import { PACK } from './pack.js';
import { Viewer } from './viewer.js';
import { parseModel } from './library.js';
import { createArtifactAdapter } from './adapters/artifact.js';

export let viewer = null, error = null;
try {
  viewer = new Viewer(document.querySelector('#view'), document.querySelector('#cube'));
  viewer.setBackground(getComputedStyle(document.documentElement).getPropertyValue('--scene-bg').trim() || '#e2e6ea');
  if (PACK?.first) {
    const adapter = createArtifactAdapter('./'), index = new Map(PACK.json['packed/models.index.json'].models.map((m) => [m.id, m]));
    for (const id of PACK.first) if (index.has(id)) parseModel(adapter, index.get(id)).catch(() => {});   // a failure shows later, when the scene asks for the model
  }
} catch (e) { error = e; }   // no 3D on this device: main.js says so on the page
