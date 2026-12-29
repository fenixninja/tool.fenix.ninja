import { defineStrings } from '@/lib/strings';

export const s = defineStrings('pdf/pdf-presentation', {
  dropTitle: 'Drop a PDF deck to present',
  dropHint: 'or choose a file. Slides stay on this device.',
  emptyTitle: 'Present any PDF without uploading it',
  emptyText:
    'Run a clean slideshow with keyboard navigation, fullscreen mode, slide thumbnails, a virtual laser pointer and an elapsed timer.',
  trySample: 'Try a sample deck',
  sampleFailed: 'Could not create the sample presentation PDF.',
  opening: 'Opening presentation…',
  loadingPresenter: 'Loading presentation view…',
  renderingSlide: 'Rendering slide…',
  protectedNote: 'Enter the password to open and present this PDF locally.',

  // Options.
  fitMode: 'Slide fit',
  fitSlide: 'Fit slide',
  fitWidth: 'Fit width',
  showTimer: 'Show timer',
  laserColor: 'Laser color',

  // Controls & labels.
  presentationLabel: 'PDF presentation',
  controlsLabel: 'Presentation controls',
  previousSlide: 'Previous slide',
  nextSlide: 'Next slide',
  slideOf: (current: number, total: number) => `Slide ${current} of ${total}`,
  slideNumber: (slide: number) => `Slide ${slide}`,
  enterFullscreen: 'Fullscreen',
  exitFullscreen: 'Exit fullscreen',
  toggleLaser: 'Laser pointer',
  toggleThumbnails: 'Thumbnails',
  toggleBlackout: 'Blackout',
  startTimer: 'Start timer',
  pauseTimer: 'Pause timer',
  resetTimer: 'Reset timer',
  thumbnailsLabel: 'Slide thumbnails',
  blackoutHint: 'Screen blacked out — press B or Escape to resume.',
  shortcutsHelp:
    'Shortcuts: → / Space / PgDn next · ← / PgUp previous · Home / End jump · F fullscreen · L laser · T thumbnails · P timer · B blackout',

  // Sample deck.
  sampleName: 'sample-deck.pdf',
  sampleSlide1Title: 'Fenix Ninja Presentation',
  sampleSlide1Sub: 'Offline-first PDF Slideshow · Slide 1 of 3',
  sampleSlide1Body: 'Press ArrowRight or Space to advance, F for fullscreen, L for laser pointer.',
  sampleSlide2Title: 'Key Shortcuts & Tools',
  sampleSlide2Body: 'T toggles the thumbnail strip · P pauses the timer · B blacks out the screen.',
  sampleSlide3Title: 'Zero Uploads, Private by Design',
  sampleSlide3Body: 'Every page renders locally inside your browser tab.',
});
