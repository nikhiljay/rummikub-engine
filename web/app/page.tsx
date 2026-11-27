'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {Card,CardHeader,CardTitle,CardDescription,CardContent,CardAction} from '@/components/ui/card';
import {Alert,AlertTitle,AlertDescription} from '@/components/ui/alert';
import {Field,FieldGroup,FieldLabel} from '@/components/ui/field';
import {NativeSelect,NativeSelectOption} from '@/components/ui/native-select';

type Game={id:string;token:string;racks:number[][];table:number[][];opened:boolean[];turn:number;revision:number;pile_count:number;winners:number[];action:string;sets:number};
function difference(a:number[],b:number[]){
 const remaining=[...b]; return a.filter(id=>{const i=remaining.indexOf(id);if(i<0)return true;remaining.splice(i,1);return false});
}
function tileKeys(tiles:number[]){const counts=new Map<number,number>();return tiles.map(id=>{const n=counts.get(id)||0;counts.set(id,n+1);return {id,key:`${id}-${n}`}})}
const names=['Red','Blue','Black','Orange'];
function JokerFace(){
 return <svg viewBox="0 0 40 44" className="joker-face" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
 <ellipse cx="20" cy="23" rx="16" ry="18"/>
 <path d="M14 10c4-4 11-2 12 2M15 13c4-3 8-1 10 1M17 16c2-1 4-1 6 0"/>
 <path d="M8 21c3-4 7-4 9-1M23 20c3-3 7-2 9 1M10 23l5-1-2 4M25 22l5 1-3 3M20 20l-3 8 5 1"/>
 <path d="M10 29c3 2 4 2 6 2M25 31c2 0 4-1 5-2M13 32c4 6 11 6 15-1M17 34l1 3M22 34l-1 3"/>
 </svg>
}
function Tile({id,motion}:{id:number;motion?:string}) {
 const color=id===52?'Joker':names[Math.floor(id/13)];
 const label=id===52?'Joker':`${color} ${id%13+1}`;
 return <span className="game-tile" data-color={color} data-motion={motion} aria-label={label} title={label}>{id===52?<JokerFace/>:<span>{id%13+1}</span>}</span>
}
export default function Home(){
 const [players,setPlayers]=useState(4),[game,setGame]=useState<Game|null>(null),[running,setRunning]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const lock=useRef(false);
 const current=useRef<Game|null>(null);
 const [previous,setPrevious]=useState<Game|null>(null),[departing,setDeparting]=useState<number[]>([]);
 const request=useCallback(async(path:string,body:object)=>{
   if(lock.current)return;
   lock.current=true;setBusy(true);setError('');
   try{const r=await fetch('/api/games'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json();if(!r.ok)throw new Error(typeof data.detail==='string'?data.detail:'Unable to update the game.');const before=current.current;
   if(before&&before.id===data.id){
     const leaving=difference(before.racks[before.turn],data.racks[before.turn]);
     setDeparting(leaving);
     if(leaving.length&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches)await new Promise(resolve=>setTimeout(resolve,650));
     setPrevious(before);
   }else setPrevious(null);
   setDeparting([]);current.current=data;setGame(data);if(data.winners.length)setRunning(false)}
   catch(e){setError(e instanceof Error?e.message:'Request failed');setRunning(false)}finally{lock.current=false;setBusy(false)}
 },[]);
 const step=useCallback(()=>{if(game&&!game.winners.length)void request(`/${game.id}/step`,{revision:game.revision,token:game.token})},[game,request]);
 useEffect(()=>{if(!running||busy||!game||game.winners.length)return;const timer=setTimeout(step,1800);return()=>clearTimeout(timer)},[running,busy,game,step]);
 function newGame(){setRunning(false);void request('',{players,seed:Math.floor(Math.random()*2147483647)})}
 const lastPlayer=previous&&previous.id===game?.id?previous.turn:null;
 const moved=lastPlayer!==null&&game?difference(previous!.racks[lastPlayer],game.racks[lastPlayer]):[];
 const drawn=lastPlayer!==null&&game?difference(game.racks[lastPlayer],previous!.racks[lastPlayer]):[];
 const oldMelds=previous?previous.table.map(m=>m.join(',')):[];
 const meldOccurrences=new Map<string,number>();
 return <main className="mx-auto flex max-w-6xl flex-col gap-6 p-4 sm:p-8">
 <header className="flex flex-col gap-1"><h1 className="text-xl font-semibold">Rummikub</h1><p className="text-sm text-muted-foreground">Watch a game, one move at a time.</p></header>
 <div className="flex flex-wrap items-end gap-3">
 <FieldGroup className="w-36 shrink-0"><Field><FieldLabel htmlFor="players">Players</FieldLabel><NativeSelect className="w-36" id="players" value={players} disabled={busy||running} onChange={e=>setPlayers(Number(e.target.value))}>{[2,3,4,5,6,7,8].map(n=><NativeSelectOption key={n} value={n}>{n} players</NativeSelectOption>)}</NativeSelect></Field></FieldGroup>
 <Button variant="outline" disabled={busy} onClick={newGame}>New game</Button>
 <Button disabled={!game||!!game.winners.length} onClick={()=>setRunning(v=>!v)}>{running?'Pause':'Play'}</Button>
 <Button variant="outline" disabled={!game||busy||running||!!game.winners.length} onClick={step}>{busy?'Thinking…':'Step'}</Button>
 </div>
 <p className="text-xs text-muted-foreground">{game?.sets??(players>4?2:1)} tile set{(game?.sets??(players>4?2:1))===2?'s':''} · 14 tiles per player · all racks visible to you. Bots use their own rack and the table.</p>
 {error&&<Alert variant="destructive"><AlertTitle>Simulation stopped</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
 {game?.winners.length>0&&<Alert><AlertTitle>{game.winners.length===1?`Player ${game.winners[0]+1} wins`:`Tie: players ${game.winners.map(i=>i+1).join(', ')}`}</AlertTitle><AlertDescription>Start a new game to deal again.</AlertDescription></Alert>}
 <Card><CardHeader><CardTitle>Table</CardTitle><CardDescription>{game?`${game.pile_count} tiles to draw · ${game.revision} turns played`:'Choose the number of players, then start a new game.'}</CardDescription>{game&&!game.winners.length&&<CardAction><Badge variant="secondary">Player {game.turn+1}’s turn</Badge></CardAction>}</CardHeader><CardContent className="flex min-h-32 flex-wrap content-start gap-4">{game?.table.length?game.table.map(meld=>{const signature=meld.join(',');const occurrence=meldOccurrences.get(signature)||0;meldOccurrences.set(signature,occurrence+1);const changed=!!previous&&oldMelds.filter(m=>m===signature).length<=occurrence;return <div className="meld-motion flex flex-wrap gap-1" data-changed={changed} key={`${signature}-${occurrence}`} aria-label={changed?'New or rearranged meld':'Meld'}>{tileKeys(meld).map(({id,key})=><Tile key={key} id={id}/>)}</div>}):<p className="text-sm text-muted-foreground">Melds will appear here.</p>}</CardContent></Card>
 {game&&<><div className="move-summary flex flex-wrap items-center gap-2" key={`${game.id}-${game.revision}`}><p role="status" className="text-sm text-muted-foreground">{game.action}</p>{(moved.length?moved:drawn).map((id,j)=><Tile id={id} key={j}/>)} </div><div className="grid gap-4 sm:grid-cols-2">{game.racks.map((rack,i)=><Card key={i} data-active={game.turn===i&&!game.winners.length} className="player-motion"><CardHeader><CardTitle>Player {i+1}</CardTitle><CardDescription>{rack.length} tiles · {game.opened[i]?'Opened':'Needs 30 to open'}</CardDescription><CardAction>{game.winners.includes(i)?<Badge variant="winner">Winner</Badge>:game.turn===i&&!game.winners.length?<Badge variant="playing">Playing</Badge>:null}</CardAction></CardHeader><CardContent className="flex flex-wrap gap-1">{tileKeys(rack).map(({id,key})=>{const occurrence=Number(key.split('-')[1]);const outgoing=game.turn===i&&occurrence>=rack.filter(t=>t===id).length-departing.filter(t=>t===id).length;const incoming=lastPlayer===i&&occurrence>=(previous?.racks[i].filter(t=>t===id).length??0);return <Tile key={key} id={id} motion={outgoing?'out':incoming?'in':undefined}/>})}</CardContent></Card>)}</div></>}
 <footer className="text-xs leading-relaxed text-muted-foreground">Policy: maximize tiles played this turn, with a two-second search limit. This is a greedy baseline, not optimal whole-game play. Permissive joker rules; at most two jokers per meld. Five to eight players use two sets.</footer>
 </main>
}
