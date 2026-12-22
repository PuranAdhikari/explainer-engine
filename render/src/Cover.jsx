import { AbsoluteFill, Img, OffthreadVideo, staticFile } from 'remotion';
import { useBrandFonts } from './fonts.js';
import { theme } from './theme.js';
import { Background, COVER_PALETTES, HeadlineLine, iconFor } from './parts.jsx';

// 1080x1920 cover in one of three layouts (rotated by the timeline so the feed varies):
//   classic — question on top, Puran below, topic icon beside him
//   scene   — a frame from the reel's best clip fills the cover, question on top, Puran smaller in a corner
//   bold    — Puran large at the top, question in a card at the bottom
//   photo   — the real (uncut) studio photo fills the top, question on a dark band below
// The headline always sits above the photo and is sized to fit its area, so it never runs behind his head.

const LINE = 1.12;

// Largest size that fits `lines` into width x height.
function fitSize(lines, maxH, maxW = 960, cap = 180) {
  const longest = Math.max(...lines.map((l) => l.length));
  const byWidth = maxW / (longest * 0.5);
  const byHeight = maxH / (lines.length * LINE);
  return Math.floor(Math.min(cap, byWidth, byHeight));
}

const Headline = ({ cover, top, maxH, align = 'center', left = 60, right = 60, cap }) => {
  const lines = cover.headline_lines;
  const size = fitSize(lines, maxH, 1080 - left - right, cap);
  return (
    <div style={{ position: 'absolute', top, left, right, textAlign: align }}>
      {lines.map((l, i) => <HeadlineLine key={i} text={l} highlight={cover.highlight_word} accent={cover.accent_word} size={size} />)}
    </div>
  );
};

const Badge = () => (
  <div
    style={{
      position: 'absolute', bottom: 70, right: 50, background: theme.yellow, color: theme.ink,
      fontWeight: 800, fontSize: 44, padding: '10px 26px', borderRadius: 18,
    }}
  >
    Explained in 60 secs
  </div>
);

// Puran's cut-out placed so the top of his head is at headTopY and his head centre at headX.
// Chest-up cut-outs (coverFade) fade out at the bottom, so they are never stretched.
const Person = ({ t, headTopY, headX, height, fillTo = 1920 }) => {
  const { coverPhoto, coverMirror = false, coverAspect = 0.76, coverHeadX = 0.5, coverHeadTop = 0.03, coverFade = false } = t;
  let photoH = height;
  // Full-length cut-outs: never leave a gap under him.
  if (!coverFade && headTopY - coverHeadTop * photoH + photoH < fillTo) photoH = (fillTo - headTopY) / (1 - coverHeadTop);
  const photoW = photoH * coverAspect;
  const headFrac = coverMirror ? 1 - coverHeadX : coverHeadX;
  return (
    <Img
      src={staticFile(coverPhoto)}
      style={{
        position: 'absolute', top: headTopY - coverHeadTop * photoH, height: photoH, width: photoW,
        left: headX - headFrac * photoW,
        transform: coverMirror ? 'scaleX(-1)' : undefined,
        filter: 'drop-shadow(0 20px 40px rgba(0,0,0,0.5))',
      }}
    />
  );
};

// The topic icon, or the product's real logo on a white card when the reel has one (job.coverLogo).
const Icon = ({ cover, style, logo }) => {
  if (logo) {
    const { fontSize, ...pos } = style ?? {};
    return (
      <div style={{ position: 'absolute', background: '#FFFFFF', borderRadius: 34, padding: '22px 26px', boxShadow: '0 18px 40px rgba(0,0,0,0.45)', transform: 'rotate(-4deg)', ...pos }}>
        <Img src={staticFile(logo)} style={{ width: 270, display: 'block' }} />
      </div>
    );
  }
  return (
    <div style={{ position: 'absolute', fontSize: 190, filter: 'drop-shadow(0 10px 18px rgba(0,0,0,0.5))', transform: 'rotate(8deg)', ...style }}>
      {iconFor(cover.icon)}
    </div>
  );
};

