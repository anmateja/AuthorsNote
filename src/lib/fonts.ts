/** Fonts offered on the toolbar and in custom formats. An empty value means the editor's default. */
export const FONTS = [
  { label: 'Default', value: '' },
  { label: 'Times New Roman', value: '"Times New Roman", serif' },
  { label: 'Georgia', value: 'Georgia, serif' },
  { label: 'Garamond', value: 'Garamond, "EB Garamond", serif' },
  { label: 'Arial', value: 'Arial, sans-serif' },
  { label: 'Verdana', value: 'Verdana, sans-serif' },
  { label: 'Courier New', value: '"Courier New", monospace' },
];

/** Font sizes in the toolbar's list, as strings of px. */
export const SIZES = ['10', '11', '12', '14', '16', '18', '24', '30', '36'];

/** The first family in a CSS font list, without quotes: '"Times New Roman", serif' → 'Times New Roman'. */
export const firstFont = (family: unknown) =>
  typeof family === 'string' ? family.split(',')[0].replace(/["']/g, '').trim() || undefined : undefined;
