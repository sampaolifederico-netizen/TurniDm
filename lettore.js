// Lettore locale dei planning turni (nessuna AI, nessuna dipendenza). Generato da build.js: non modificare a mano.
// Uso: caricare prima lettore-modelli.js, poi questo file; await LETTORE.leggi(imageData)
(function(root){
const __m={},__c={};function require(n){n=n.replace("./","");if(!__c[n]){const module={exports:{}};__m[n](module,module.exports);__c[n]=module.exports;}return __c[n];}
__m["templates"]=function(module,exports){
// Costruisce template "dai dati" (media di esemplari reali con stessa stringa e stesse dimensioni)
function build(ex,exclude){const G={};
 for(const e of ex){if(e.kind!=='cell')continue;if(exclude&&e.photo===exclude)continue;const k=e.s+'|'+e.w+'|'+e.h;(G[k]=G[k]||{c:e.s,w:e.w,h:e.h,n:0,d:new Float32Array(e.w*e.h)});const g=G[k];g.n++;for(let i=0;i<g.d.length;i++)g.d[i]+=e.d[i];}
 const out={};for(const k in G){const g=G[k];for(let i=0;i<g.d.length;i++)g.d[i]/=g.n;const H=g.h-2;(out[H]=out[H]||[]).push(g);}return out;}
function buildParts(ex,exclude){const G={};
 for(const e of ex){if(e.kind!=='int'&&e.kind!=='dec')continue;if(exclude&&e.photo===exclude)continue;const k=e.kind+'|'+e.s+'|'+e.w+'|'+e.h;const g=(G[k]=G[k]||{kind:e.kind,c:e.s,w:e.w,h:e.h,n:0,d:new Float32Array(e.w*e.h)});g.n++;for(let i=0;i<g.d.length;i++)g.d[i]+=e.d[i];}
 const out={int:[],dec:[]};for(const k in G){const g=G[k];for(let i=0;i<g.d.length;i++)g.d[i]/=g.n;out[g.kind].push(g);}return out;}
module.exports={build,buildParts};

};
__m["models"]=function(module,exports){
const D=root.LETTORE_MODELLI;if(!D)throw new Error('LETTORE_MODELLI mancante: caricare lettore-modelli.js prima di lettore.js');
const b64=s=>{if(typeof atob==='function'){const b=atob(s),a=new Float32Array(b.length);for(let i=0;i<b.length;i++)a[i]=b.charCodeAt(i)/255;return a;}return Float32Array.from(Buffer.from(s,'base64'),v=>v/255);};
const dec=l=>l.map(t=>({c:t[0],w:t[1],h:t[2],d:b64(t[3])}));const byH=o=>{const r={};for(const H in o)r[H]=dec(o[H]);return r;};
module.exports={small:byH(D.small),num:byH(D.num),words:byH(D.words),cells:byH(D.cells),parts:{int:dec(D.parts.int),dec:dec(D.parts.dec)}};
};
__m["ocr"]=function(module,exports){
// OCR leggero a template (glifi Arial/Liberation pre-renderizzati a piccole altezze)
const MOD=require('./models');
const TPL=MOD.small;
function crop(g,W,x0,y0,x1,y1){x0=Math.round(x0);y0=Math.round(y0);x1=Math.round(x1);y1=Math.round(y1);const w=x1-x0,h=y1-y0,a=new Float32Array(w*h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)a[y*w+x]=g[(y0+y)*W+x0+x];return {w,h,a,x0,y0};}
function median(a){const s=Array.from(a).sort((x,y)=>x-y);return s[s.length>>1];}
function inkMap(c,bgOverride){const bg=bgOverride??median(c.a);const den=Math.max(30,bg-25);const ink=new Float32Array(c.a.length);
 for(let i=0;i<ink.length;i++)ink[i]=Math.min(1,Math.max(0,(bg-c.a[i])/den));return {bg,ink,w:c.w,h:c.h,contrast:bg-25};}
function comps(m,thr=0.35){const {w,h,ink}=m,lab=new Int32Array(w*h),out=[];let L=0;
 for(let i=0;i<w*h;i++){if(ink[i]<thr||lab[i])continue;L++;const st=[i];lab[i]=L;let x0=1e9,y0=1e9,x1=-1,y1=-1,a=0,mass=0;
  while(st.length){const j=st.pop(),x=j%w,y=(j/w)|0;a++;mass+=ink[j];if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const xx=x+dx,yy=y+dy;if(xx<0||yy<0||xx>=w||yy>=h)continue;const k=yy*w+xx;if(ink[k]>=thr&&!lab[k]){lab[k]=L;st.push(k);}}}
  out.push({x0,y0,x1,y1,w:x1-x0+1,h:y1-y0+1,a,mass});}
 return out;}
function ncc(A,aw,ah,B,bw,bh,dx,dy){ // B placed at offset (dx,dy) relative to A, union canvas
 const X0=Math.min(0,dx),Y0=Math.min(0,dy),X1=Math.max(aw,dx+bw),Y1=Math.max(ah,dy+bh);let sa=0,sb=0,saa=0,sbb=0,sab=0,n=0;
 for(let y=Y0;y<Y1;y++)for(let x=X0;x<X1;x++){const a=(x>=0&&y>=0&&x<aw&&y<ah)?A[y*aw+x]:0;const bx=x-dx,by=y-dy;const b=(bx>=0&&by>=0&&bx<bw&&by<bh)?B[by*bw+bx]:0;
  sa+=a;sb+=b;saa+=a*a;sbb+=b*b;sab+=a*b;n++;}
 const cov=sab-sa*sb/n,va=saa-sa*sa/n,vb=sbb-sb*sb/n;return va>0&&vb>0?cov/Math.sqrt(va*vb):0;}
function recog(m,c,allowed){ // c = component bbox in m
 const pw=c.w+2,ph=c.h+2,P=new Float32Array(pw*ph);
 for(let y=0;y<ph;y++)for(let x=0;x<pw;x++){const xx=c.x0-1+x,yy=c.y0-1+y;if(xx>=0&&yy>=0&&xx<m.w&&yy<m.h)P[y*pw+x]=m.ink[yy*m.w+xx];}
 const best={};
 for(const H of [c.h-1,c.h,c.h+1]){const ts=TPL[H];if(!ts)continue;
  for(const t of ts){if(allowed&&!allowed.includes(t.c))continue;if(Math.abs(t.w-pw)>2)continue;let s=-1;
   const cx=Math.round((pw-t.w)/2),cy=Math.round((ph-t.h)/2);
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const v=ncc(P,pw,ph,t.d,t.w,t.h,cx+dx,cy+dy);if(v>s)s=v;}
   if(!(t.c in best)||s>best[t.c])best[t.c]=s;}}
 const r=Object.entries(best).sort((a,b)=>b[1]-a[1]);
 return {c:r[0]?r[0][0]:'?',s:r[0]?r[0][1]:0,c2:r[1]?r[1][0]:'',s2:r[1]?r[1][1]:0};}
function read(g,W,x0,y0,x1,y1,opt={}){
 const cr=crop(g,W,x0,y0,x1,y1),m=inkMap(cr,opt.bg);if(opt.clean)pulisci(m);let cs=comps(m,opt.thr||0.35).filter(c=>c.a>=2||c.mass>=0.7);
 if(!cs.length)return {text:'',glyphs:[],empty:true,m};
 // merge comps overlapping in x
 cs.sort((a,b)=>a.x0-b.x0);const mg=[];
 for(const c of cs){const p=mg[mg.length-1];if(p&&Math.min(p.x1,c.x1)-Math.max(p.x0,c.x0)>=Math.min(p.w,c.w)*0.5){p.x0=Math.min(p.x0,c.x0);p.x1=Math.max(p.x1,c.x1);p.y0=Math.min(p.y0,c.y0);p.y1=Math.max(p.y1,c.y1);p.w=p.x1-p.x0+1;p.h=p.y1-p.y0+1;p.a+=c.a;p.mass+=c.mass;}else mg.push({...c});}
 const Hl=Math.max(...mg.map(c=>c.h));const base=Math.max(...mg.filter(c=>c.h>=Hl-1).map(c=>c.y1));
 const gl=[];
 for(const c of mg){
  if(c.h<=Math.max(2,0.4*Hl)&&c.w<=3&&Math.abs(c.y1-base)<=1){gl.push({...c,c:'.',s:1});continue;}
  if(c.h<0.6*Hl){gl.push({...c,c:'?',s:0,noise:true});continue;}
  const r0=recog(m,c,opt.allowed);
  if(c.w>0.9*c.h&&(r0.s<0.8||c.w>1.25*c.h)){const sp=splitRecog(m,c,opt.allowed);if(sp&&sp.score>r0.s+0.03){gl.push(...sp.parts);continue;}}
  gl.push({...c,...r0});}
 let text='';for(let i=0;i<gl.length;i++){if(i&&gl[i].x0-gl[i-1].x1>0.6*Hl)text+=' ';text+=gl[i].c;}
 return {text,glyphs:gl,Hl,m,minScore:Math.min(...gl.filter(x=>x.c!=='.').map(x=>x.s)),minMargin:Math.min(...gl.filter(x=>x.c!=='.'&&x.c2).map(x=>x.s-x.s2))};}
function subBox(m,c,xa,xb){let y0=1e9,y1=-1;for(let y=c.y0;y<=c.y1;y++)for(let x=xa;x<=xb;x++)if(m.ink[y*m.w+x]>=0.35){if(y<y0)y0=y;if(y>y1)y1=y;}
 if(y1<0)return null;return {x0:xa,x1:xb,y0,y1,w:xb-xa+1,h:y1-y0+1};}
function splitRecog(m,c,allowed){ // DP segmentation by recognition (glyphs touching each other)
 const minW=Math.max(1,Math.round(0.15*c.h)),N=c.w;const memo=new Map();
 const piece=(a,b)=>{const k=a+','+b;if(memo.has(k))return memo.get(k);const bb=subBox(m,c,c.x0+a,c.x0+b);let r=null;
  if(bb&&bb.h>=0.6*c.h){ // mask ink outside [a,b] by building a temp map
   const t={w:m.w,h:m.h,ink:new Float32Array(m.ink.length)};for(let y=c.y0-1;y<=c.y1+1;y++)for(let x=c.x0+a;x<=c.x0+b;x++){if(y<0||y>=m.h)continue;t.ink[y*m.w+x]=m.ink[y*m.w+x];}
   r={...bb,...recog(t,bb,allowed)};}
  memo.set(k,r);return r;};
 const best=new Array(N+1).fill(null);best[0]={sum:0,n:0,parts:[]};
 for(let e=1;e<=N;e++){for(let s=Math.max(0,e-Math.round(1.4*c.h));s<=e-minW;s++){if(!best[s])continue;const p=piece(s,e-1);if(!p)continue;
   const cand={sum:best[s].sum+p.s*p.w,n:best[s].n+p.w,parts:[...best[s].parts,p]};if(!best[e]||cand.sum/cand.n>best[e].sum/best[e].n)best[e]=cand;}}
 const b=best[N];if(!b||b.parts.length<2)return null;return {score:Math.min(...b.parts.map(p=>p.s)),parts:b.parts};}
const NT=MOD.num;
let DT=MOD.cells||{};function setData(d){DT=d||{};}
function patchOf(m,c){const pw=c.w+2,ph=c.h+2,P=new Float32Array(pw*ph);
 for(let y=0;y<ph;y++)for(let x=0;x<pw;x++){const xx=c.x0-1+x,yy=c.y0-1+y;if(xx>=0&&yy>=0&&xx<m.w&&yy<m.h)P[y*pw+x]=m.ink[yy*m.w+xx];}return {w:pw,h:ph,d:P};}
function matchWord(m,c,cands,noData){ // c: bbox; confronto dell'intera stringa con template pre-renderizzati
 const pw=c.w+2,ph=c.h+2,P=new Float32Array(pw*ph);
 for(let y=0;y<ph;y++)for(let x=0;x<pw;x++){const xx=c.x0-1+x,yy=c.y0-1+y;if(xx>=0&&yy>=0&&xx<m.w&&yy<m.h)P[y*pw+x]=m.ink[yy*m.w+xx];}
 const best={};
 for(const H of [c.h-1,c.h,c.h+1]){const ts=(NT[H]||[]).concat(noData?[]:(DT[H]||[]));
  for(const t of ts){if(cands&&!cands.includes(t.c))continue;if(Math.abs(t.w-pw)>4)continue;let s=-1;
   const cx=Math.round((pw-t.w)/2),cy=Math.round((ph-t.h)/2);
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const v=ncc(P,pw,ph,t.d,t.w,t.h,cx+dx,cy+dy);if(v>s)s=v;}
   if(!(t.c in best)||s>best[t.c])best[t.c]=s;}}
 return Object.entries(best).sort((a,b)=>b[1]-a[1]);}
