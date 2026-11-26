
// Picks the shell adapter. The website and desktop builds change only this file.
// The website adapter falls back to the artifact's behaviour where nothing differs.
import { createWebAdapter } from './adapters/web.js';

export const adapter = createWebAdapter('./');
