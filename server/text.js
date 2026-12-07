// Text from users or from the chain is shown on the site: strip what can hide or reorder characters.
// Control characters, bidi overrides/isolates (U+202A-202E, U+2066-2069) and zero-width marks.
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;

export const cleanText = (v, max = 200) => String(v ?? '').replace(HIDDEN, '').trim().slice(0, max);

/** For multi-line text: keeps line breaks, drops the rest of the hidden characters. */
export const cleanParagraphs = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').replace(HIDDEN, '').trim().slice(0, max);
