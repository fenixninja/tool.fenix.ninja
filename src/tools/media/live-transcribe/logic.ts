import type { TinyAsrSessionEvent, TinyAsrWord } from '@/lib/vendor/tinyasr';

export { encodePcm16kWav, wordsToPlainText, wordsToSrt } from '@/lib/vendor/tinyasr';

export type LiveTranscriptState = {
  committed: TinyAsrWord[];
  live: TinyAsrWord[];
};

export function applyLiveEvents(
  state: LiveTranscriptState,
  events: readonly TinyAsrSessionEvent[],
): LiveTranscriptState {
  let committed = state.committed;
  let live = state.live;

  for (const ev of events) {
    if (ev.type === 'commit' && Array.isArray(ev.words)) {
      committed = [...committed, ...ev.words];
      live = [];
    } else if ((ev.type === 'open' || ev.type === 'tail') && Array.isArray(ev.words)) {
      live = ev.words;
    }
  }
  return { committed, live };
}
