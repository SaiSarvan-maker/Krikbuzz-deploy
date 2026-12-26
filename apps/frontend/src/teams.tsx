export const IPL = [
  ['csk','Chennai Super Kings'], ['dc','Delhi Capitals'], ['gt','Gujarat Titans'],
  ['kkr','Kolkata Knight Riders'], ['lsg','Lucknow Super Giants'], ['mi','Mumbai Indians'],
  ['pbks','Punjab Kings'], ['rr','Rajasthan Royals'], ['rcb','Royal Challengers Bengaluru'], ['srh','Sunrisers Hyderabad']
] as const;
export const INTERNATIONAL = [
  ['ind','India'], ['aus','Australia'], ['eng','England'], ['sa','South Africa'],
  ['nz','New Zealand'], ['pak','Pakistan'], ['sl','Sri Lanka'], ['wi','West Indies'],
  ['ban','Bangladesh'], ['afg','Afghanistan'], ['zim','Zimbabwe'], ['ire','Ireland'],
  ['ned','Netherlands'], ['usa','United States'], ['uae','United Arab Emirates'],
  ['scot','Scotland'], ['nep','Nepal'], ['nam','Namibia']
] as const;
const nationalCrests: Record<string,string> = {
  ind:'crest-ind.svg', aus:'crest-aus.svg', sa:'crest-sa.svg', nz:'crest-nz.png',
  pak:'crest-pak.png', sl:'crest-sl.svg', ban:'crest-ban.svg', afg:'crest-afg.jpg',
  zim:'crest-zim.svg', ire:'crest-ire.svg', usa:'crest-usa.svg', uae:'crest-uae.svg',
  nam:'crest-nam.jpg'
};

export function Crest({ side, size = 72 }: { side: string; size?: number }) {
  const tide = side === 'tide';
  return <svg className="demo-crest" width={size} height={size} viewBox="0 0 100 110" role="img" aria-label={tide ? 'Malabar Tide crest' : 'Deccan Voltage crest'}>
    <path d="M8 12 50 3 92 12 88 63Q83 88 50 106 17 88 12 63Z" fill={tide?'#155b83':'#8e1837'} stroke="#fffaf0" strokeWidth="3"/>
    <path d="M15 18 50 10 85 18 81 61Q77 80 50 97 23 80 19 61Z" fill="none" stroke="#f1d49c" strokeWidth="2"/>
    {tide ? <g fill="none" stroke="#fff7e3" strokeWidth="5" strokeLinecap="round"><path d="M25 42Q36 31 48 42T75 40"/><path d="M25 55Q36 44 48 55T75 53"/><path d="M30 68Q41 57 52 68T70 66"/></g>
      : <path d="M55 22 32 54 48 54 42 79 71 43 54 43Z" fill="#ffe2a1" stroke="#fff7e3" strokeWidth="2"/>}
    <text x="50" y="89" textAnchor="middle" fill="#fff7e3" fontSize="10" fontWeight="900" letterSpacing="2">{tide?'MT':'DV'}</text>
  </svg>;
}

export function TeamArchive({ close }: { close: () => void }) {
  return <div className="modal-backdrop" onClick={close}><section className="archive" role="dialog" aria-modal="true" aria-label="Team crest archive" onClick={e=>e.stopPropagation()}>
    <div className="archive-head"><div><span className="kicker">THE CLUB REGISTER</span><h2>Team crests</h2></div><button onClick={close} aria-label="Close team archive">✕</button></div>
    {([['Indian Premier League','ipl',IPL],['International cricket','intl',INTERNATIONAL]] as const).map(([title,prefix,teams])=>
      <div key={prefix}><h3>{title}</h3><div className="crest-grid">{teams.map(([code,name])=><div className="crest-item" key={code}><img src={'/teams/'+(prefix==='intl' && nationalCrests[code] ? nationalCrests[code] : prefix+'-'+code+'.png')} alt="" loading="lazy"/><span>{name}</span></div>)}</div></div>)}
    <p className="archive-note">Team marks belong to their respective owners. The live demo uses fictional teams.</p>
  </section></div>;
}
