import { Composition, Still } from 'remotion';
import { Reel } from './Reel.jsx';
import { Cover } from './Cover.jsx';
import { theme } from './theme.js';
import sample from './sample-timeline.json';

export const Root = () => (
  <>
    <Composition
      id="Reel"
      component={Reel}
      width={theme.width}
      height={theme.height}
      fps={theme.fps}
      durationInFrames={sample.durationInFrames}
      defaultProps={{ timeline: sample }}
      calculateMetadata={({ props }) => ({ durationInFrames: props.timeline.durationInFrames })}
    />
    <Still id="Cover" component={Cover} width={theme.width} height={theme.height} defaultProps={{ timeline: sample }} />
  </>
);
