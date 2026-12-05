const L=h=>{h=h.replace('#','');const c=[0,2,4].map(i=>parseInt(h.substr(i,2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2]};
const R=(a,b)=>{const x=L(a),y=L(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
const T={
 light:{desk:'#E3E6E0',raised:'#F2F4EF',sunk:'#D8DCD5',ink:'#1B2420',ink2:'#4A5550',accent:'#2C47B8',onAccent:'#FFFFFF',accentHover:'#233A9A',warn:'#7A500E',danger:'#A63E29',ok:'#2F6B33',ruleStrong:"#727D75",paper:'#FFFFFF',pInk:'#24211E',pInk2:'#514941',selRow:'#D5DBEF'},
 dark:{desk:'#1F2523',raised:'#29302D',sunk:'#181D1B',ink:'#E4E9E4',ink2:'#A3AEA8',accent:'#93A8FF',onAccent:'#0F1A45',accentHover:'#AFBEFF',warn:'#E8B45A',danger:'#F08A74',ok:'#8CC88A',ruleStrong:'#6F7A74',paper:'#E9ECE6',pInk:'#24211E',pInk2:'#514941',selRow:'#2B3550'}};
const out={};
for(const [n,t] of Object.entries(T)){const rows=[];
 const P=(fg,bg,need=4.5)=>rows.push([fg,bg,t[fg],t[bg],R(t[fg],t[bg]).toFixed(2),need,R(t[fg],t[bg])>=need?'pass':'FAIL']);
 for(const bg of ['desk','raised','sunk','selRow']){P('ink',bg);P('ink2',bg);P('accent',bg);P('warn',bg);P('danger',bg);}
 P('onAccent','accent');P('onAccent','accentHover');P('ok','desk',3);P('ruleStrong','desk',3);P('ruleStrong','raised',3);
 P('pInk','paper');P('pInk2','paper');
 rows.push(['accent-ink','paper','#2C47B8',t.paper,R('#2C47B8',t.paper).toFixed(2),4.5,R('#2C47B8',t.paper)>=4.5?'pass':'FAIL']);
 rows.push(['hot-on-paper','paper','#A8701A',t.paper,R('#A8701A',t.paper).toFixed(2),3,'(ring, non-text)']);
 out[n]=rows; console.log('\n'+n); rows.forEach(r=>console.log(r.join('\t')));}
require('fs').writeFileSync('contrast.json',JSON.stringify(out,null,1));