function inkBox(m,thr=0.35){const cs=comps(m,thr).filter(c=>c.a>=2||c.mass>=0.7);if(!cs.length)return null;
 return {x0:Math.min(...cs.map(c=>c.x0)),x1:Math.max(...cs.map(c=>c.x1)),y0:Math.min(...cs.map(c=>c.y0)),y1:Math.max(...cs.map(c=>c.y1)),mass:cs.reduce((s,c)=>s+c.mass,0),n:cs.length,cs};}
function pulisci(m){ // azzera residui di linee di griglia (colonne/righe quasi tutte scure)
 const {w,h,ink}=m;for(let x=0;x<w;x++){let n=0;for(let y=0;y<h;y++)if(ink[y*w+x]>0.15)n++;if(n>0.7*h)for(let y=0;y<h;y++)ink[y*w+x]=0;}
 for(let y=0;y<h;y++){let n=0;for(let x=0;x<w;x++)if(ink[y*w+x]>0.15)n++;if(n>0.7*w)for(let x=0;x<w;x++)ink[y*w+x]=0;}return m;}
// --- lettura a parti: intero | punto | decimale ---
function trovaPunto(m,bb){ // colonne con inchiostro solo nelle 2 righe in basso
 const w=bb.x1-bb.x0+1,h=bb.y1-bb.y0+1,low=[],up=[];
 for(let x=0;x<w;x++){let a=0,b=0;for(let y=0;y<h;y++){const v=m.ink[(bb.y0+y)*m.w+bb.x0+x];if(y>=h-2)a=Math.max(a,v);else b=Math.max(b,v);}low.push(a);up.push(b);}
 const runs=[];let st=-1;for(let x=0;x<=w;x++){const dot=x<w&&low[x]>=0.3&&up[x]<0.3;if(dot&&st<0)st=x;if(!dot&&st>=0){runs.push([st,x-1]);st=-1;}}
 const exp=w-0.95*h; // posizione attesa del punto (una cifra decimale a destra)
 const ok=runs.filter(r=>r[1]-r[0]<=2&&r[0]>=0.3*h&&r[1]<=w-0.4*h);
 if(!ok.length)return null;ok.sort((a,b)=>Math.abs((a[0]+a[1])/2-exp)-Math.abs((b[0]+b[1])/2-exp));
 if(Math.abs((ok[0][0]+ok[0][1])/2-exp)>0.45*h)return null;return ok[0];}
