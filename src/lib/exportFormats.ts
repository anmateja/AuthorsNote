export type ExportFormat = 'docx' | 'odt' | 'html' | 'md' | 'txt';

export const EXPORT_FORMATS: { format: ExportFormat; label: string }[] = [
  { format: 'docx', label: 'Word document (.docx)' },
  { format: 'odt', label: 'OpenDocument text (.odt)' },
  { format: 'html', label: 'Web page (.html)' },
  { format: 'md', label: 'Markdown (.md)' },
  { format: 'txt', label: 'Plain text (.txt)' },
];

/** The kinds of file that can be imported. Here because the page needs this before it needs the importers themselves. */
export const IMPORT_ACCEPT = '.docx,.odt,.rtf,.txt,.md,.markdown,.html,.htm,.text';
