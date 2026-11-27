/** Physical identities are visual only; interchangeable copies remain count-based in Python. */
export type TileToken = {id:number;key:string};
export type TileLayout = {racks:TileToken[][];table:TileToken[][]};
let serial=0;
const fresh=(id:number):TileToken=>({id,key:`tile-${serial++}`});
const take=(pool:TileToken[],id:number)=>{const i=pool.findIndex(t=>t.id===id);return i<0?undefined:pool.splice(i,1)[0]};
export function reconcileTiles(racks:number[][],table:number[][],old?:TileLayout):TileLayout {
 if(!old)return {racks:racks.map(r=>r.map(fresh)),table:table.map(m=>m.map(fresh))};
 const rackPools=old.racks.map(r=>[...r]);
 const nextRacks=racks.map((r,i)=>r.map(id=>take(rackPools[i]??[],id)??fresh(id)));
 // First preserve complete unchanged melds, including duplicate meld occurrences.
 const oldMelds=old.table.map(m=>[...m]);
 const nextTable=table.map(m=>{const i=oldMelds.findIndex(old=>old.length===m.length&&old.every((t,j)=>t.id===m[j]));return i<0?null:oldMelds.splice(i,1)[0]});
 const pool=[...oldMelds.flat(),...rackPools.flat()];
 return {racks:nextRacks,table:table.map((m,i)=>nextTable[i]??m.map(id=>take(pool,id)??fresh(id)))};
}
export function captureTiles(){
 return new Map(Array.from(document.querySelectorAll<HTMLElement>('[data-tile-key]')).map(el=>[el.dataset.tileKey!,el.getBoundingClientRect()]));
}
export async function animateTiles(before:ReturnType<typeof captureTiles>,pile?:DOMRect){
 if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 const cleanups:(()=>void)[]=[];
 const animations:Animation[]=[];
 const groups=new Map<Element, {el:HTMLElement;clone:HTMLElement;dx:number;dy:number}[]>();
 let cancelled=false;
 for(const el of document.querySelectorAll<HTMLElement>('[data-tile-key]')){
  const from=before.get(el.dataset.tileKey!)??pile;
  if(!from)continue;
  const to=el.getBoundingClientRect();
  const dx=from.left-to.left,dy=from.top-to.top;
  if(Math.abs(dx)+Math.abs(dy)<2)continue;
  const clone=el.cloneNode(true) as HTMLElement;
  clone.removeAttribute('data-tile-key');clone.removeAttribute('data-motion');clone.setAttribute('aria-hidden','true');clone.classList.add('flying-tile');
  Object.assign(clone.style,{position:'fixed',left:`${to.left}px`,top:`${to.top}px`,width:`${to.width}px`,height:`${to.height}px`,margin:'0',pointerEvents:'none',zIndex:'50',transform:`translate(${dx}px,${dy}px)`});
  document.body.append(clone);el.style.visibility='hidden';
  const group=el.closest('.meld-motion')??el.closest('.player-motion')??el;
  if(!groups.has(group))groups.set(group,[]);
  groups.get(group)!.push({el,clone,dx,dy});
  cleanups.push(()=>{clone.remove();el.style.visibility=''});
 }
 const cancel=()=>{cancelled=true;animations.forEach(a=>a.cancel())};
 window.addEventListener('resize',cancel,{once:true});window.addEventListener('scroll',cancel,{once:true});
 try{
  // Table melds occur first in DOM order. Finish one destination group before
  // starting another; rack compaction follows the completed plays.
  for(const batch of groups.values()){
   if(cancelled)break;
   const active=batch.map(({clone,dx,dy},index)=>{
    const travel=Math.abs(dy)>100;
    clone.dataset.flight='active';
    const animation=clone.animate([
     {transform:`translate(${dx}px,${dy}px) scale(1)`,boxShadow:'0 4px 8px #0002'},
     {offset:.45,transform:`translate(${dx*.55}px,${dy*.55-24}px) scale(1.12)`,boxShadow:'0 12px 20px #0003'},
     {transform:'translate(0,0) scale(1)',boxShadow:'0 1px 2px #0001'}
    ],{duration:travel?950:650,delay:Math.min(index*60,180),fill:'both',easing:'cubic-bezier(.22,.65,.25,1)'});
    animations.push(animation);return animation;
   });
   await Promise.all(active.map(a=>a.finished.catch(()=>{})));
   batch.forEach(({el,clone})=>{clone.remove();el.style.visibility=''});
   active.forEach(a=>a.cancel());
   if(!cancelled&&groups.size>1)await new Promise(resolve=>setTimeout(resolve,160));
  }
 }finally{window.removeEventListener('resize',cancel);window.removeEventListener('scroll',cancel);animations.forEach(a=>a.cancel());cleanups.forEach(fn=>fn())}
}