function parteBox(m,bb,xa,xb){let x0=1e9,x1=-1,y0=1e9,y1=-1;for(let y=bb.y0;y<=bb.y1;y++)for(let x=bb.x0+xa;x<=bb.x0+xb;x++)if(m.ink[y*m.w+x]>=0.35){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}
 if(x1<0)return null;return {x0,x1,y0,y1,w:x1-x0+1,h:y1-y0+1};}
function patchCols(m,c,xa,xb){ // patch con 1px di bordo, inchiostro fuori da [xa,xb] azzerato
 const pw=c.w+2,ph=c.h+2,P=new Float32Array(pw*ph);
 for(let y=0;y<ph;y++)for(let x=0;x<pw;x++){const xx=c.x0-1+x,yy=c.y0-1+y;if(xx>=xa&&xx<=xb&&yy>=0&&yy<m.h)P[y*pw+x]=m.ink[yy*m.w+xx];}return {w:pw,h:ph,d:P};}
let DP=MOD.parts||{int:[],dec:[]};function setParts(d){DP=d||{int:[],dec:[]};}
function place(P,t,dx,dy){const o=new Float32Array(P.w*P.h);for(let y=0;y<t.h;y++)for(let x=0;x<t.w;x++){const X=x+dx,Y=y+dy;if(X>=0&&Y>=0&&X<P.w&&Y<P.h)o[Y*P.w+X]=t.d[y*t.w+x];}return o;}
function matchT(P,kind,cands,noData){const best={};
 const lists=[];if(!noData)lists.push(DP[kind]||[]);
 for(const H of [P.h-3,P.h-2,P.h-1])if(TPL[H])lists.push(TPL[H]);
 for(const ts of lists)for(const t of ts){if(!cands.includes(t.c))continue;if(Math.abs(t.w-P.w)>2||Math.abs(t.h-P.h)>1)continue;let s=-1,bx=0,by=0;
  const cx=Math.round((P.w-t.w)/2),cy=Math.round((P.h-t.h)/2);
  for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const v=ncc(P.d,P.w,P.h,t.d,t.w,t.h,cx+dx,cy+dy);if(v>s){s=v;bx=cx+dx;by=cy+dy;}}
  if(!(t.c in best)||s>best[t.c].s)best[t.c]={s,t,bx,by};}
 const r=Object.entries(best).sort((a,b)=>b[1].s-a[1].s).map(([c,o])=>[c,o.s,o]);
 // discriminante a coppie: confronta solo dove i due modelli differiscono (+1 = primo, -1 = rivale)
 if(r.length>1){const A=place(P,r[0][2].t,r[0][2].bx,r[0][2].by);let dmin=9,riv='';
  for(let k=1;k<r.length;k++){if(r[k][1]<r[0][1]-0.25)break;const B=place(P,r[k][2].t,r[k][2].bx,r[k][2].by);let num=0,den=0;
   for(let i=0;i<A.length;i++){const df=A[i]-B[i];num+=(P.d[i]-(A[i]+B[i])/2)*df;den+=df*df;}
   const d=den>0?2*num/den:0;if(d<dmin){dmin=d;riv=r[k][0];}}
  r.disc=dmin===9?1:dmin;r.riv=riv;}else r.disc=r.length?1:0;
 return r;}
