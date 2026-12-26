import { Crest } from './teams';
export type MomentData = { kind: 'single'|'four'|'six'|'wicket'|'win'|'loss'; side: string; key: number; runs?: number; dismissal?: string };

export function Moment({ moment, resultBadge }: { moment: MomentData; resultBadge?: React.ReactNode }) {
  const { kind, side } = moment;
  if (kind === 'win' || kind === 'loss') return <div className={'moment-result '+kind} aria-hidden="true">
    {kind === 'win' && Array.from({length:40}, (_,i)=><i className="confetti" key={i} style={{'--i':i,'--x':((i*47)%100)+'%','--r':(i*71)+'deg'} as React.CSSProperties}/>)}
    <div className="result-seal">{resultBadge??<Crest side={side} size={78}/>}</div>
    <b>{kind === 'win' ? 'VICTORY' : 'FULL TIME'}</b>
  </div>;
  if (kind === 'single') return <div className="single-flash" aria-hidden="true">+{moment.runs??1}</div>;
  const wicket = kind === 'wicket';
  const caught = wicket && moment.dismissal === 'caught';
  const lbw = wicket && moment.dismissal === 'lbw';
  const path = wicket ? 'M 38 135 Q 175 82 345 125' : kind === 'six'
    ? 'M 38 138 Q 255 -85 492 50' : 'M 38 138 Q 150 68 268 142 Q 370 92 492 143';
  return <div className={'moment-scene '+kind} aria-hidden="true">
    <svg viewBox="0 0 520 190" className="scene-art">
      <defs><pattern id="grass" width="18" height="9" patternUnits="userSpaceOnUse"><path d="M1 8l4-4m7 3 3-3" stroke="#668b62" opacity=".35"/></pattern></defs>
      <path d="M0 148 Q250 117 520 148 V190 H0Z" fill="#284a36"/>
      <path d="M0 148 Q250 117 520 148 V190 H0Z" fill="url(#grass)"/>
      {caught || lbw ? <g transform="translate(332 92)" fill="#f6d796" stroke="#ad7548" strokeWidth="3">
        {caught ? <path d="M0 32Q-8 8 2 5L12 20 9 0Q14 -7 20 1L25 20 26 2Q34 -3 37 7L39 27Q51 12 55 24L40 55 9 58Z"/> : <path d="M8 0h31l-5 37 12 30H13L4 39Z"/>}
      </g> : wicket ? <g transform="translate(336 90)" stroke="#f6d796" strokeWidth="7" strokeLinecap="round">
        <path d="M0 6v63 M19 6v63 M38 6v63"/>
        <g className="bail bail-one"><path d="M-3 3h23"/></g><g className="bail bail-two"><path d="M20 3h21"/></g>
      </g> : <g><path d="M426 99 Q414 141 431 178" fill="none" stroke="#fff4dc" strokeWidth="5"/><path d="M426 99 Q414 141 431 178" fill="none" stroke="#b9232d" strokeWidth="5" strokeDasharray="10 10"/></g>}
      <path d={path} fill="none" stroke="#f9d8a1" strokeWidth="2" strokeDasharray="5 6" opacity=".65"/>
      <g>
        <animateMotion path={path} dur={wicket?'.7s':'1.1s'} fill="freeze"/>
        <circle r="9" fill="#a51e2a" stroke="#f6d6b2" strokeWidth="1.5"/>
        <path d="M-6 -5Q0 0 6 5 M-5 -7Q1 -2 7 3" stroke="#fff5dc" fill="none" strokeWidth="1.2"/>
      </g>
      {wicket && <g className="impact" transform="translate(347 123)" stroke="#f9d072" strokeWidth="3"><path d="M-18 -12l-11 -9 M-7 -20l-3 -14 M8 -18l8 -11 M-20 1l-15 4"/></g>}
    </svg>
    <div className="scene-caption"><span>{wicket?'WICKET':kind==='six'?'SIX':'FOUR'}</span><small>{wicket?(caught?'SAFE HANDS':lbw?'GIVEN LBW':'STUMPS HIT'):kind==='six'?'CLEARS THE ROPE':'BOUNCES TO THE ROPE'}</small></div>
  </div>;
}
