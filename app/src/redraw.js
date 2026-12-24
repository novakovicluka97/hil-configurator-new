// "Draw a fresh picture, please."
// The 3D view draws only when something changed (viewer.js). It notices clicks, keys and camera moves by itself.
// Code that changes the scene at another moment (a model or picture that just arrived, a step of an animation
// that was started earlier) calls redraw(), or nothing new would be seen until the next click.
let hook = () => {};
/** The view registers itself here. */
export function onRedraw(fn) { hook = fn; }
/** Ask for a fresh picture. `frames`: how many pictures to draw at least (default: a couple). */
export function redraw(frames) { hook(frames); }