const WT=MOD.words;
function matchVoce(m,c){ // parola intera contro il vocabolario delle note
 const P=patchOf(m,c);const best={};
 for(const H of [c.h-1,c.h,c.h+1])for(const t of (WT[H]||[])){if(Math.abs(t.w-P.w)>Math.max(3,0.12*P.w))continue;let s=-1;
  const cx=Math.round((P.w-t.w)/2),cy=Math.round((P.h-t.h)/2);
  for(let dy=-1;dy<=1;dy++)for(let dx=-2;dx<=2;dx++){const v=ncc(P.d,P.w,P.h,t.d,t.w,t.h,cx+dx,cy+dy);if(v>s)s=v;}
  if(!(t.c in best)||s>best[t.c])best[t.c]=s;}
 return Object.entries(best).sort((a,b)=>b[1]-a[1]);}
module.exports={matchVoce,trovaPunto,parteBox,patchCols,setParts,matchT,setData,patchOf,pulisci,matchWord,inkBox,read,crop,inkMap,comps,median,recog,ncc};

};
__m["cells"]=function(module,exports){
const O=require('./ocr');
// Classifica una cella oraria: empty | num (1 / 0.5) | text | dubbio
const T_S=0.72,T_M=0.12;
function cell(g,W,x0,y0,x1,y1){
 const cr=O.crop(g,W,x0,y0,x1,y1),m=O.pulisci(O.inkMap(cr));
 const bb=O.inkBox(m);
 if(!bb||bb.mass<1.5)return {k:'empty',mass:bb?bb.mass:0,bg:m.bg};
 bb.w=bb.x1-bb.x0+1;bb.h=bb.y1-bb.y0+1;
 const info={mass:bb.mass,bg:m.bg,w:bb.w,h:bb.h};
 if(bb.x0<=0||bb.h>10||bb.h<4||bb.w>3.2*bb.h||bb.w<1.2*bb.h)return {k:'text',...info};
 const r=O.matchWord(m,bb,['1.0','0.5']);const sc=Object.fromEntries(r);
 const s1=sc['1.0']??0,s5=sc['0.5']??0;const best=Math.max(s1,s5),mar=Math.abs(s1-s5);
 const v=s1>s5?1:0.5;
 if(best>=T_S&&mar>=T_M)return {k:'num',v,best,mar,...info,p:O.patchOf(m,bb)};
 // seconda via: due cifre separate (prima 1/0, seconda 0/5), utile quando il punto è sbiadito o la spaziatura è diversa
 const up=[];for(let x=0;x<bb.w;x++){let a=0;for(let y=0;y<bb.h-2;y++)a=Math.max(a,m.ink[(bb.y0+y)*m.w+bb.x0+x]);up.push(a>=0.3);}
 const gr=[];let st=-1;for(let x=0;x<=bb.w;x++){if(x<bb.w&&up[x]){if(st<0)st=x;}else if(st>=0){gr.push([st,x-1]);st=-1;}}
 if(gr.length===2&&gr[1][0]-gr[0][1]>=3){const mid=Math.floor((gr[0][1]+gr[1][0])/2);
  const b1=O.parteBox(m,bb,0,gr[0][1]),b2=O.parteBox(m,bb,gr[1][0],bb.w-1);
  if(b1&&b2&&b1.h>=bb.h-1&&b2.h>=bb.h-1){const p1=O.patchCols(m,b1,bb.x0,bb.x0+gr[0][1]),p2=O.patchCols(m,b2,bb.x0+gr[1][0],bb.x1);
   const r1=O.matchT(p1,'int',['0','1']),r2=O.matchT(p2,'dec',['0','5']);
   if(r1.length&&r2.length){const a=r1[0][0],b=r2[0][0];const okk=r1[0][1]>=0.75&&r2[0][1]>=0.75&&r1.disc>=0.5&&r2.disc>=0.5&&((a==='1'&&b==='0')||(a==='0'&&b==='5'));
    if(okk&&(a==='1'?1:0.5)===v)return {k:'num',v,best,mar,via:'cifre',...info};}}}
 return {k:best<0.62?'text':'dubbio',v,best,mar,...info,p:O.patchOf(m,bb)};}
// Legge un numero X.0/X.5 (colonna ORE, riga TOT): parte intera e decimale verificate separatamente
const INT=[];for(let i=0;i<=12;i++)INT.push(String(i));
const N_S=0.75,N_M=0.10;
function numero(g,W,x0,y0,x1,y1){
 const cr=O.crop(g,W,x0,y0,x1,y1),m=O.pulisci(O.inkMap(cr));const bb=O.inkBox(m);
 if(!bb||bb.mass<1.5)return {k:'empty'};
 bb.w=bb.x1-bb.x0+1;bb.h=bb.y1-bb.y0+1;
 if(bb.h>12||bb.h<4||bb.w<1.2*bb.h||bb.w>3.6*bb.h)return {k:'text',w:bb.w,h:bb.h};
 const dot=O.trovaPunto(m,bb);if(!dot)return {k:'dubbio',why:'punto',w:bb.w,h:bb.h};
 const bi=O.parteBox(m,bb,0,dot[0]-1),bd=O.parteBox(m,bb,dot[1]+1,bb.w-1);
 if(!bi||!bd||bi.h<bb.h-1||bd.h<bb.h-1)return {k:'dubbio',why:'parti',w:bb.w,h:bb.h};
 const pi=O.patchCols(m,bi,bb.x0,bb.x0+dot[0]-1),pd=O.patchCols(m,bd,bb.x0+dot[1]+1,bb.x1);
 const ri=O.matchT(pi,'int',INT),rd=O.matchT(pd,'dec',['0','5']);
 if(!ri.length||!rd.length)return {k:'dubbio',why:'nessun modello',w:bb.w,h:bb.h,pi,pd};
 const si=ri[0][1],mi=si-(ri[1]?ri[1][1]:0),sd=rd[0][1],md=sd-(rd[1]?rd[1][1]:0);
 const best=Math.min(si,sd),mar=Math.min(mi,md),disc=Math.min(ri.disc,rd.disc);
 return {k:si>=0.88&&sd>=0.85&&disc>=0.5?'num':'dubbio',v:+(ri[0][0]+'.'+rd[0][0]),best,mar,disc,di:ri.disc,dd:rd.disc,si,mi,sd,md,int:ri[0][0],dec:rd[0][0],alt:ri[1]&&ri[1][0],w:bb.w,h:bb.h,pi,pd};}
module.exports={cell,numero};

};
__m["grid"]=function(module,exports){
// Rilevamento struttura: ancore magenta, linee, celle
function G(img){const n=img.w*img.h,g=new Float32Array(n),d=img.data;for(let i=0;i<n;i++)g[i]=(d[4*i]+d[4*i+1]+d[4*i+2])/3;return g;}
function anchors(img){const {w,h,data}=img,m=new Uint8Array(w*h);
 for(let i=0;i<w*h;i++){const r=data[4*i],g=data[4*i+1],b=data[4*i+2];m[i]=(r>170&&g<130&&b>170)?1:0;}
 const lab=new Int32Array(w*h),out=[];let L=0;const st=[];
 for(let i=0;i<w*h;i++){if(!m[i]||lab[i])continue;L++;let x0=1e9,y0=1e9,x1=-1,y1=-1,a=0;st.push(i);lab[i]=L;
  while(st.length){const j=st.pop(),x=j%w,y=(j/w)|0;a++;if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;
   for(const k of [j-1,j+1,j-w,j+w]){if(k<0||k>=w*h)continue;if(Math.abs((k%w)-x)>1)continue;if(m[k]&&!lab[k]){lab[k]=L;st.push(k);}}}
  if(a>300&&(y1-y0)>20&&(x1-x0)>15)out.push({x:x0,y:y0,w:x1-x0+1,h:y1-y0+1});}
 out.sort((a,b)=>Math.round(a.y/50)-Math.round(b.y/50)||a.x-b.x);return out;}
function groups(idx){const o=[];for(const i of idx){if(o.length&&i-o[o.length-1][o[o.length-1].length-1]<=2)o[o.length-1].push(i);else o.push([i]);}return o.map(g=>(g[0]+g[g.length-1])/2);}
function lineFrac(g,w,h,horiz,a0,a1,b0,b1){ // horiz: per y in [a0,a1) fraction over x in [b0,b1)
 const out=[];const D=3,T=20;
 for(let a=a0;a<a1;a++){let c=0,n=0;for(let b=b0;b<b1;b++){const x=horiz?b:a,y=horiz?a:b;if(x<D||y<D||x>=w-D||y>=h-D)continue;const v=g[y*w+x];
   const p=horiz?Math.min(g[(y-D)*w+x],g[(y+D)*w+x]):Math.min(g[y*w+x-D],g[y*w+x+D]);n++;if(v<p-T)c++;}out.push(n?c/n:0);}return out;}
function block(img,g,an){const {w,h}=img;
 const xa=Math.max(0,an.x-260),ya=Math.max(0,an.y-6),yb=Math.min(h,an.y+420);
 const hf=lineFrac(g,w,h,true,ya,yb,xa,an.x-4);
 let ys=groups(hf.map((v,i)=>v>0.5?i+ya:-1).filter(v=>v>=0));
 ys=ys.filter(y=>y>=an.y-4);
 const rh=med(diff(ys.slice(0,6)));
 const vy0=Math.round(ys[2])+2,vy1=Math.round(ys[2]+3*rh);
 const xb0=Math.max(0,an.x-520);const vf=lineFrac(g,w,h,false,xb0,an.x+4,vy0,vy1);
 let xs=groups(vf.map((v,i)=>v>0.6?i+xb0:-1).filter(v=>v>=0));
 xs=xs.filter(x=>x<=an.x+3);
 // walk rows: a row is part of the block if most hour-column lines are present through it
 const hx=xs.slice(-17),out=ys.slice(0,3);
 for(let i=2;i<ys.length-1;i++){const y0=Math.round(ys[i])+3,y1=Math.round(ys[i+1])-3;if(y1<=y0)break;
   const f=lineFrac(g,w,h,false,0,0,0,0);let ok=0;
   for(const x of hx){const xi=Math.round(x);let best=0;for(let dx=-1;dx<=1;dx++){const v=lineFrac(g,w,h,false,xi+dx,xi+dx+1,y0,y1)[0];if(v>best)best=v;}if(best>0.6)ok++;}
   if(ok<12||ys[i+1]-ys[i]>1.6*rh)break;out.push(ys[i+1]);}
 ys=out;
 return {an,ys,xsAll:xs,xs:xs.slice(-17)};}
function diff(a){const o=[];for(let i=1;i<a.length;i++)o.push(a[i]-a[i-1]);return o;}
function med(a){const s=[...a].sort((x,y)=>x-y);return s.length?s[s.length>>1]:0;}
module.exports={G,anchors,block,groups,lineFrac,med,diff};
// consensus columns: same offsets (relative to anchor x) for all left / all right blocks
function fixColumns(blocks){
 const ok=b=>{if(b.xs.length!==17)return false;const d=diff(b.xs),m=med(d);return d.every(v=>v>0.65*m&&v<1.45*m);};
 for(const side of [0,1]){const bs=blocks.filter((b,i)=>i%2===side||(i===6&&side===0)).filter(b=>blocks.indexOf(b)%2===side);
  const good=bs.filter(ok);if(!good.length){bs.forEach(b=>b.bad='colonne');continue;}
  const off=[];for(let k=0;k<17;k++)off.push(med(good.map(b=>b.xs[k]-b.an.x)));
  for(const b of bs){const exp=off.map(o=>o+b.an.x);
   if(!ok(b)||b.xs.some((x,k)=>Math.abs(x-exp[k])>3)){b.xsFixed=true;b.xs=exp;}}}
 return blocks;}
module.exports.fixColumns=fixColumns;

};
__m["giorno"]=function(module,exports){
// Decisione finale per un giorno di una persona: orario certo oppure "Non leggibile"
const hh=x=>{const h=Math.floor(x),m=Math.round((x-h)*60);return h+':'+String(m).padStart(2,'0');};
function giorno(row,opt={}){
 const c=row.celle,out={motivi:[]};
 if(c.some(x=>x.k==='dubbio'))out.motivi.push('cella dubbia');
 const nums=c.map((x,i)=>x.k==='num'?i:-1).filter(i=>i>=0);
 const sum=nums.reduce((a,i)=>a+c[i].v,0);out.somma=sum;
 const o=row.ore;
 const noNum=!nums.length&&c.some(x=>x.k==='text'&&x.voce&&x.voce!=='?'&&x.voce!=='CP');
 if(noNum&&o.k!=='num'){out.verifica='nota';}
 else if(o.k==='empty')out.motivi.push('ORE vuoto');
 else if(o.k==='dubbio'&&o.v===sum&&o.si>=0.8&&o.sd>=0.8&&o.di>=0.15&&o.dd>=0.3){out.verifica='ORE';out.oreDebole=true;}
 else if(o.k!=='num'){ // ORE non leggibile con certezza: vale il controllo incrociato con i totali di colonna
  let tutte=false;
  if(opt.colOk&&nums.length&&!c.some(x=>x.k==='dubbio')){const a=Math.max(0,nums[0]-1),b=Math.min(15,nums[nums.length-1]+1);tutte=true;
   for(let i=a;i<=b;i++)if(!opt.colOk[i]||c[i].k==='text')tutte=false;
   if(c.some((x,i)=>x.k==='text'&&(i<a||i>b)))tutte=false;}
  if(tutte){out.verifica='colonne';}
  else out.motivi.push('ORE non leggibile');}
 else if(o.v!==sum)out.motivi.push('somma '+sum+' ≠ ORE '+o.v);
 out.ore=o.k==='num'||out.oreDebole?o.v:null;if(o.k==='num'&&o.v===sum)out.verifica='ORE';
 // presenza = celle numeriche + celle "CP" (contano come 1,0 per entrata/uscita ma non entrano nel totale ORE)
 const pres=c.map((x,i)=>x.k==='num'||(x.k==='text'&&x.voce==='CP')?i:-1).filter(i=>i>=0);
 const val=i=>c[i].k==='num'?c[i].v:1;
 out.note=[...new Set(c.filter(x=>x.k==='text'&&x.voce&&x.voce!=='?').map(x=>x.voce))];
 if(pres.length){const a=pres[0],b=pres[pres.length-1];
  if(c.some((x,i)=>x.k==='text'&&x.voce==='?'&&i>=a-1&&i<=b+1))out.motivi.push('testo non riconosciuto accanto al turno');}
 if(!out.motivi.length){
  if(!pres.length){
   if(out.verifica==='ORE'||out.note.length){out.stato='libero';}
   else out.motivi.push('riga senza ore e senza nota leggibile');}
  else{const a=pres[0],b=pres[pres.length-1];
   if(a===b&&val(a)===0.5)out.motivi.push('turno di mezz\'ora ambiguo');
   else{out.stato='turno';out.entrata=hh(7+a+(val(a)===0.5?0.5:0));out.uscita=hh(7+b+1-(val(b)===0.5?0.5:0));}}}
 if(out.motivi.length)out.stato='non leggibile';
 out.tag=[...new Set(nums.map(i=>c[i].col).filter(x=>x==='blu'||x==='verde'))];
 out.testo=c.some(x=>x.k==='text');
 return out;}
module.exports={giorno,hh};

};
__m["lettore"]=function(module,exports){
// Pipeline completa: immagine -> struttura settimana
const R=require('./grid'),O=require('./ocr'),C=require('./cells');
const AZ='ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function nameLeft(img,g,b){const a=Math.max(0,Math.round(b.xs[0])-170),e=Math.round(b.xs[0])-3;
 const vf=R.lineFrac(g,img.w,img.h,false,a,e,Math.round(b.ys[3]),Math.round(b.ys[b.ys.length-1]));
 const lx=R.groups(vf.map((v,i)=>v>0.6?i+a:-1).filter(v=>v>=0));return lx.length?lx[lx.length-1]:null;}
