import { chromium } from 'playwright-core'; import http from 'http'; import fs from 'fs'; import path from 'path';
const root=new URL('..',import.meta.url).pathname;
const srv=http.createServer((q,r)=>{const f=path.join(root,q.url.split('?')[0].replace(/\/$/,'/index.html'));if(!fs.existsSync(f)){console.log('404',q.url);r.writeHead(404);return r.end()}
 r.writeHead(200,{'content-type':{'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript'}[path.extname(f)]||'application/octet-stream'});fs.createReadStream(f).pipe(r)}).listen(8123);
const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox']});
const p=await b.newPage({viewport:{width:640,height:420}});
const vu={};p.on('console',m=>{const k=m.text().replace(/0x\w+/,'').slice(0,250);if(['error','warning'].includes(m.type())&&!(vu[k]=(vu[k]||0)+1,vu[k]>1))console.log(m.type(),k)});p.on('pageerror',e=>console.log('PAGEERR',e.stack));
p.on('requestfailed',r=>console.log('FAIL',r.url()));
await p.goto('http://localhost:8123/');await p.waitForTimeout(3000);console.log('plain:',await p.textContent('#etat'));await p.screenshot({path:'0.png'});
await p.goto('http://localhost:8123/?sim=test');await p.waitForFunction(()=>window.demo,null,{timeout:20000});
console.log('sim:',await p.textContent('#etat'));
await p.evaluate(()=>document.getElementById('ar').click());await p.waitForTimeout(6000);
console.log('ips',await p.evaluate(async()=>{const s=demo.renderer.xr.getSession(),t=performance.now();for(let i=0;i<20;i++)await new Promise(r=>s.requestAnimationFrame(r));return 20000/(performance.now()-t)}));
if(0)console.log(await p.evaluate(()=>({etat:document.getElementById('etat').textContent,depth:demo.renderer.xr.hasDepthSensing(),s:[...demo.surfaces.values()].map(s=>[s.nom,s.estPlan,s.collider.isEnabled(),s.groupe.position.toArray().map(x=>+x.toFixed(2)).join()].join('|'))})));
await p.screenshot({path:'1.png'});
globalThis.p=p;
const tap=(ms=80)=>p.evaluate(async ms=>{const c=demo.xrDevice.controllers.right;const s=demo.renderer.xr.getSession(),f=async n=>{while(n--)await new Promise(r=>s.requestAnimationFrame(r))};c.updateButtonValue('trigger',1);await f(2);if(ms>100)await new Promise(r=>setTimeout(r,ms));c.updateButtonValue('trigger',0);await f(4)},ms);
const objs=()=>p.evaluate(()=>demo.objets.map(o=>o.mesh.position.toArray().map(x=>+x.toFixed(3))));
const aim=(fn)=>p.evaluate(fn);
// tirs vers l'avant
await aim(()=>{const c=demo.xrDevice.controllers.right;c.position.set(.25,1.3,-.2);c.quaternion.set(0,0,0,1)});await p.waitForTimeout(300);
await tap();console.log('après tir',await objs());for(let i=0;i<5;i++)await tap();await p.waitForTimeout(4000);console.log('repos balles',await objs());await p.evaluate(()=>{demo.xrDevice.quaternion.set(-.25,0,0,.968)});await p.waitForTimeout(500);await p.screenshot({path:'2.png'});await p.evaluate(()=>{demo.xrDevice.quaternion.set(0,0,0,1)});await p.waitForTimeout(400);
// panneau : vise un bouton
const press=async(px,py)=>{for(let k=0;k<4;k++){const d=await p.evaluate(async([px,py])=>{const {THREE,panneau,xrDevice,mains,renderer}=demo;const s=renderer.xr.getSession(),f=async n=>{while(n--)await new Promise(r=>s.requestAnimationFrame(r))};
 const m=mains.find(m=>m.source?.handedness==='right');const t=panneau.localToWorld(new THREE.Vector3((px/1024-.5)*.5,(.5-py/420)*.205,0));const o=new THREE.Vector3().setFromMatrixPosition(m.visee.matrixWorld),d=new THREE.Vector3(0,0,-1).transformDirection(m.visee.matrixWorld);
 const w=t.clone().sub(o).normalize();const c=xrDevice.controllers.right;const q=new THREE.Quaternion().setFromUnitVectors(d,w).multiply(new THREE.Quaternion(c.quaternion.x,c.quaternion.y,c.quaternion.z,c.quaternion.w));c.quaternion.set(q.x,q.y,q.z,q.w);await f(3);return [d.angleTo(w),o.toArray(),t.toArray(),m.trait.scale.z]},[px,py]);if(k==3)console.log('visée',JSON.stringify(d))}await tap()};
await press(520,90);console.log('genre',await p.evaluate(()=>demo.genre));
await aim(()=>demo.xrDevice.controllers.right.quaternion.set(0,0,0,1));await p.waitForTimeout(300);for(let i=0;i<3;i++)await tap();
await press(850,90);console.log('genre',await p.evaluate(()=>demo.genre));
await aim(()=>demo.xrDevice.controllers.right.quaternion.set(0,0,0,1));await p.waitForTimeout(300);for(let i=0;i<3;i++)await tap();
await p.waitForTimeout(4000);console.log('tout',await objs());
await press(260,235);console.log('scan',await p.evaluate(()=>demo.montrerScan));await p.waitForTimeout(500);await p.screenshot({path:'3.png'});
await press(760,235);console.log('restants',(await objs()).length);
// tenir puis déposer
await aim(()=>demo.xrDevice.controllers.right.quaternion.set(0,0,0,1));await p.waitForTimeout(300);await tap(900);console.log('déposé',await p.evaluate(()=>{const v=demo.objets.at(-1).corps.linvel();return [v.x,v.z]}));
// mains
await p.evaluate(()=>{demo.xrDevice.primaryInputMode='hand'});await p.waitForTimeout(800);
console.log('mains',await p.evaluate(()=>demo.mains.map(m=>[!!m.source?.hand,m.contacts.map(c=>c.isEnabled())])));
const n=(await objs()).length;await p.evaluate(async()=>{const h=demo.xrDevice.hands.right;h.updatePinchValue(1);await new Promise(r=>setTimeout(r,120));h.updatePinchValue(0)});await p.waitForTimeout(300);console.log('pincement crée',(await objs()).length-n);
await p.evaluate(()=>demo.xrDevice.activeSession?.end?.()??demo.renderer.xr.getSession().end());await p.waitForTimeout(500);console.log('fin',await p.textContent('#etat'),await p.evaluate(()=>demo.surfaces.size));
await b.close();srv.close();
