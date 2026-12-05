const fs=require('fs');
let s=fs.readFileSync('schem.svg','utf8');
s=s.replace(/viewBox="[^"]*" width="\d+" height="\d+"/,'viewBox="80 60 850 545" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Schematic: 9 V battery V1, switch S1, resistor R1 330 ohm, red LED D1, ground"');
s=s.replace('<rect x="20" y="20" width="941" height="605" fill="#ffffff" stroke="none"/>','');
const grid='<defs><pattern id="gMinor" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" class="paper-grid-minor" vector-effect="non-scaling-stroke"/></pattern><pattern id="gMajor" width="100" height="100" patternUnits="userSpaceOnUse"><rect width="100" height="100" fill="url(#gMinor)"/><path d="M100 0H0V100" fill="none" class="paper-grid-major" vector-effect="non-scaling-stroke"/></pattern></defs><rect class="grid" x="-3000" y="-3000" width="7000" height="7000" fill="url(#gMajor)"/>';
s=s.replace(/(<svg[^>]*>)/,'$1'+grid);
s=s.replace('class="comp" data-id="R1"','class="comp sel" data-id="R1"').replace('class="lbl" data-id="R1"','class="lbl sel" data-id="R1"');
const col={0:'rgb(46,158,82)',1:'rgb(46,158,82)',2:'rgb(119,138,119)',3:'rgb(138,133,128)',4:'rgb(138,133,128)',5:'rgb(138,133,128)'};
s=s.replace(/<polyline class="wire" data-w="(\d)"/g,(m,i)=>`<polyline class="wire" data-w="${i}" style="stroke:${col[i]};stroke-width:3"`);
const flows=['140,260 140,140 280,140','400,140 480,140','600,140 740,140 740,260','740,380 740,500 440,500','440,500 140,500 140,380'];
const layer='<g class="sim-layer">'+flows.map(p=>`<polyline class="sim-flow" points="${p}"/>`).join('')+
 '<text class="sim-v" x="210" y="128" text-anchor="middle" fill="#1F6E39">9.00 V</text><text class="sim-v" x="670" y="128" text-anchor="middle" fill="#566A56">1.84 V</text></g>';
s=s.replace(/<\/svg>$/,layer+'</svg>');
// the frozen camera frame: a hand-drawn page on a desk
const photo=(id)=>`<svg viewBox="0 0 160 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="dk${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3A3631"/><stop offset="1" stop-color="#23211D"/></linearGradient></defs><rect width="160" height="120" fill="url(#dk${id})"/><polygon points="20,13 141,8 147,109 15,113" fill="#DAD6CB"/><g fill="none" stroke="#45423D" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M41 52 C40.6 42 41.4 36 41 31.5 L58 31"/><path d="M58.5 31.2 l9 -5"/><circle cx="58" cy="31" r="1.3"/><circle cx="69" cy="30.8" r="1.3"/><path d="M70 30.8 L82 30.5 l2 -3 l2.6 6 l2.6 -6 l2.6 6 l2.6 -6 l2 3 L120.5 30 C121 40 120.4 46 120.8 53"/><path d="M114.5 53 h12.6 l-6.3 9.5 z M114.6 62.6 h12.6"/><path d="M124 58 l4 -3 M126 61 l4 -3"/><path d="M120.8 62.6 C121 75 120.6 85 121 91.5 L82 92 L41.4 92.3 C41 80 41.3 72 41 66"/><path d="M34 52.5 h14 M37 56.5 h8 M34 60.5 h14 M37 64.5 h8"/><path d="M81.5 92 v6 M75 98 h13 M77.5 101.5 h8 M80 105 h3"/><circle cx="81.5" cy="92" r="1.5" fill="#45423D"/></g><g fill="#45423D" font-family="Bradley Hand, Segoe Print, cursive" font-size="7"><text x="47" y="60">9V</text><text x="85" y="22">330Ω</text><text x="129" y="70">red</text><text x="58" y="21">S1</text></g></svg>`;
let h=fs.readFileSync('mockup.src.html','utf8').replace('{{SCHEM}}',s).replace('{{SHOT}}',photo('a')).replace('{{THUMB}}',photo('b'));
h=h.replace('<span aria-hidden="true">·</span>','').replace('<path d="M3 3h10v10H3z" opacity=".0"/>','');
fs.writeFileSync('../mockup.html',h);console.log('built',h.length);