function colore(img,x0,y0,x1,y1){const rs=[],gs=[],bs=[];for(let y=Math.round(y0);y<Math.round(y1);y++)for(let x=Math.round(x0);x<Math.round(x1);x++){const i=(y*img.w+x)*4;rs.push(img.data[i]);gs.push(img.data[i+1]);bs.push(img.data[i+2]);}
 const r=O.median(rs),g=O.median(gs),b=O.median(bs);
 let c='altro';if(b>150&&r<120)c='blu';else if(g>140&&r<170&&b<130&&g-r>40)c='verde';else if(r>190&&g>190&&b<140)c='giallo';else if(r>200&&g>200&&b>200)c='bianco';return {c,rgb:[r,g,b]};}
const VOCI=['RIPOSO','FERIE','CP','FNO','NON TIMBRI','MALATTIA','PERMESSO','FESTIVO','ROL','INFORTUNIO','RECUPERO','CHIUSO'];
function lev(a,b){const d=[];for(let i=0;i<=a.length;i++){d[i]=[i];for(let j=1;j<=b.length;j++)d[i][j]=i?Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+(a[i-1]===b[j-1]?0:1)):j;}return d[a.length][b.length];}
function voce(raw){const t=raw.replace(/ /g,'');if(!t)return null;for(const v of VOCI){const k=v.replace(/ /g,'');const tol=k.length>=6?2:k.length>=4?1:0;if(lev(t,k)<=tol)return v;}return null;}
// Intestazione: celle gialle sopra il primo blocco (KW e date M/D/YYYY)
function intestazione(img,g,an0){const y0=Math.max(0,an0.y-22),y1=an0.y-3,w=img.w;const yel=[];
 for(let x=0;x<w;x++){let n=0;for(let y=y0;y<y1;y++){const i=(y*w+x)*4;if(img.data[i]>225&&img.data[i+1]>225&&img.data[i+2]<215)n++;}yel.push(n>=0.35*(y1-y0));}
 const runs=[];let st=-1;for(let x=0;x<=w;x++){if(x<w&&yel[x]){if(st<0)st=x;}else if(st>=0){runs.push([st,x]);st=-1;}}
 const seg=[];for(const r of runs){const p=seg[seg.length-1];if(p&&r[0]-p[1]<=8)p[1]=r[1];else seg.push([...r]);}
 for(let i=seg.length-1;i>=0;i--)if(seg[i][1]-seg[i][0]<=25)seg.splice(i,1);
 const out={testi:[]};
 for(const [a,b] of seg){ // limiti verticali della cella gialla
  let ya=y0,yb=y1;const o=O.read(g,w,a+1,ya,b-1,yb,{allowed:'0123456789/KW'});const t=o.text.replace(/[^0-9A-Z/ ]/g,'');out.testi.push(t);
  const c=t.replace(/ /g,'');let m=c.match(/(\d{1,2})\/(\d{1,2})\/(20\d\d)/);if(m){(out.date=out.date||[]).push({m:+m[1],d:+m[2],y:+m[3],score:o.minScore});continue;}
  m=c.match(/KW(\d{1,2})/);if(m&&out.kw==null)out.kw=+m[1];}
 return out;}
