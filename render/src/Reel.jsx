import { AbsoluteFill, Audio, interpolate, Sequence, staticFile, useCurrentFrame } from 'remotion';
import { useBrandFonts } from './fonts.js';
import { theme } from './theme.js';
import { applyLook } from './theme.js';
import { Background, BRoll, Captions, CounterDiagram, Diagram, FlowDiagram, GraphicScene, StepsDiagram, HookTitle, iconFor, NameTag, Outro, ProgressBar, SceneText, Screen, TopicHeader } from './parts.jsx';

// Clips-only reel: every scene is a full-screen stock clip (or the brand
// background with the scene text if no clip was found). Puran appears only
// through his voice and the name tag / outro.
export const Reel = ({ timeline }) => {
  useBrandFonts();
  const frame = useCurrentFrame();
  const t = timeline;
  applyLook(t.look ?? 0); // this reel's colours (rotates between reels)
  const inOutro = frame >= t.outroFrom;
  const scene = t.scenes.find((s) => frame >= s.from && frame < s.to) ?? t.scenes[t.scenes.length - 1];
  const shot = scene?.shots?.find((x) => frame >= x.from && frame < x.to) ?? (scene?.broll ? { ...scene.broll, from: scene.from, to: scene.to } : null);
  const hookTo = t.hookTo ?? 0;

  // Music only after the voice ends (the outro card), so it never competes with speech.
  const musicVolume = (f) => interpolate(f, [0, 12, t.durationInFrames - t.outroFrom - 12, t.durationInFrames - t.outroFrom], [0, t.musicVolume ?? 0.18, t.musicVolume ?? 0.18, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  return (
    <AbsoluteFill style={{ fontFamily: theme.font, overflow: 'hidden' }}>
      <Background />
      {t.voiceFile && <Audio src={staticFile(t.voiceFile)} />}
      {t.musicFile && (
        <Sequence from={t.outroFrom} layout="none">
          <Audio src={staticFile(t.musicFile)} volume={musicVolume} />
        </Sequence>
      )}
      {(t.sfx ?? []).map((x, i) => (
        <Sequence key={`sfx${i}`} from={x.from} durationInFrames={45} layout="none">
          <Audio src={staticFile(x.file)} volume={x.volume} />
        </Sequence>
      ))}

      {!inOutro && (
        <>
          {scene?.screen && <Screen key={`s${scene.no}`} screen={scene.screen} from={scene.from} to={scene.to} />}
          {scene?.diagram && (() => {
            const D = { flow: FlowDiagram, steps: StepsDiagram, counter: CounterDiagram }[scene.diagram.style] ?? Diagram;
            return <D key={`d${scene.no}`} diagram={scene.diagram} from={scene.from} to={scene.to} />;
          })()}
          {!scene?.diagram && shot && shot.type === 'graphic' && <GraphicScene key={`gs${shot.from}`} emoji={shot.emoji} from={shot.from} />}
          {!scene?.diagram && shot && shot.type !== 'graphic' && <BRoll key={`b${shot.file}${shot.from}`} broll={shot} from={shot.resume ? scene.from : shot.from} to={shot.to} />}
          {!scene?.diagram && !shot && scene?.graphic && <GraphicScene key={`g${scene.no}`} emoji={scene.graphic} from={scene.from} />}
          <TopicHeader icon={iconFor(t.cover.icon)} text={t.cover.headline_lines.join(' ')} />
          <NameTag />
          {scene && frame >= hookTo && !scene.diagram && <SceneText key={scene.no} text={scene.onScreen} from={Math.max(scene.from, hookTo)} />}
          {frame < hookTo && <HookTitle lines={t.cover.headline_lines} highlight={t.cover.highlight_word} accent={t.cover.accent_word} to={hookTo} />}
          <Captions chunks={t.chunks} top={scene?.screen ? 1450 : 1180} compact={t.captionStyle === 'compact'} />
        </>
      )}

      {inOutro && <Outro from={t.outroFrom} />}
      <ProgressBar total={t.durationInFrames} />
    </AbsoluteFill>
  );
};
