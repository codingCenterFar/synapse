import { memo, useId } from 'react';

// A lobed ribbon in projection. All gradient IDs are scoped to this assistant.
export const Orb = memo(function Orb({ small = false }: { small?: boolean }) {
  const id = 'syn-orb-' + useId().replace(/:/g, '');
  const strands = Array.from({ length: small ? 9 : 32 }, (_, i) => {
    const t = i / (small ? 9 : 32),
      a = t * Math.PI * 2;
    let d = '';
    for (let j = 0; j <= 92; j++) {
      const p = (j / 92) * Math.PI * 2;
      const radius = 35 + 7 * Math.sin(3 * p + a) + 2.4 * Math.cos(p * 2 - a);
      const x = 54 + radius * Math.cos(p) + 6 * Math.cos(a);
      const y = 54 + radius * Math.sin(p) + 7 * Math.sin(a);
      d += (j ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
    }
    return <path key={i} d={d + 'Z'} opacity={small ? 0.83 : 0.25 + 0.45 * Math.sin(t * 3.14) ** 2} />;
  });
  return (
    <svg aria-hidden="true" className={small ? 'ai-orb mini' : 'ai-orb'} viewBox="0 0 108 108" fill="none">
      <defs>
        <linearGradient id={id} x1=".1" x2=".88" y1=".2" y2=".85">
          <stop stopColor="#5cf9dc" />
          <stop offset=".44" stopColor="#81b9ff" />
          <stop offset=".79" stopColor="#9473ff" />
          <stop offset="1" stopColor="#d2bcff" />
        </linearGradient>
      </defs>
      <g className="ai-strands" stroke={'url(#' + id + ')'} strokeWidth={small ? 3.2 : 0.9}>
        {strands}
      </g>
      <path fill={'url(#' + id + ')'} d="M54 33Q55 52 75 54Q55 56 54 75Q52 56 33 54Q52 52 54 33Z" />
      <circle cx="67" cy="40" r="2.6" fill="currentColor" />
    </svg>
  );
});
