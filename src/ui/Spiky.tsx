import { SPIKY_EYES, SPIKY_VIEW, spikyPath } from '../visual/mascot';

const BODY = spikyPath();
const { w, h } = SPIKY_VIEW;
const { y: ey, left, right } = SPIKY_EYES;

/* The creature itself. It is posed every frame by useVisual (see Dancer), straight on the
   elements below: .spiky__rig (hop, lean, squash), .spiky__body (spikes), .spiky__eyes (blink). */
export const Spiky = () => (
  <svg className="spiky" viewBox={`0 0 ${w} ${h}`} aria-hidden="true" focusable="false">
    <g className="spiky__rig">
      <path className="spiky__body" d={BODY} />
      <g className="spiky__eyes">
        <ellipse cx={left} cy={ey} rx="2" ry="3.4" />
        <ellipse cx={right} cy={ey} rx="2" ry="3.4" />
      </g>
      <g className="spiky__happy">
        <path d={`M${left - 2.4} ${ey + 1.2} Q${left} ${ey - 2.6} ${left + 2.4} ${ey + 1.2}`} />
        <path d={`M${right - 2.4} ${ey + 1.2} Q${right} ${ey - 2.6} ${right + 2.4} ${ey + 1.2}`} />
      </g>
      <path className="spiky__mouth" d="M31 32.6l3.6 3.6M34.6 32.6l-3.6 3.6" />
    </g>
  </svg>
);
