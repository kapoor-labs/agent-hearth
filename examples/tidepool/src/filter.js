export const byText = (text) => (board) => board.title.includes(text);

/** Turns "home, garden" into a list of tags. */
export const readTags = (text) => text.split(',').map((tag) => tag.trim()).filter(Boolean);
