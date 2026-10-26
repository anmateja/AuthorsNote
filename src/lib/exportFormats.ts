export type ExportFormat = 'docx' | 'odt' | 'html' | 'md' | 'txt';

export const EXPORT_FORMATS: { format: ExportFormat; label: string }[] = [
  { format: 'docx', label: 'Word document (.docx)' },
  { format: 'odt', label: 'OpenDocument text (.odt)' },
  { format: 'html', label: 'Web page (.html)' },
  { format: 'md', label: 'Markdown (.md)' },
  { format: 'txt', label: 'Plain text (.txt)' },
];
