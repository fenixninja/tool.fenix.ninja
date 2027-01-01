import type { TinyAsrSessionEvent, TinyAsrWord } from '@/lib/vendor/tinyasr';

export { encodePcm16kWav, wordsToPlainText, wordsToSrt } from '@/lib/vendor/tinyasr';

export type LiveTranscriptState = {
  committed: TinyAsrWord[];
  open: TinyAsrWord[];
  tail: TinyAsrWord[];
};

export function applyLiveEvents(
  state: LiveTranscriptState,
  events: readonly TinyAsrSessionEvent[],
): LiveTranscriptState {
  let committed = state.committed;
  let open = state.open;
  let tail = state.tail;

  for (const ev of events) {
    if (ev.type === 'commit' && Array.isArray(ev.words)) {
      committed = [...committed, ...ev.words];
      open = [];
      tail = [];
    } else if (ev.type === 'replace' && Array.isArray(ev.words)) {
      committed = [...ev.words];
      open = [];
      tail = [];
    } else if (ev.type === 'partial') {
      open = Array.isArray(ev.open) ? ev.open : [];
      tail = Array.isArray(ev.tail) ? ev.tail : [];
    }
  }
  return { committed, open, tail };
}
