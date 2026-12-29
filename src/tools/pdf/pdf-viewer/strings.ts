import { pluralize } from '@/lib/format';
import { defineStrings } from '@/lib/strings';

export const s = defineStrings('pdf/pdf-viewer', {
  dropTitle: 'Drop a PDF to view',
  dropHint: 'or choose a file. It opens locally in this browser tab.',
  emptyTitle: 'Read a PDF without uploading it',
  emptyText:
    'Inspect pages with zoom, display rotation, thumbnails, bookmarks outline and cross-page text search.',
  trySample: 'Try a sample PDF',
  sampleFailed: 'Could not create the sample PDF in this browser.',
  opening: 'Opening PDF…',
  loadingViewer: 'Loading PDF viewer…',
  renderingPage: 'Rendering page…',
  protectedNote: 'Enter the password to open and read this PDF locally.',

  // Toolbar controls.
  toolbarLabel: 'Viewer controls',
  toggleSidebar: 'Toggle sidebar',
  sidebarLabel: 'Document navigation',
  thumbnailsTab: 'Thumbnails',
  bookmarksTab: 'Bookmarks',
  zoomLabel: 'Zoom',
  zoomOut: 'Zoom out',
  zoomIn: 'Zoom in',
  zoomFit: 'Fit',
  zoomActual: '100%',
  zoomValue: (percent: number) => `${percent}%`,
  rotateLeft: 'Rotate view left',
  rotateRight: 'Rotate view right',
  rotationValue: (degrees: number) => `${degrees}°`,
  downloadOriginal: 'Download PDF',
  printPdf: 'Print',
  documentTitle: 'PDF viewer',

  // Search.
  searchLabel: 'Search in PDF',
  searchPlaceholder: 'Find text across pages…',
  searchButton: 'Search',
  clearSearch: 'Clear search',
  previousMatch: 'Previous match',
  nextMatch: 'Next match',
  searching: 'Searching pages…',
  noMatches: 'No matches',
  matchOf: (current: number, total: number) => `${current} of ${total}`,
  matchesFound: (count: number) => pluralize(count, 'match'),
  matchPage: (page: number) => `Page ${page}`,

  // Sidebar content.
  pageNumber: (page: number) => `Page ${page}`,
  pageOf: (page: number, total: number) => `Page ${page} of ${total}`,
  noBookmarks: 'This PDF has no bookmarks outline.',
  outlineUntitled: 'Untitled bookmark',
  outlineExternal: 'External link',

  // Sample PDF content.
  sampleName: 'sample-handbook.pdf',
  sampleTitle: 'Field Operations Handbook',
  sampleSubtitle: 'Offline Browser Viewer Sample',
  sampleHeading1: 'Overview',
  sampleBody1:
    'This sample document demonstrates bookmarks, thumbnails, zoom, rotation and full-text search.\nSearch for words like "calibration" or "solar" to jump directly across pages.',
  sampleHeading2: 'Calibration Checklist',
  sampleBody2:
    '1. Verify sensor alignment before starting.\n2. Record ambient temperature and battery level.\n3. Confirm solar charge regulator status.',
  samplePage2Title: 'Appendix & Maintenance',
  sampleHeading3: 'Routine Maintenance',
  sampleBody3:
    'Inspect seals monthly and clean optical lenses with a dry microfiber cloth.\nKeep calibration logs archived with your local records.',
  sampleBookmark1: 'Overview',
  sampleBookmark2: 'Calibration Checklist',
  sampleBookmark3: 'Appendix & Maintenance',
});
