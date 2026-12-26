import { ImageResponse } from 'next/og';
import { siteConfig } from '@/site.config';
import { s } from '@/strings/site/pages';

const ACCENT = '#F25C1F';

/**
 * The site mark as a PNG at any size, for touch icons and the web manifest.
 *
 * `maskable`: the glyph inside the central 80% "safe zone" of a square tile.
 * `fullBleed`: the tile reaches every edge, square, with the glyph at its usual
 * share of the tile.
 */
export function iconResponse(
  size: number,
  options: { maskable?: boolean; fullBleed?: boolean } = {},
): ImageResponse {
  const edgeToEdge = options.maskable || options.fullBleed;
  const tile = edgeToEdge ? size : Math.round(size * 0.84);
  const radius = edgeToEdge ? 0 : Math.round(tile * 0.26);
  const glyph = Math.round(tile * (options.maskable ? 0.46 : 0.56));
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: edgeToEdge ? ACCENT : 'transparent',
      }}
    >
      <div
        style={{
          width: tile,
          height: tile,
          borderRadius: radius,
          background: ACCENT,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <svg width={glyph} height={glyph} viewBox="5 6.5 14 13">
          <path
            d="M7.25 9h9.5M7.25 9v3.75a4.75 4.75 0 0 0 9.5 0V9"
            fill="none"
            stroke="#0F0F0F"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    </div>,
    { width: size, height: size },
  );
}

/** The 1200 x 630 social card, generated at build time. */
export function socialCardResponse(stats: { tools: number; categories: number }): ImageResponse {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: 72,
        background: '#0F0F0F',
        color: '#F2F2F0',
        backgroundImage:
          'linear-gradient(to right, rgba(242,242,240,0.03) 1px, transparent 1px), linear-gradient(to bottom, rgba(242,242,240,0.03) 1px, transparent 1px)',
        backgroundSize: '64px 64px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
        <div
          style={{
            width: 64,
            height: 64,
            borderRadius: 12,
            background: '#F25C1F',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <svg width="40" height="40" viewBox="5 6.5 14 13">
            <path
              d="M7.25 9h9.5M7.25 9v3.75a4.75 4.75 0 0 0 9.5 0V9"
              fill="none"
              stroke="#0F0F0F"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
        <div style={{ fontSize: 40, fontWeight: 600, letterSpacing: -1 }}>{siteConfig.name}</div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
        <div
          style={{
            fontSize: 84,
            fontWeight: 600,
            letterSpacing: -3,
            lineHeight: 1.02,
            maxWidth: 940,
          }}
        >
          {`${siteConfig.tagline}.`}
        </div>
        <div
          style={{ fontSize: 30, color: 'rgba(242,242,240,0.68)', maxWidth: 900, lineHeight: 1.35 }}
        >
          {s.pdfsImagesAudioVideo}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 14, fontSize: 24, color: '#F25C1F' }}>
        <div
          style={{
            display: 'flex',
            border: '1px solid rgba(242,92,31,0.48)',
            borderRadius: 8,
            padding: '10px 18px',
          }}
        >
          {s.cardTools(stats.tools)}
        </div>
        <div
          style={{
            display: 'flex',
            border: '1px solid rgba(242,92,31,0.48)',
            borderRadius: 8,
            padding: '10px 18px',
          }}
        >
          {s.cardCategories(stats.categories)}
        </div>
        <div
          style={{
            display: 'flex',
            border: '1px solid rgba(242,92,31,0.48)',
            borderRadius: 8,
            padding: '10px 18px',
          }}
        >
          {s.cardUploads}
        </div>
      </div>
    </div>,
    { width: 1200, height: 630 },
  );
}
