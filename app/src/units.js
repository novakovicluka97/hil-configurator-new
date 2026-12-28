// Millimetres or inches: how the page writes a size. Everything is stored and calculated in millimetres; only the text changes.
let unit = 'mm';
export const setUnit = (u) => { unit = u === 'in' ? 'in' : 'mm'; };

const number = (mm) => (unit === 'in' ? (mm / 25.4).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : Math.round(mm).toLocaleString('en-US'));
/** One or more lengths in mm as text: "634 mm", "25.0 × 25.0 in". */
export const sizeText = (...mm) => `${mm.map(number).join(' × ')} ${unit}`;
