/** Sticky note fills; dependency-free so the shared canvas bundle can use them. */
export const NOTE_COLORS = {
  yellow: '#f3dea0',
  green: '#bde0c5',
  blue: '#bad8ed',
  pink: '#edc5cf',
  purple: '#d5c8e9',
} as const;
export type NoteColor = keyof typeof NOTE_COLORS;