export const Cover = ({ timeline: t }) => {
  useBrandFonts();
  const { cover, coverGaze, coverTheme = 0, coverScale = 1, coverLayout = 'classic', coverBg } = t;
  // He looks/points towards the icon: right-gaze -> he stands left, icon right.
  const side = coverGaze === 'right' ? 'left' : coverGaze === 'left' ? 'right' : 'center';
  const palette = COVER_PALETTES[coverTheme % COVER_PALETTES.length];

  if (coverLayout === 'scene' && coverBg) {
    const bgStyle = { width: '100%', height: '100%', objectFit: 'cover', filter: 'brightness(0.62) saturate(1.1)' };
    return (
      <AbsoluteFill style={{ fontFamily: theme.font, overflow: 'hidden', background: theme.bgTop }}>
        {coverBg.type === 'video'
          ? <OffthreadVideo src={staticFile(coverBg.file)} startFrom={45} muted style={bgStyle} />
          : <Img src={staticFile(coverBg.file)} style={bgStyle} />}
        <AbsoluteFill style={{ background: 'linear-gradient(180deg, rgba(8,14,30,0.92) 0%, rgba(8,14,30,0.55) 38%, rgba(8,14,30,0.15) 60%, rgba(8,14,30,0.85) 100%)' }} />
        <Headline cover={cover} top={150} maxH={600} />
        {/* Puran starts right under the question and is drawn large (it used to sit low at 1130 with empty space above). */}
        <Person
          t={t}
          headTopY={Math.round(150 + cover.headline_lines.length * fitSize(cover.headline_lines, 600) * LINE + 70)}
          headX={side === 'right' ? 700 : side === 'left' ? 380 : 440}
          height={1250 * coverScale}
        />
        <Badge />
      </AbsoluteFill>
    );
  }

  if (coverLayout === 'bold') {
    // Puran large at the top, the question in a card that fits its text.
    const lines = cover.headline_lines;
    const size = fitSize(lines, 480, 900, 140);
    const cardH = Math.round(lines.length * size * LINE + 110);
    const cardTop = 1700 - cardH - 40;
    return (
      <AbsoluteFill style={{ fontFamily: theme.font, overflow: 'hidden' }}>
        <Background palette={palette} />
        <div style={{ position: 'absolute', top: 0, left: 0, width: 1080, height: cardTop + 60, overflow: 'hidden' }}>
          <Person t={t} headTopY={140} headX={540} height={(t.coverFade ? 1050 : 1250) * Math.min(coverScale, 1.1)} fillTo={cardTop + 60} />
        </div>
        <div
          style={{
            position: 'absolute', top: cardTop, left: 50, right: 50, height: cardH, borderRadius: 40,
            background: 'rgba(8,14,30,0.9)', border: `6px solid ${theme.yellow}`, boxShadow: '0 20px 60px rgba(0,0,0,0.5)',
          }}
        />
        <Headline cover={cover} top={cardTop + 55} maxH={cardH - 110} left={90} right={90} cap={140} />
        <Icon logo={t.coverLogo} cover={cover} style={{ top: t.coverLogo ? cardTop - 260 : cardTop - 150, [side === 'right' ? 'left' : 'right']: 60, fontSize: 160 }} />
        <Badge />
      </AbsoluteFill>
    );
  }

  if (coverLayout === 'photo' && t.coverFull) {
    // The real studio photo, uncut, with the question on a dark band underneath.
    const lines = cover.headline_lines;
    const size = fitSize(lines, 520, 960, 150);
    const textH = lines.length * size * LINE;
    const textTop = Math.round(1660 - textH);
    return (
      <AbsoluteFill style={{ fontFamily: theme.font, overflow: 'hidden', background: '#080E1E' }}>
        <Img
          src={staticFile(t.coverFull)}
          style={{ position: 'absolute', top: 0, left: 0, width: 1080, height: 1920, objectFit: 'cover', objectPosition: 'center top' }}
        />
        <AbsoluteFill style={{ background: `linear-gradient(180deg, rgba(8,14,30,0) ${Math.round((textTop - 420) / 19.2)}%, rgba(8,14,30,0.92) ${Math.round((textTop + 40) / 19.2)}%, #080E1E 100%)` }} />
        <div style={{ position: 'absolute', top: textTop - 36, left: 90, width: 180, height: 12, borderRadius: 6, background: theme.yellow }} />
        <Headline cover={cover} top={textTop} maxH={520} cap={150} />
        <Icon logo={t.coverLogo} cover={cover} style={{ top: t.coverLogo ? textTop - 300 : textTop - 230, right: 60, fontSize: 150 }} />
        <Badge />
      </AbsoluteFill>
    );
  }

  // classic
  const headlineTop = 150;
  const headlineMaxH = 660;
  const size = fitSize(cover.headline_lines, headlineMaxH);
  const headlineBottom = headlineTop + cover.headline_lines.length * size * LINE;
  // Chest-up cut-outs sit right under the headline and are sized to reach the bottom edge.
  const headTopY = t.coverFade ? Math.round(headlineBottom + 60) : Math.max(860, Math.round(headlineBottom + 50));
  const personH = t.coverFade ? Math.min(1250, (1960 - headTopY) / (1 - (t.coverHeadTop ?? 0.03))) : 1100 * coverScale;
  const headX = side === 'left' ? 400 : side === 'right' ? 680 : 540;
  return (
    <AbsoluteFill style={{ fontFamily: theme.font, overflow: 'hidden' }}>
      <Background palette={palette} />
      <Person t={t} headTopY={headTopY} headX={headX} height={personH} />
      <Headline cover={cover} top={headlineTop} maxH={headlineMaxH} />
      <Icon logo={t.coverLogo} cover={cover} style={{ bottom: 470, ...(side === 'right' ? { left: 70 } : { right: 70 }) }} />
      <Badge />
    </AbsoluteFill>
  );
};