function isoWeek(dt){const d=new Date(Date.UTC(dt.getUTCFullYear(),dt.getUTCMonth(),dt.getUTCDate()));const n=(d.getUTCDay()+6)%7;d.setUTCDate(d.getUTCDate()-n+3);const f=new Date(Date.UTC(d.getUTCFullYear(),0,4));return 1+Math.round(((d-f)/864e5-3+((f.getUTCDay()+6)%7))/7);}
function settimana(h){ // DA deve essere un lunedì e A la domenica successiva
 const r={kwLetto:h.kw??null};if(!h.date||h.date.length<2)return {...r,motivo:'date non lette'};
 const [a,b]=h.date.map(x=>new Date(Date.UTC(x.y,x.m-1,x.d)));
 if(a.getUTCDay()!==1||Math.round((b-a)/864e5)!==6)return {...r,motivo:'date non coerenti (DA non lunedì o A ≠ DA+6)'};
 r.da=a.toISOString().slice(0,10);r.kw=isoWeek(a);if(h.kw!=null&&h.kw!==r.kw)r.avviso='KW scritta '+h.kw+' diversa dalla data (KW '+r.kw+')';return r;}
function leggi(img){
 const g=R.G(img);const an=R.anchors(img);if(an.length!==7)return {errore:'ancore '+an.length};
 const bl=R.fixColumns(an.map(a=>R.block(img,g,a)));
 const nrows=bl[0].ys.length-3; // righe corpo (inclusa TOT)
 if(bl.some(b=>b.ys.length-3!==nrows||b.xs.length!==17))return {errore:'righe/colonne non coerenti',bl};
 const giorni=[];
 for(let d=0;d<7;d++){const b=bl[d];const left=d%2===0;const righe=[];
  const xl=left?nameLeft(img,g,b):null;
  for(let r=0;r<nrows;r++){const y0=b.ys[r+2],y1=b.ys[r+3];const row={celle:[]};
   if(d===0&&xl!=null){const o=O.read(g,img.w,xl+2,y0+2,b.xs[0]-1,y1-1,{allowed:AZ});row.nome=o.text.replace(/[^A-Z ]/g,'').trim();row.nomeScore=o.empty?0:o.minScore;}
   for(let c=0;c<16;c++){const ce=C.cell(g,img.w,b.xs[c]+2,y0+2,b.xs[c+1]-1,y1);ce.col=colore(img,b.xs[c]+2,y0+2,b.xs[c+1]-1,y1).c;row.celle.push(ce);}
   row.ore=C.numero(g,img.w,b.an.x+2,y0+2,b.an.x+b.an.w-1,y1);
   if(r===nrows-1)row.tot=row.celle.map((_,c)=>C.numero(g,img.w,b.xs[c]+2,y0+2,b.xs[c+1]-1,y1));
   // note: testo che parte da una cella e prosegue sulle successive
   row.note=[];for(let c=0;c<16;c++){if(row.celle[c].k!=='text')continue;let e=c;while(e<15&&row.celle[e+1].k==='text')e++;
    const cr=O.crop(g,img.w,b.xs[c]+1,y0+2,b.xs[e+1]-1,y1),m=O.pulisci(O.inkMap(cr)),bb=O.inkBox(m,0.2);let nota={da:c,a:e,voce:null};
    if(bb){bb.w=bb.x1-bb.x0+1;bb.h=bb.y1-bb.y0+1;const r=O.matchVoce(m,bb);if(r.length){nota.best=r[0][1];nota.mar=r[0][1]-(r[1]?r[1][1]:0);nota.cand=r[0][0];const cp=r[0][0]==='CP';if(cp?(nota.best>=0.7&&nota.mar>=0.15&&c===e):(nota.best>=0.45&&nota.mar>=0.1))nota.voce=r[0][0];}nota.wh=bb.w+'x'+bb.h;}
    for(let i=c;i<=e;i++)row.celle[i].voce=nota.voce||'?';
    row.note.push(nota);c=e;}
   row.box=[b.xs[0],y0,b.an.x+b.an.w,y1];row.oreBox=[b.an.x+2,y0+2,b.an.x+b.an.w-1,y1-1];
   righe.push(row);}
  // controllo colonne: somma delle celle di ogni ora = riga TOT (lettura severa)
  const body=righe.slice(0,-1),tt=righe[nrows-1].tot;const colOk=[];
  for(let c=0;c<16;c++){const dub=body.some(r=>r.celle[c].k==='dubbio');const sum=body.reduce((a,r)=>a+(r.celle[c].k==='num'?r.celle[c].v:0),0);const t=tt[c];
   colOk.push(!dub&&t.k==='num'&&t.v===sum);}
  giorni.push({b,righe,left,colOk});}
 const testa=intestazione(img,g,an[0]);
 return {g,bl,giorni,nrows,testa,sett:settimana(testa)};}
