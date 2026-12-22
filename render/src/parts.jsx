import { AbsoluteFill, Easing, Img, interpolate, Loop, OffthreadVideo, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { theme, strokeText } from './theme.js';
import { ICON_PATHS } from './icons.js';

const ICONS = {
  wifi: '📶', lock: '🔒', 'lock-timer': '🔐', 'music-note': '🎵', music: '🎵', maps: '📍', 'map-pin': '📍',
  cookie: '🍪', ai: '🤖', chatgpt: '🤖', phone: '📱', laptop: '💻', youtube: '▶️', search: '🔍',
  shield: '🛡️', money: '💰', chip: '🧠', cloud: '☁️', battery: '🔋', camera: '📷', email: '✉️',
};
// The script may give an emoji directly, or a name from the list above.
export const iconFor = (name = '') => (/[^\x00-\x7F]/.test(name) ? name : ICONS[name] ?? ICONS[name.split('-')[0]] ?? '💡');

// Cover colour variants (top, middle, glow). 0 is the reel's own navy.
export const COVER_PALETTES = [
  { top: theme.bgTop, mid: theme.bgMid, glow: 'rgba(255,214,10,0.16)' },
  { top: '#06201F', mid: '#0E4A47', glow: 'rgba(255,214,10,0.18)' },
  { top: '#1A0B2E', mid: '#3D1C6B', glow: 'rgba(255,214,10,0.16)' },
  { top: '#2A0A0A', mid: '#5A1A14', glow: 'rgba(255,214,10,0.14)' },
];

export const Background = ({ palette } = {}) => {
  const frame = useCurrentFrame();
  const top = palette?.top ?? theme.bgTop;
  const mid = palette?.mid ?? theme.bgMid;
  const glow = palette?.glow ?? 'rgba(255,214,10,0.16)';
  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(1200px 900px at 50% 78%, ${glow}, transparent 60%),
                     linear-gradient(165deg, ${top} 0%, ${mid} 55%, ${top} 100%)`,
      }}
    >
      <AbsoluteFill
        style={{
          backgroundImage: 'radial-gradient(rgba(255,255,255,0.07) 2px, transparent 2px)',
          backgroundSize: '44px 44px',
          backgroundPosition: `0px ${-(frame * 0.6) % 44}px`,
        }}
      />
    </AbsoluteFill>
  );
};

// Headline line with yellow highlight and red accent words.
export const HeadlineLine = ({ text, highlight, accent, size }) => {
  const words = text.split(' ');
  return (
    <div style={{ fontSize: size, lineHeight: 1.12, fontWeight: 800, ...strokeText(Math.round(size / 22)) }}>
      {words.map((w, i) => {
        const clean = w.replace(/[?!,।]/g, '');
        const color = clean && highlight && clean === highlight ? theme.yellow
          : clean && accent && clean === accent ? theme.red : theme.white;
        return <span key={i} style={{ color }}>{w}{i < words.length - 1 ? ' ' : ''}</span>;
      })}
    </div>
  );
};

export const Presenter = ({ photo, gaze, from, to, height = 1080 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const local = frame - from;
  const enter = spring({ frame: local, fps, config: { damping: 18, stiffness: 140 } });
  const fadeOut = interpolate(frame, [to - 6, to], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const zoom = interpolate(local, [0, to - from], [1, 1.04], { extrapolateRight: 'clamp' });
  const side = gaze === 'right' ? { left: -30 } : { left: '50%', transform: 'translateX(-50%)' };
  return (
    <div style={{ position: 'absolute', bottom: 0, ...side, opacity: Math.min(enter, fadeOut) }}>
      <Img
        src={staticFile(photo)}
        style={{
          height,
          display: 'block',
          transformOrigin: 'bottom center',
          transform: `translateY(${(1 - enter) * 60}px) scale(${zoom})`,
          filter: 'drop-shadow(0 20px 40px rgba(0,0,0,0.45))',
        }}
      />
    </div>
  );
};

export const TopicHeader = ({ icon, text }) => (
  <div style={{ position: 'absolute', top: 70, left: 0, right: 0, display: 'flex', justifyContent: 'center' }}>
    <div
      style={{
        background: 'rgba(11,15,26,0.72)', border: `3px solid ${theme.yellow}`, borderRadius: 999,
        padding: '10px 30px', fontSize: 40, fontWeight: 700, color: theme.white, maxWidth: 940,
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      }}
    >
      {icon} {text}
    </div>
  </div>
);

export const SceneText = ({ text, from }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame: frame - from, fps, config: { damping: 12, stiffness: 180 } });
  return (
    <div style={{ position: 'absolute', top: 250, left: 50, right: 50, display: 'flex', justifyContent: 'center' }}>
      <div
        style={{
          background: theme.yellow, color: theme.ink, fontWeight: 800, fontSize: text.length > 24 ? 60 : 70, lineHeight: 1.1,
          padding: '18px 36px', borderRadius: 26, textAlign: 'center', maxWidth: 960,
          transform: `scale(${0.6 + 0.4 * pop})`, opacity: pop,
          boxShadow: '0 14px 0 rgba(0,0,0,0.35)',
        }}
      >
        {text.split(' ').map((w, i, a) => (
          <span key={i} style={{ whiteSpace: 'nowrap' }}>{w}{i < a.length - 1 ? ' ' : ''}</span>
        ))}
      </div>
    </div>
  );
};

// Word-by-word captions: chunk of 2–4 words, current word in yellow.
export const Captions = ({ chunks, top = 620, compact = false }) => {
  const frame = useCurrentFrame();
  const chunk = chunks.find((c) => frame >= c.from && frame < c.to);
  if (!chunk) return null;
  return (
    <div style={{ position: 'absolute', top, left: 40, right: 40, display: 'flex', justifyContent: 'center' }}>
      <div style={{ textAlign: 'center', fontSize: compact ? 56 : 82, fontWeight: 800, lineHeight: compact ? 1.3 : 1.18, maxWidth: 1000 }}>
        {chunk.words.map((w, i) => {
          const active = frame >= w.from && frame < w.to;
          return (
            <span
              key={i}
              style={{
                display: 'inline-block', margin: compact ? '0 9px' : '0 16px',
                color: active ? theme.yellow : theme.white,
                transform: `scale(${active ? 1.08 : 1})`,
                ...strokeText(compact ? 4 : 5),
              }}
            >
              {w.text}
            </span>
          );
        })}
      </div>
    </div>
  );
};

export const ProgressBar = ({ total }) => {
  const frame = useCurrentFrame();
  return (
    <div style={{ position: 'absolute', top: 0, left: 0, height: 10, width: `${(frame / total) * 100}%`, background: theme.yellow }} />
  );
};

export const NameTag = () => {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame, [0, 8, 110, 125], [0, 1, 1, 0], { extrapolateRight: 'clamp' });
  return (
    <div style={{ position: 'absolute', top: 160, left: 40, opacity, display: 'flex', alignItems: 'center', gap: 14 }}>
      <div style={{ width: 10, height: 46, background: theme.yellow, borderRadius: 4 }} />
      <div style={{ color: theme.white, fontSize: 38, fontWeight: 700 }}>Puran Adhikari</div>
    </div>
  );
};

export const Outro = ({ photo, from }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame: frame - from, fps, config: { damping: 14 } });
  const row = (label, value, i) => (
    <div key={label} style={{ fontSize: 44, color: theme.white, fontWeight: 600, opacity: interpolate(frame - from, [6 + i * 4, 14 + i * 4], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) }}>
      <span style={{ color: theme.yellow, fontWeight: 800 }}>{label}</span> {value}
    </div>
  );
  return (
    <AbsoluteFill style={{ background: 'rgba(10,20,40,0.94)', alignItems: 'center', ...(photo ? { paddingTop: 220 } : { justifyContent: 'center' }) }}>
      <div style={{ fontSize: 110, fontWeight: 800, color: theme.white, transform: `scale(${pop})`, ...strokeText(5) }}>
        Puran Adhikari
      </div>
      <div style={{ marginTop: 30, display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center' }}>
        {row('Facebook', theme.handles.facebook, 0)}
        {row('Instagram', theme.handles.instagram, 1)}
        {row('TikTok', theme.handles.tiktok, 2)}
      </div>
      <div style={{ marginTop: 44, background: theme.yellow, color: theme.ink, fontWeight: 800, fontSize: 56, padding: '14px 44px', borderRadius: 999, transform: `scale(${pop})` }}>
        Follow for more
      </div>
      {photo && (
        <Img src={staticFile(photo)} style={{ position: 'absolute', bottom: 0, height: 900, transform: `translateY(${(1 - pop) * 120}px)` }} />
      )}
    </AbsoluteFill>
  );
};

// Stock clip or photo for a scene.
// fill: cropped to 9:16 with at most 5% slow zoom (used for 4K / vertical sources).
// fit:  whole clip sharp in a band across the middle, blurred enlarged copy behind (1080p sources).
export const BRoll = ({ broll, from, to }) => {
  const frame = useCurrentFrame();
  const local = frame - from;
  const fade = interpolate(local, [0, 6], [0, 1], { extrapolateRight: 'clamp' });
  // Photos get a slow push-in and drift (Ken Burns) so they never look frozen; videos move on their own.
  const still = broll.type === 'image';
  const zoom = interpolate(local, [0, to - from], [1, still ? 1.16 : 1.05], { extrapolateRight: 'clamp' });
  const drift = still ? interpolate(local, [0, to - from], [0, (from % 2 ? 1 : -1) * 3], { extrapolateRight: 'clamp' }) : 0;
  const Media = ({ style }) => (broll.type === 'video'
    ? <OffthreadVideo src={staticFile(broll.file)} muted style={style} />
    : <Img src={staticFile(broll.file)} style={style} />);
  const shade = (
    <AbsoluteFill
      style={{ background: 'linear-gradient(180deg, rgba(10,20,40,0.75) 0%, rgba(10,20,40,0.15) 30%, rgba(10,20,40,0.15) 55%, rgba(10,20,40,0.85) 100%)' }}
    />
  );
  if (broll.layout === 'fit') {
    return (
      <AbsoluteFill style={{ opacity: fade }}>
        <Sequence from={from} durationInFrames={to - from} layout="none">
          <AbsoluteFill style={{ overflow: 'hidden' }}>
            <Media style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scale(1.15)', filter: 'blur(36px) brightness(0.55)' }} />
          </AbsoluteFill>
          {shade}
          <div style={{ position: 'absolute', top: Math.round(960 - (broll.band ?? 660) / 2), left: 0, width: 1080, height: broll.band ?? 660, overflow: 'hidden', boxShadow: '0 20px 50px rgba(0,0,0,0.5)' }}>
            <Media style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${1 + (zoom - 1) * 0.5}) translateX(${drift}%)` }} />
          </div>
        </Sequence>
      </AbsoluteFill>
    );
  }
  return (
    <AbsoluteFill style={{ opacity: fade }}>
      <Sequence from={from} durationInFrames={to - from} layout="none">
        <Media style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${zoom}) translateX(${drift}%)` }} />
      </Sequence>
      {shade}
    </AbsoluteFill>
  );
};

// Small circle with Puran's photo, so b-roll scenes still feel like his reel.
export const HostBubble = ({ photo, from }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame: frame - from, fps, config: { damping: 14, stiffness: 160 } });
  return (
    <div
      style={{
        position: 'absolute', right: 50, bottom: 120, width: 270, height: 270, borderRadius: '50%',
        overflow: 'hidden', border: `8px solid ${theme.yellow}`, background: theme.bgMid,
        boxShadow: '0 14px 30px rgba(0,0,0,0.5)', transform: `scale(${pop})`,
      }}
    >
      <Img src={staticFile(photo)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
    </div>
  );
};

// Used when no stock clip fits a scene: a big illustrative icon on a soft glow.
export const GraphicScene = ({ emoji, from }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame: frame - from, fps, config: { damping: 10, stiffness: 120 } });
  const float = Math.sin((frame - from) / 18) * 14;
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'flex-start' }}>
      <div
        style={{
          position: 'absolute', top: 470, width: 640, height: 640, borderRadius: '50%',
          background: `radial-gradient(circle, ${theme.yellow}48 0%, ${theme.yellow}14 45%, transparent 70%)`,
          transform: `scale(${0.7 + 0.3 * pop})`,
        }}
      />
      <div
        style={{
          position: 'absolute', top: 560, fontSize: 380, lineHeight: 1,
          transform: `translateY(${float}px) scale(${0.5 + 0.5 * pop})`, opacity: pop,
          filter: 'drop-shadow(0 24px 30px rgba(0,0,0,0.45))',
        }}
      >
        <Glyph value={emoji} size={380} color={theme.yellow} />
      </div>
    </AbsoluteFill>
  );
};

// Opening hook: the reel's question, big, over the first clip for the first ~2 s.
export const HookTitle = ({ lines, highlight, accent, to }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame, fps, config: { damping: 14, stiffness: 170 } });
  const out = interpolate(frame, [to - 8, to], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  if (frame >= to) return null;
  // Compact: the question in a dark card under the topic header, not a full-screen title.
  const longest = Math.max(...lines.map((l) => l.length));
  const size = longest > 16 ? 68 : longest > 11 ? 76 : 84;
  return (
    <div
      style={{
        position: 'absolute', top: 240, left: 70, right: 70, padding: '26px 30px 30px', borderRadius: 34,
        background: 'rgba(8,14,30,0.78)', border: '4px solid rgba(255,214,10,0.85)', textAlign: 'center',
        transform: `translateY(${(1 - pop) * -30}px)`, opacity: Math.min(pop, out),
      }}
    >
      {lines.map((l, i) => <HeadlineLine key={i} text={l} highlight={highlight} accent={accent} size={size} />)}
    </div>
  );
};

// Animated flow diagram for "how it works" scenes: boxes stacked top to bottom,
// each appearing in turn, with a glowing dot travelling along the arrows.
// diagram = { nodes: [{ icon, label }], alert?: index of the node to show in red }
export const Diagram = ({ diagram, from, to }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const nodes = diagram.nodes.slice(0, 4);
  const n = nodes.length;
  const local = frame - from;
  const step = Math.max(12, Math.floor((to - from) * 0.6 / n)); // all nodes in by 60% of the scene
  // Fits between the topic header (~300) and the captions (1180).
  const boxH = n === 4 ? 130 : 150;
  const gap = n === 4 ? 56 : 72;
  const total = n * boxH + (n - 1) * gap;
  const top0 = Math.round(330 + (820 - total) / 2);
  return (
    <AbsoluteFill>
      {nodes.map((nd, i) => {
        const t0 = i * step;
        const pop = spring({ frame: local - t0, fps, config: { damping: 13, stiffness: 150 } });
        const y = top0 + i * (boxH + gap);
        const isAlert = diagram.alert === i;
        const color = isAlert ? theme.red : theme.yellow;
        const arrowProg = i < n - 1 ? interpolate(local, [t0 + 6, t0 + step], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) : 0;
        return (
          <div key={i}>
            <div
              style={{
                position: 'absolute', left: 140, right: 140, top: y, height: boxH, borderRadius: 36,
                background: 'rgba(10,20,40,0.82)', border: `6px solid ${color}`,
                boxShadow: `0 0 ${isAlert ? 50 : 30}px ${isAlert ? 'rgba(255,59,48,0.55)' : 'rgba(255,214,10,0.35)'}`,
                display: 'flex', alignItems: 'center', gap: 28, padding: '0 40px',
                transform: `scale(${0.6 + 0.4 * pop})`, opacity: pop,
              }}
            >
              <Glyph value={nd.icon} size={boxH * 0.6} color={isAlert ? theme.red : theme.yellow} />
              <span style={{ fontSize: nd.label.length > 12 ? 56 : 66, fontWeight: 800, color: theme.white, lineHeight: 1.1 }}>{nd.label}</span>
            </div>
            {i < n - 1 && (
              <>
                <div style={{ position: 'absolute', left: 536, top: y + boxH + 8, width: 8, height: (gap - 16) * arrowProg, background: theme.white, borderRadius: 4, opacity: 0.85 }} />
                <div
                  style={{
                    position: 'absolute', left: 522, top: y + boxH + gap - 30, width: 0, height: 0,
                    borderLeft: '18px solid transparent', borderRight: '18px solid transparent', borderTop: `24px solid ${theme.white}`,
                    opacity: arrowProg >= 1 ? 0.85 : 0,
                  }}
                />
                {arrowProg > 0 && arrowProg < 1 && (
                  <div style={{ position: 'absolute', left: 528, top: y + boxH + 8 + (gap - 16) * arrowProg - 12, width: 24, height: 24, borderRadius: 12, background: color, boxShadow: `0 0 24px ${color}` }} />
                )}
              </>
            )}
          </div>
        );
      })}
    </AbsoluteFill>
  );
};

// ---------- app screen (real product screenshots with camera moves) ----------
// The screenshot sits in a window on a dark purple background (or a looping video), and the
// camera eases between focus keyframes {at (0-1 of the scene), cx, cy (centre, 0-1), w (width shown, 0-1)}.
// Highlights {x, y, w, h (0-1 of the image), at, until, label} draw a glowing box with a label chip.
export const SCREEN_BOX = { x: 40, y: 380, w: 1000, h: 1040 };

function cameraAt(keys, t) {
  const k = [...keys].sort((a, b) => a.at - b.at);
  if (t <= k[0].at) return k[0];
  for (let i = 0; i < k.length - 1; i++) {
    const a = k[i];
    const b = k[i + 1];
    if (t <= b.at) {
      const p = Easing.inOut(Easing.cubic)((t - a.at) / Math.max(0.001, b.at - a.at));
      return { cx: a.cx + (b.cx - a.cx) * p, cy: a.cy + (b.cy - a.cy) * p, w: a.w + (b.w - a.w) * p };
    }
  }
  return k[k.length - 1];
}

export const Screen = ({ screen, from, to }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const local = frame - from;
  const t = Math.min(1, Math.max(0, local / Math.max(1, to - from)));
  const [iw, ih] = screen.size;
  const B = SCREEN_BOX;
  const cam = cameraAt(screen.focus, t);
  const scale = B.w / (cam.w * iw);
  // The window shrinks to the picture's height (no empty bands) and stays centred in its area;
  // the camera never pans past the picture's edges.
  const panelH = Math.min(B.h, ih * scale);
  const top = B.y + (B.h - panelH) / 2;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const tx = clamp(B.w / 2 - cam.cx * iw * scale, Math.min(0, B.w - iw * scale), 0);
  const ty = clamp(panelH / 2 - cam.cy * ih * scale, Math.min(0, panelH - ih * scale), 0);
  const pop = spring({ frame: local, fps, config: { damping: 16, stiffness: 120 } });
  return (
    <AbsoluteFill>
      {screen.bg ? (
        <AbsoluteFill>
          <Loop durationInFrames={240}>
            <OffthreadVideo src={staticFile(screen.bg)} muted style={{ width: '100%', height: '100%', objectFit: 'cover', filter: 'brightness(0.55) saturate(1.2)' }} />
          </Loop>
        </AbsoluteFill>
      ) : (
        <AbsoluteFill style={{ background: `radial-gradient(120% 70% at 50% 35%, ${theme.bgMid} 0%, ${theme.bgTop} 60%, #05070D 100%)` }} />
      )}
      <div
        style={{
          position: 'absolute', left: B.x, top, width: B.w, height: panelH, borderRadius: 34, overflow: 'hidden',
          background: '#0B0F22', boxShadow: '0 40px 90px rgba(0,0,0,0.55), 0 0 0 2px rgba(150,140,255,0.35)',
          transform: `translateY(${(1 - pop) * 60}px) scale(${0.94 + 0.06 * pop})`, opacity: pop,
        }}
      >
        <Img src={staticFile(screen.file)} style={{ position: 'absolute', left: tx, top: ty, width: iw * scale, height: ih * scale, maxWidth: 'none' }} />
        {(screen.highlights ?? []).map((h, i) => {
          const on = t >= h.at && (h.until == null || t < h.until);
          if (!on) return null;
          const k = spring({ frame: local - Math.round(h.at * (to - from)), fps, config: { damping: 14, stiffness: 140 } });
          const x = tx + h.x * iw * scale - 10;
          const y = ty + h.y * ih * scale - 10;
          const w = h.w * iw * scale + 20;
          const hh = h.h * ih * scale + 20;
          return (
            <div key={i}>
              <div style={{ position: 'absolute', left: x, top: y, width: w, height: hh, borderRadius: 16, border: `5px solid ${theme.yellow}`, boxShadow: `0 0 30px ${theme.yellow}`, opacity: k, transform: `scale(${1.08 - 0.08 * k})` }} />
              {h.label && (
                <div style={{ position: 'absolute', left: Math.max(16, Math.min(B.w - 520, x)), top: h.labelAbove || y + hh + 14 > panelH - 70 ? Math.max(8, y - 84) : y + hh + 14, background: theme.yellow, color: theme.ink, fontWeight: 800, fontSize: 40, padding: '10px 22px', borderRadius: 14, opacity: k, whiteSpace: 'nowrap' }}>
                  {h.label}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

// ---------- icons (Tabler, MIT) ----------
const EMOJI_ICON = {
  '🏦': 'building-bank', '📱': 'device-mobile', '💻': 'device-laptop', '🖥️': 'device-desktop', '🔒': 'lock', '🔐': 'shield-lock',
  '🔑': 'key', '💰': 'coins', '💵': 'cash', '💳': 'credit-card', '📶': 'antenna-bars-5', '🌐': 'world', '☁️': 'cloud', '🧠': 'brain',
  '🤖': 'robot', '🔍': 'search', '👀': 'eye', '⚠️': 'alert-triangle', '✅': 'circle-check', '❌': 'circle-x', '✉️': 'mail', '📧': 'mail',
  '💬': 'message-circle', '📞': 'phone', '🔔': 'bell', '🔗': 'link', '📷': 'camera', '🛡️': 'shield-check', '🪪': 'id', '👤': 'user',
  '👥': 'users', '⏰': 'clock', '🕐': 'clock', '🌙': 'moon', '📊': 'chart-bar', '📈': 'trending-up', '📉': 'trending-down', '🔋': 'battery',
  '⚡': 'bolt', '🚗': 'car', '🛵': 'motorbike', '📍': 'map-pin', '🏠': 'home', '🛒': 'shopping-cart', '📦': 'package', '🐛': 'bug',
  '🦠': 'virus', '🕵️': 'spy', '🔄': 'refresh', '🔁': 'refresh', '🔀': 'arrows-exchange', '🏛️': 'building', '💡': 'bulb', '📄': 'file-text',
  '📰': 'news', '📢': 'speakerphone', '🧾': 'receipt', '🚨': 'alert-circle', '🔥': 'flame', '🎓': 'school', '💼': 'briefcase', '⭐': 'star',
  '📡': 'antenna-bars-5', '🔓': 'lock-open', '🧮': 'calculator', '⏳': 'hourglass', '🗺️': 'map', '🚚': 'truck-delivery',
};
export const iconName = (s = '') => {
  const k = String(s).replace(/^ti:/, '').trim();
  if (ICON_PATHS[k]) return k;
  return EMOJI_ICON[k] ?? EMOJI_ICON[k.replace(/\uFE0F/g, '')] ?? null;
};
export const Icon = ({ name, size = 120, color = theme.white, stroke = 1.8 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round"
    dangerouslySetInnerHTML={{ __html: ICON_PATHS[name] ?? '' }} />
);
// A Tabler icon when we have one for it, otherwise the emoji as text.
export const Glyph = ({ value, size = 120, color }) => {
  const n = iconName(value);
  return n ? <Icon name={n} size={size} color={color ?? theme.white} /> : <span style={{ fontSize: size * 0.9, lineHeight: 1 }}>{value}</span>;
};

// ---------- more scene types ----------
// "flow": the steps appear, then a token (coins) travels down the chain, lighting each step as it arrives.
export const FlowDiagram = ({ diagram, from, to }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const nodes = diagram.nodes.slice(0, 4);
  const n = nodes.length;
  const local = frame - from;
  const dur = Math.max(30, to - from);
  const boxH = 150, gap = n === 4 ? 70 : 96;
  const total = n * boxH + (n - 1) * gap;
  const top0 = Math.round(360 + (800 - total) / 2);
  const travelStart = Math.round(dur * 0.22), travelEnd = Math.round(dur * 0.85);
  const pos = interpolate(local, [travelStart, travelEnd], [0, n - 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.quad) });
  const tokenY = top0 + pos * (boxH + gap) + boxH / 2;
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: 536, top: top0 + boxH / 2, width: 8, height: (n - 1) * (boxH + gap), background: 'rgba(255,255,255,0.18)', borderRadius: 4 }} />
      <div style={{ position: 'absolute', left: 536, top: top0 + boxH / 2, width: 8, height: Math.max(0, tokenY - top0 - boxH / 2), background: theme.yellow, borderRadius: 4, boxShadow: `0 0 18px ${theme.yellow}` }} />
      {nodes.map((nd, i) => {
        const pop = spring({ frame: local - i * 6, fps, config: { damping: 14, stiffness: 140 } });
        const lit = pos >= i - 0.05;
        const y = top0 + i * (boxH + gap);
        return (
          <div key={i} style={{
            position: 'absolute', left: 120, right: 120, top: y, height: boxH, borderRadius: 40, display: 'flex', alignItems: 'center', gap: 30, padding: '0 44px',
            background: lit ? 'rgba(255,255,255,0.10)' : 'rgba(10,15,30,0.75)', border: `6px solid ${lit ? theme.yellow : 'rgba(255,255,255,0.25)'}`,
            boxShadow: lit ? `0 0 34px ${theme.yellow}66` : 'none', transform: `scale(${0.7 + 0.3 * pop})`, opacity: pop,
          }}>
            <Glyph value={nd.icon} size={92} color={lit ? theme.yellow : theme.white} />
            <span style={{ fontSize: nd.label.length > 12 ? 56 : 66, fontWeight: 800, color: theme.white, lineHeight: 1.1 }}>{nd.label}</span>
          </div>
        );
      })}
      {local >= travelStart - 4 && local <= travelEnd + 10 && (
        <div style={{ position: 'absolute', left: 540 - 46, top: tokenY - 46, width: 92, height: 92, borderRadius: 46, background: theme.yellow, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: `0 0 40px ${theme.yellow}` }}>
          <Icon name={diagram.token ?? 'coins'} size={58} color={theme.ink} stroke={2.2} />
        </div>
      )}
    </AbsoluteFill>
  );
};

// "steps": a checklist; each row slides in and gets a tick.
export const StepsDiagram = ({ diagram, from, to }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const nodes = diagram.nodes.slice(0, 4);
  const n = nodes.length;
  const local = frame - from;
  const step = Math.max(14, Math.floor((to - from) * 0.7 / n));
  const rowH = 160, gap = 40;
  const top0 = Math.round(380 + (780 - (n * rowH + (n - 1) * gap)) / 2);
  return (
    <AbsoluteFill>
      {nodes.map((nd, i) => {
        const t0 = i * step;
        const k = spring({ frame: local - t0, fps, config: { damping: 15, stiffness: 130 } });
        const tick = spring({ frame: local - t0 - 10, fps, config: { damping: 12, stiffness: 180 } });
        const alert = diagram.alert === i;
        return (
          <div key={i} style={{ position: 'absolute', left: 90, right: 90, top: top0 + i * (rowH + gap), height: rowH, display: 'flex', alignItems: 'center', gap: 34,
            background: 'rgba(8,12,24,0.78)', borderRadius: 34, padding: '0 40px', borderLeft: `14px solid ${alert ? theme.red : theme.yellow}`,
            transform: `translateX(${(1 - k) * -140}px)`, opacity: k }}>
            <div style={{ width: 104, height: 104, borderRadius: 52, background: 'rgba(255,255,255,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
              <Glyph value={nd.icon} size={66} color={alert ? theme.red : theme.yellow} />
            </div>
            <span style={{ flex: 1, fontSize: nd.label.length > 12 ? 54 : 62, fontWeight: 800, color: theme.white, lineHeight: 1.1 }}>{nd.label}</span>
            <div style={{ transform: `scale(${tick})`, opacity: tick }}><Icon name={alert ? 'alert-triangle' : 'circle-check'} size={74} color={alert ? theme.red : theme.yellow} stroke={2.2} /></div>
          </div>
        );
      })}
    </AbsoluteFill>
  );
};

// "counter": a big number counting up (diagram.from -> diagram.to), with the first node's icon and label.
export const CounterDiagram = ({ diagram, from, to }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const local = frame - from;
  const a = Number(diagram.from ?? 0), b = Number(diagram.to ?? 0);
  const v = interpolate(local, [6, Math.max(20, (to - from) * 0.6)], [a, b], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });
  const pop = spring({ frame: local, fps, config: { damping: 14, stiffness: 120 } });
  const nd = diagram.nodes[0] ?? { icon: '📈', label: '' };
  const fmt = Math.round(v).toLocaleString('en-IN');
  return (
    <AbsoluteFill style={{ alignItems: 'center' }}>
      <div style={{ position: 'absolute', top: 470, transform: `scale(${0.7 + 0.3 * pop})`, opacity: pop }}><Glyph value={nd.icon} size={170} color={theme.yellow} /></div>
      <div style={{ position: 'absolute', top: 690, fontSize: fmt.length > 7 ? 190 : 230, fontWeight: 900, color: theme.white, lineHeight: 1, ...strokeText(6) }}>
        {diagram.prefix ?? ''}{fmt}{diagram.suffix ?? ''}
      </div>
      <div style={{ position: 'absolute', top: 960, fontSize: 64, fontWeight: 800, color: theme.ink, background: theme.yellow, padding: '10px 34px', borderRadius: 20, opacity: pop }}>{nd.label}</div>
      {diagram.nodes[1] && (
        <div style={{ position: 'absolute', top: 1070, fontSize: 52, fontWeight: 700, color: theme.white, opacity: interpolate(local, [(to - from) * 0.6, (to - from) * 0.7], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) }}>{diagram.nodes[1].label}</div>
      )}
    </AbsoluteFill>
  );
};
