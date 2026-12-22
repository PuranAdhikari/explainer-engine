// Brand look — mirrors Brand Bible section 7. Change colours here only.
export const theme = {
  fps: 30,
  width: 1080,
  height: 1920,
  font: "'Mukta', 'Noto Sans Devanagari', sans-serif",
  yellow: '#FFD60A',
  red: '#FF3B30',
  white: '#FFFFFF',
  ink: '#0B0F1A',
  bgTop: '#0A1428',
  bgMid: '#13284D',
  outroSeconds: 2.5,
  handles: {
    facebook: 'facebook.com/puranadhikarii',
    instagram: '@puranadhikari_',
    tiktok: '@puranadhikari',
  },
};

// Strong black outline used on all headline and caption text.
export const strokeText = (px = 4) => ({
  WebkitTextStroke: `${px}px ${theme.ink}`,
  paintOrder: 'stroke fill',
  textShadow: `0 ${px + 2}px 0 rgba(0,0,0,0.55)`,
});

// Looks that rotate from reel to reel (background + accent), so the feed doesn't look the same every day.
// The accent replaces theme.yellow inside the reel (captions, chips, diagrams, progress bar).
export const LOOKS = [
  { name: 'navy-gold', bgTop: '#0A1428', bgMid: '#13284D', yellow: '#FFD60A' },
  { name: 'teal-mint', bgTop: '#04201F', bgMid: '#0B3D3A', yellow: '#2EE6C5' },
  { name: 'plum-orange', bgTop: '#1A0B2E', bgMid: '#3A1763', yellow: '#FF9F1C' },
  { name: 'graphite-lime', bgTop: '#0E1012', bgMid: '#24292E', yellow: '#B6F23A' },
  { name: 'ocean-sky', bgTop: '#041426', bgMid: '#0B3A63', yellow: '#5EC8FF' },
  { name: 'wine-rose', bgTop: '#1C060D', bgMid: '#4A1022', yellow: '#FF8FB1' },
];
export function applyLook(i) {
  const look = LOOKS[((i ?? 0) % LOOKS.length + LOOKS.length) % LOOKS.length];
  Object.assign(theme, { bgTop: look.bgTop, bgMid: look.bgMid, yellow: look.yellow });
  return look;
}