module.exports={leggi,lev,voce};

};
__m["api"]=function(module,exports){
// API pubblica: LETTORE.leggi(imageData[, opzioni]) -> Promise<{kw, da, nomi, persone[...]}> oppure {errore}
const L=require('./lettore'),G=require('./giorno');
const norm=s=>String(s||'').toUpperCase().replace(/[^A-Z]/g,'');
function correggiNomi(nomi,noti){ // corregge un nome letto male solo se c'è UN nome noto abbastanza vicino e non già presente
 if(!noti||!noti.length)return nomi.map(n=>({nome:n}));const K=noti.map(n=>({n,k:norm(n)}));const presenti=new Set(nomi.map(norm));
 return nomi.map(n=>{const k=norm(n);if(!k||K.some(x=>x.k===k))return {nome:n};
  const c=K.map(x=>({x,d:L.lev(k,x.k)})).filter(o=>o.d<=(o.x.k.length>=6?2:1)&&!presenti.has(o.x.k)).sort((a,b)=>a.d-b.d);
  if(c.length&&(c.length===1||c[0].d<c[1].d))return {nome:c[0].x.n,letto:n};return {nome:n};});}
function leggiSync(img,opt={}){const t0=Date.now();
 if(!img||!img.data||!img.width&&!img.w)return {errore:'immagine non valida'};
 const im={w:img.w||img.width,h:img.h||img.height,data:img.data};
 if(im.w<700)return {errore:'immagine troppo piccola ('+im.w+' px): serve la foto originale'};
 let res;try{res=L.leggi(im);}catch(e){return {errore:'lettura fallita: '+e.message};}
 if(res.errore)return {errore:'tabella non riconosciuta ('+res.errore+')'};
 const avvisi=[];const body=res.giorni[0].righe.slice(0,-1);
 const grezzi=body.map(r=>r.nome||'');const corr=correggiNomi(grezzi,opt.nomiNoti);
 const persone=[];
 body.forEach((r0,ri)=>{const nome=corr[ri].nome;if(norm(nome).length<2){ // riga senza nome: deve essere vuota
   if(res.giorni.some(g=>g.righe[ri].celle.some(c=>c.k==='num')))avvisi.push('riga '+(ri+1)+' con ore ma senza nome leggibile');return;}
  const giorni=res.giorni.map(gd=>{const row=gd.righe[ri],g=G.giorno(row,{colOk:gd.colOk});const celle=[],gmn=[],form=[];
   row.celle.forEach((c,i)=>{if(c.k==='num'){celle.push((7+i)+'='+c.v.toFixed(1));if(c.col==='blu')gmn.push(7+i);if(c.col==='verde')form.push(7+i);}else if(c.k==='text'&&c.voce==='CP')celle.push((7+i)+'=CP');});
   const inc=g.stato==='non leggibile';
   return {celle:celle.join(' '),nota:g.note.join(' '),ore_totali:g.ore,incerto:inc,motivo:inc?g.motivi.join('; '):'',stato:g.stato,entrata:g.entrata||null,uscita:g.uscita||null,gmn,form,verifica:g.verifica||null};});
  const p={nome,giorni};if(corr[ri].letto){p.nome_letto=corr[ri].letto;}if(r0.nomeScore<0.8&&!corr[ri].letto)p.nome_incerto=true;persone.push(p);});
 const dup=persone.map(p=>norm(p.nome)).filter((n,i,a)=>a.indexOf(n)!==i);if(dup.length)avvisi.push('nomi ripetuti: '+dup.join(', '));
 if(!persone.length)return {errore:'nessun nome letto'};
 const s=res.sett;if(s.motivo)avvisi.push('settimana: '+s.motivo);if(s.avviso)avvisi.push(s.avviso);
 return {kw:s.kw??null,da:s.da??null,kw_scritta:s.kwLetto,nomi:persone.map(p=>p.nome),persone,avvisi,ms:Date.now()-t0,versione:'1.0'};}
function leggi(img,opt){return new Promise(r=>setTimeout(()=>r(leggiSync(img,opt)),0));}
module.exports={leggi,leggiSync};

};
const A=require("api");root.LETTORE={leggi:A.leggi,leggiSync:A.leggiSync};
if(typeof module!=="undefined"&&module.exports)module.exports=root.LETTORE;
})(typeof self!=="undefined"?self:globalThis);
