const {chromium}=require('playwright-core');const path=require('path');
(async()=>{const b=await chromium.launch({headless:true});const D='file://'+path.join(__dirname,'..','mockup.html');
const shots=[['shot-light-1440.png',1440,900,'?theme=light'],['shot-dark-1440.png',1440,900,'?theme=dark'],['shot-light-1024.png',1024,700,'?theme=light'],['shot-dark-chat.png',1440,900,'?theme=dark&state=chat']];
for(const [f,w,h,q] of shots){const p=await b.newPage({viewport:{width:w,height:h},deviceScaleFactor:1,reducedMotion:'reduce'});await p.goto(D+q);await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(200);
const fam=await p.evaluate(()=>[document.fonts.check('13px "Atkinson Next"'),document.fonts.check('13px "Atkinson Mono"')]);
await p.screenshot({path:path.join(__dirname,'..',f)});console.log(f,fam);await p.close();}
await b.close();})();
