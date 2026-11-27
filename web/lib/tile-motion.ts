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
 let incoming=0;
 for(const el of document.querySelectorAll<HTMLElement>('[data-tile-key]')){
  const from=before.get(el.dataset.tileKey!)??pile;
  if(!from)continue;
  const to=el.getBoundingClientRect();
  const dx=from.left-to.left,dy=from.top-to.top;
  if(Math.abs(dx)+Math.abs(dy)<2)continue;
  const clone=el.cloneNode(true) as HTMLElement;
  clone.removeAttribute('data-tile-key');clone.removeAttribute('data-motion');clone.setAttribute('aria-hidden','true');clone.classList.add('flying-tile');
  Object.assign(clone.style,{position:'fixed',left:`${to.left}px`,top:`${to.top}px`,width:`${to.width}px`,height:`${to.height}px`,margin:'0',pointerEvents:'none',zIndex:'50'});
  document.body.append(clone);el.style.visibility='hidden';
  const travel=Math.abs(dy)>100;
  const duration=travel?1100:750,delay=travel?Math.min(incoming++*80,400):0;
  const animation=clone.animate([{transform:`translate(${dx}px,${dy}px) scale(1)`,boxShadow:'0 4px 8px #0002'},{offset:.45,transform:`translate(${dx*.55}px,${dy*.55-24}px) scale(1.12)`,boxShadow:'0 12px 20px #0003'},{transform:'translate(0,0) scale(1)',boxShadow:'0 1px 2px #0001'}],{duration,delay,fill:'both',easing:'cubic-bezier(.22,.65,.25,1)'});
  animations.push(animation);cleanups.push(()=>{animation.cancel();clone.remove();el.style.visibility=''});
 }
 const cancel=()=>animations.forEach(a=>a.cancel());
 window.addEventListener('resize',cancel,{once:true});window.addEventListener('scroll',cancel,{once:true});
 try{await Promise.all(animations.map(a=>a.finished.catch(()=>{})))}finally{window.removeEventListener('resize',cancel);window.removeEventListener('scroll',cancel);cleanups.forEach(fn=>fn())}
}
