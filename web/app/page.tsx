'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {Card,CardHeader,CardTitle,CardDescription,CardContent,CardAction} from '@/components/ui/card';
import {Alert,AlertTitle,AlertDescription} from '@/components/ui/alert';
import {Field,FieldGroup,FieldLabel} from '@/components/ui/field';
import {NativeSelect,NativeSelectOption} from '@/components/ui/native-select';

type Game={id:string;token:string;racks:number[][];table:number[][];opened:boolean[];turn:number;revision:number;pile_count:number;winners:number[];action:string;sets:number};
const names=['Red','Blue','Black','Orange'];
function Tile({id}:{id:number}) {
 const color=id===52?'Joker':names[Math.floor(id/13)];
 return <span className="game-tile" data-color={color} aria-label={id===52?'Joker':`${color} ${id%13+1}`}><span>{id===52?'★':id%13+1}</span><small>{id===52?'J':color[0]}</small></span>
}
export default function Home(){
 const [players,setPlayers]=useState(4),[game,setGame]=useState<Game|null>(null),[running,setRunning]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const lock=useRef(false);
 const request=useCallback(async(path:string,body:object)=>{
   if(lock.current)return;
   lock.current=true;setBusy(true);setError('');
   try{const r=await fetch('/api/games'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json();if(!r.ok)throw new Error(typeof data.detail==='string'?data.detail:'Unable to update the game.');setGame(data);if(data.winners.length)setRunning(false)}
   catch(e){setError(e instanceof Error?e.message:'Request failed');setRunning(false)}finally{lock.current=false;setBusy(false)}
 },[]);
 const step=useCallback(()=>{if(game&&!game.winners.length)void request(`/${game.id}/step`,{revision:game.revision,token:game.token})},[game,request]);
 useEffect(()=>{if(!running||busy||!game||game.winners.length)return;const timer=setTimeout(step,500);return()=>clearTimeout(timer)},[running,busy,game,step]);
 function newGame(){setRunning(false);void request('',{players,seed:Math.floor(Math.random()*2147483647)})}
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
 <Card><CardHeader><CardTitle>Table</CardTitle><CardDescription>{game?`${game.pile_count} tiles to draw · ${game.revision} turns played`:'Choose the number of players, then start a new game.'}</CardDescription>{game&&!game.winners.length&&<CardAction><Badge variant="secondary">Player {game.turn+1}’s turn</Badge></CardAction>}</CardHeader><CardContent className="flex min-h-32 flex-wrap content-start gap-4">{game?.table.length?game.table.map((meld,i)=><div className="flex flex-wrap gap-1" key={i}>{meld.map((id,j)=><Tile key={j} id={id}/>)}</div>):<p className="text-sm text-muted-foreground">Melds will appear here.</p>}</CardContent></Card>
 {game&&<><p role="status" className="text-sm text-muted-foreground">{game.action}</p><div className="grid gap-4 sm:grid-cols-2">{game.racks.map((rack,i)=><Card key={i}><CardHeader><CardTitle>Player {i+1}</CardTitle><CardDescription>{rack.length} tiles · {game.opened[i]?'Opened':'Needs 30 to open'}</CardDescription><CardAction>{game.winners.includes(i)?<Badge>Winner</Badge>:game.turn===i&&!game.winners.length?<Badge variant="secondary">Playing</Badge>:null}</CardAction></CardHeader><CardContent className="flex flex-wrap gap-1">{rack.map((id,j)=><Tile key={j} id={id}/>)}</CardContent></Card>)}</div></>}
 <footer className="text-xs leading-relaxed text-muted-foreground">Policy: maximize tiles played this turn, with a two-second search limit. This is a greedy baseline, not optimal whole-game play. Permissive joker rules; at most two jokers per meld. Five to eight players use two sets.</footer>
 </main>
}
