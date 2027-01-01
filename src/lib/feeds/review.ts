// A line of feeds and speeds can be put up for review: its note then starts with
// "Review:" and says why. Saving the line, or saying it's fine, clears it.

const MARK = "Review:";

export const reviewOf = (notes: string | null): string | null => (notes?.startsWith(MARK) ? notes.slice(MARK.length).trim() : null);
