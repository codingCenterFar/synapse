import { memo, useId } from 'react';

// Decorative glassware for an independent record. Linked experiments show
// their actual target structure instead.
export const LabGlass = memo(function LabGlass() {
  const id = 'glass' + useId().replace(/:/g, '');
  const paint = (name: string) => 'url(#' + id + name + ')';
  const wall =
    'M139 38 V83 Q139 89 135 96 L87 176 C75 197 107 212 162 212 S249 197 237 176 L189 96 Q185 89 185 83 V38';
  return (
    <svg viewBox="0 0 336 236" aria-hidden="true" className="exp-glass">
      <defs>
        <linearGradient id={id + 'wall'}>
          <stop stopColor="#98e5ff" stopOpacity=".77" />
          <stop offset=".055" stopColor="#5bb8ff" stopOpacity=".18" />
          <stop offset=".14" stopColor="#cef9ff" stopOpacity=".48" />
          <stop offset=".29" stopColor="#66c6f3" stopOpacity=".18" />
          <stop offset=".46" stopColor="#78bdff" stopOpacity=".06" />
          <stop offset=".68" stopColor="#7698ff" stopOpacity=".16" />
          <stop offset=".82" stopColor="#bbc4ff" stopOpacity=".52" />
          <stop offset=".9" stopColor="#5453be" stopOpacity=".31" />
          <stop offset="1" stopColor="#c3beff" stopOpacity=".84" />
        </linearGradient>
        <linearGradient id={id + 'liquid'} x1=".09" y1=".05" x2=".88" y2=".99">
          <stop stopColor="#6cfcf4" />
          <stop offset=".35" stopColor="#159bcc" />
          <stop offset=".73" stopColor="#454ed2" />
          <stop offset="1" stopColor="#8b63ed" />
        </linearGradient>
        <linearGradient id={id + 'surface'} x1="0" y1="0" x2=".1" y2="1">
          <stop stopColor="#289bc8" />
          <stop offset="1" stopColor="#66ffeb" />
        </linearGradient>
        <linearGradient id={id + 'shine'} x1="0" y1="0" x2="1" y2=".25">
          <stop stopColor="#e8ffff" />
          <stop offset=".42" stopColor="#b5f3ff" stopOpacity=".2" />
          <stop offset="1" stopColor="#e6e3ff" />
        </linearGradient>
        <radialGradient id={id + 'base'}>
          <stop stopColor="#33e3ef" stopOpacity=".55" />
          <stop offset="1" stopColor="#5ea6ff" stopOpacity="0" />
        </radialGradient>
        <g id={id + 'tube'} strokeWidth="1">
          <path d="M-12 0V121a12 12 0 0 0 24 0V0" fill={paint('wall')} stroke="#a5d1fc" />
          <ellipse rx="13.5" ry="4.2" stroke="#e0f6ff" fill={paint('wall')} />
          <path d="M-9 61V120a9 9 0 0 0 18 0V61Z" fill="currentColor" opacity=".8" />
          <ellipse rx="9" ry="2.8" cy="61" fill="#f0ffff" opacity=".58" />
          <path
            d="M-7 8V117 M10 15H3M10 25H5M10 35H3M10 45H5"
            stroke="white"
            opacity=".74"
            strokeLinecap="round"
          />
        </g>
      </defs>
      <g fill="none" stroke="#a0deff" strokeWidth=".8">
        <ellipse cx="162" cy="191" rx="126" ry="35" opacity=".28" strokeDasharray="3 5" />
        <ellipse cx="162" cy="191" rx="107" ry="29" opacity=".53" />
        <ellipse cx="162" cy="191" rx="91" ry="25" fill={paint('base')} opacity=".85" />
        <path d="M37 131h40l17-17 M224 58l18-18h42 M65 74h43l12-12" opacity=".55" />
        <g fill="#a0deff">
          <circle cx="94" cy="114" r="2" />
          <circle cx="224" cy="58" r="2" />
          <circle cx="120" cy="62" r="2" />
        </g>
      </g>
      <g opacity=".85">
        <use href={'#' + id + 'tube'} transform="translate(225 66) rotate(-12) scale(.85)" color="#8e6dff" />
        <use href={'#' + id + 'tube'} transform="translate(278 95) rotate(12) scale(.67)" color="#3bc9e4" />
        <path d="M205 152l68-3 17 6-72 4z" fill="#a9c9fc" opacity=".52" />
        <path d="M218 159l72-4v5l-72 4z" fill="#93a0ff" />
      </g>
      <path d={wall} stroke={paint('shine')} strokeWidth="1.6" fill={paint('wall')} />
      <ellipse cx="162" cy="185" rx="73" ry="21" fill="none" stroke="#88e5ff" strokeWidth="2" opacity=".5" />
      <path d="M116 136L92 177C82 194 119 205 162 205S242 194 232 177L208 136Z" fill={paint('liquid')} />
      <path d="M93 179Q137 212 232 178 Q219 207 153 204 Q93 201 93 179" fill="#0c409c" opacity=".35" />
      <ellipse
        cx="162"
        cy="136"
        rx="46"
        ry="12.5"
        fill={paint('surface')}
        stroke="#c0fcff"
        strokeWidth="1.3"
      />
      <path
        d="M139 39V84Q139 90 134 97L87 177Q79 192 106 204L158 211 Q98 199 100 185 L143 96Q147 88 147 80V39Z"
        fill="#bfffff"
        opacity=".2"
      />
      <path
        d="M149 43V83Q149 90 144 101L108 175"
        fill="none"
        stroke="#e9ffff"
        strokeWidth="5.8"
        opacity=".57"
        strokeLinecap="round"
      />
      <path
        d="M155 45V84Q155 90 151 99L138 127M112 192Q123 200 148 201 M182 43V80Q182 90 187 98L219 156"
        fill="none"
        stroke="#ecffff"
        strokeWidth="1.7"
        opacity=".7"
        strokeLinecap="round"
      />
      <path d="M136 32v7c1 8 50 8 52 0v-7" stroke="#c0dfff" fill={paint('wall')} />
      <ellipse cx="162" cy="32" rx="26" ry="7.3" stroke="#e3fbff" strokeWidth="2" fill={paint('wall')} />
      <ellipse cx="162" cy="32" rx="21" ry="4" stroke="#a0c9ff" fill="#091b45" fillOpacity=".45" />
      <path
        d="M181 53h-11m11 9h-6m6 9h-11m11 9h-6m10 14h-15m21 10h-10m17 11h-19m25 10h-9m21 31h-17m23 10h-10m16 10h-18"
        fill="none"
        stroke="#e4f7ff"
        strokeWidth="1.55"
        strokeLinecap="round"
      />
      {[
        [127, 181, 3],
        [155, 170, 5],
        [173, 187, 2],
        [141, 150, 2.4],
        [195, 164, 3.4],
        [166, 120, 2.3],
        [157, 99, 4],
        [166, 81, 2.1],
        [175, 149, 2.8],
      ].map(([cx, cy, r], i) => (
        <circle
          key={i}
          cx={cx}
          cy={cy}
          r={r}
          stroke="#bcfaff"
          strokeWidth=".9"
          fill={paint('wall')}
          opacity=".79"
          className="exp-bubble"
          style={{ animationDelay: -i * 0.86 + 's' }}
        />
      ))}
    </svg>
  );
});
