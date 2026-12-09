// What counts as a word, for the whole app. It's here, with no imports, because the desktop
// app's main process needs it too, and only the electron folder and the built page are packaged.

/**
 * A word is a run of letters and digits, allowing inner apostrophes and hyphens
 * ("don't", "well-known" each count as one word).
 */
export const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

export const countWords = (text) => text.match(WORD)?.length ?? 0;
