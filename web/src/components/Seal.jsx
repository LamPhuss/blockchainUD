// Square seal with carved (白文) characters: the Sealpad mark. Geometry shared with ../shared/ink-core.js.
import { useId, useMemo } from 'react';
import { sealEdge } from '../../../shared/ink-core.js';

/** chars: 1, 2 or 4 characters (Latin works too, e.g. a token symbol). */
export function Seal({ chars = '印台', size = 40, seed = 7, ghost = false, num, blank = false, ring = false, title, className = '' }) {
  const uid = useId().replace(/[:]/g, '');
  const edge = useMemo(() => sealEdge(seed), [seed]);
  const small = size < 48;
  const list = [...(chars || '')];

  if (blank) {
    return (
      <svg className={`seal seal--blank ${className}`} width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={title || `BAIDAO ${num || ''}`}>
        <path d={edge} fill="none" stroke="currentColor" strokeWidth="1.4" strokeDasharray="3 3.5" />
        <rect x="16" y="14" width="30" height="52" fill="none" stroke="currentColor" strokeWidth=".8" opacity=".55" />
        <rect x="54" y="14" width="30" height="52" fill="none" stroke="currentColor" strokeWidth=".8" opacity=".55" />
        {num && (
          <text x="50" y="84" textAnchor="middle" dominantBaseline="central" fontFamily="'JetBrains Mono', monospace" fontSize="15" fill="currentColor" letterSpacing="3">{num}</text>
        )}
      </svg>
    );
  }

  const top = num ? 6 : 0; // glyph area shrinks when a number band is carved below
  const h = num ? 68 : 100;
  let glyphs;
  if (list.length === 1) {
    glyphs = <text x="50" y={top + h / 2 + 3} fontSize={num ? 56 : 70} textAnchor="middle" dominantBaseline="central">{list[0]}</text>;
  } else if (list.length === 2) {
    const cy = top + h / 2;
    const sy = num ? 1.3 : 1.72;
    glyphs = (
      <g transform={`translate(0 ${cy}) scale(1 ${sy}) translate(0 ${-cy})`}>
        <text x="29" y={cy + 0.5} fontSize="41" textAnchor="middle" dominantBaseline="central">{list[0]}</text>
        <text x="71" y={cy + 0.5} fontSize="41" textAnchor="middle" dominantBaseline="central">{list[1]}</text>
      </g>
    );
  } else {
    const pos = [[29, 29], [71, 29], [29, 71], [71, 71]];
    glyphs = list.slice(0, 4).map((c, i) => (
      <text key={i} x={pos[i][0]} y={pos[i][1] + 1} fontSize="38" textAnchor="middle" dominantBaseline="central">{c}</text>
    ));
  }
  return (
    <svg className={`seal ${ghost ? 'seal--ghost' : ''} ${ring ? 'seal--ring' : ''} ${className}`} width={size} height={size} viewBox={ring ? '-9 -9 118 118' : '0 0 100 100'} role="img" aria-label={title || chars}>
      {ring && <path d={edge} transform="translate(50 50) scale(1.13) translate(-50 -50)" fill="none" stroke="currentColor" strokeWidth={small ? 3 : 1.6} />}
      <defs>
        <filter id={`w${uid}`} x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency={small ? 1.4 : 0.85} numOctaves="2" seed={seed} result="n" />
          <feColorMatrix in="n" type="matrix" values={small ? '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2 1.9' : '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -3.2 2.45'} result="speck" />
          <feComposite in="SourceGraphic" in2="speck" operator="in" result="worn" />
          <feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves="2" seed={seed + 3} result="warp" />
          <feDisplacementMap in="worn" in2="warp" scale={small ? 0.8 : 2.6} xChannelSelector="R" yChannelSelector="G" />
        </filter>
        <mask id={`m${uid}`}>
          <path d={edge} fill="#fff" />
          <g fill="#000" fontFamily="'Noto Serif SC', 'Songti SC', serif" fontWeight={small ? 600 : 900}>{glyphs}</g>
          {num && (
            <>
              <rect x="10" y="77.5" width="80" height="1.6" fill="#000" />
              <text x="50" y="87.5" textAnchor="middle" dominantBaseline="central" fill="#000" fontFamily="'JetBrains Mono', monospace" fontWeight="700" fontSize="14.5" letterSpacing="3.5">{num}</text>
            </>
          )}
        </mask>
      </defs>
      <g filter={`url(#w${uid})`}>
        <rect width="100" height="100" fill="currentColor" mask={`url(#m${uid})`} />
      </g>
    </svg>
  );
}
