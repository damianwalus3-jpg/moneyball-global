import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { History, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, PageLoader } from "@/components/app/ui-bits";
import { fetchD1History } from "@/lib/d1-api";
import { fmtOdds, fmtPct } from "@/lib/format";
type R=Record<string,unknown>;
export const Route=createFileRoute("/_authenticated/historia")({
 head:()=>({meta:[{title:"Historia — MONEYBALL GLOBAL 2.0"}]}),
 loader:async()=>await fetchD1History(100),
 pendingComponent:PageLoader,component:Historia
});
function val(v:unknown){return v==null||v===""?"—":String(v);}
function Historia(){
 const q=useQuery({queryKey:["d1-history"],queryFn:()=>fetchD1History(100),staleTime:60_000,refetchInterval:5*60_000});
 if(q.isPending)return <PageLoader/>;
 if(q.isError||!q.data)return <div className="surface-card p-4 text-sm text-destructive">Nie udało się wczytać historii D1: {q.error?.message} <Button onClick={()=>void q.refetch()}>Ponów</Button></div>;
 const rows=q.data.predictions as R[];
 return <div><PageHeader eyebrow="Każda decyzja zostaje zapisana" title="Historia / decyzje" description="Ostatnie prognozy zatwierdzone i odrzucone wraz z meczem, prawdopodobieństwem, kursem i uzasadnieniem." actions={<Button variant="outline" onClick={()=>void q.refetch()} disabled={q.isFetching}><RefreshCw className={q.isFetching?"animate-spin":""}/> Odśwież</Button>}/>
  {rows.length===0?<EmptyState icon={History} title="Historia jest pusta" description="Po pierwszym skanie pojawią się tu decyzje modelu."/>:<div className="grid gap-2">{rows.map(row=>{
   const match=(row["match"]&&typeof row["match"]==="object"?row["match"]:{}) as R,cov=(row["data_coverage"]&&typeof row["data_coverage"]==="object"?row["data_coverage"]:{}) as R,chosen=row["verdict"]==="WYBRANY";
   return <article key={val(row["id"])} className="surface-card p-3"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{val(match["home_team"])} — {val(match["away_team"])}</strong><Badge variant={chosen?"success":"destructive"}>{chosen?"ZATWIERDZONY":"ODRZUCONY"}</Badge></div>
    <div className="mt-1 text-xs text-muted-foreground">{val(match["competition"])} · {val(match["kickoff_at"])} · decyzja {val(row["created_at"])}</div>
    <div className="mt-2 flex flex-wrap gap-4 text-sm"><span>{val(row["market"])} · {val(row["selection"])}</span><span>Model {fmtPct(row["probability"]==null?null:Number(row["probability"]))}</span><span>Kurs {fmtOdds(row["odds"]==null?null:Number(row["odds"]))}</span><span>EV {val(cov["ev_percent"])}%</span></div>
    <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{val(row["rejection_reason"]??row["rationale"])}</p>
   </article>;
  })}</div>}
 </div>;
}
