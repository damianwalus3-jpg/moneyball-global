import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, CheckCircle2, RefreshCw, ScanLine, XCircle, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, PageLoader, StatCard } from "@/components/app/ui-bits";
import { fmtOdds, fmtPct } from "@/lib/format";
import { d1LatestScanRunQuery, liveD1MatchPageQuery } from "@/lib/queries";
import { runD1DailyScan, type D1ScanResult } from "@/lib/d1-api";
import { brusselsDateKey, clearBrowserApiFootballKey, hasPendingBrowserApiFootballOdds, readBrowserApiFootballKey, saveBrowserApiFootballKey } from "@/lib/api-football-browser";
import { shouldRunEuropeDailyScan } from "@/lib/daily-scan";

export const Route=createFileRoute("/_authenticated/mecze")({
 head:()=>({meta:[{title:"Mecze i prognozy — MONEYBALL GLOBAL 2.0"}]}),
 loader:({context})=>context.queryClient.ensureQueryData(liveD1MatchPageQuery()),
 pendingComponent:PageLoader,
 component:Mecze,
});
type R=Record<string,unknown>;
function val(v:unknown,fallback="—"){return v==null||v===""?fallback:String(v);}
function num(v:unknown):number|null{const n=Number(v);return v==null||v===""||!Number.isFinite(n)?null:n;}
function when(v:unknown){if(!v)return"Godzina nieznana";const d=new Date(String(v));return Number.isNaN(d.getTime())?String(v):d.toLocaleString("pl-BE",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});}
function pick(market:string,value:string){
 if(market==="1X2")return ({"1":"1 · gospodarze","X":"X · remis","2":"2 · goście"} as Record<string,string>)[value]??value;
 if(market==="DOUBLE_CHANCE")return ({"1X":"1X · gospodarze lub remis","X2":"X2 · remis lub goście","12":"12 · bez remisu"} as Record<string,string>)[value]??value;
 return ({BTTS_YES:"Obie strzelą · TAK",BTTS_NO:"Obie strzelą · NIE","OVER_1.5":"Powyżej 1,5 gola","UNDER_1.5":"Poniżej 1,5 gola","OVER_2.5":"Powyżej 2,5 gola","UNDER_2.5":"Poniżej 2,5 gola","OVER_3.5":"Powyżej 3,5 gola","UNDER_3.5":"Poniżej 3,5 gola"} as Record<string,string>)[value]??value;
}
function form(value:unknown){
 const x=value&&typeof value==="object"?value as R:{};
 return String(x["wins"]??0)+"W · "+String(x["draws"]??0)+"R · "+String(x["losses"]??0)+"P";
}
function Mecze(){
 const query=useQuery(liveD1MatchPageQuery()),client=useQueryClient();
 const latestScanQuery=useQuery({...d1LatestScanRunQuery(),staleTime:0,refetchOnMount:"always",refetchOnWindowFocus:true,refetchOnReconnect:true,refetchInterval:5*60_000});
 const autoScanAttemptedDate=useRef<string|null>(null);
 const [apiKeyInput,setApiKeyInput]=useState("");
 const [apiKeySaved,setApiKeySaved]=useState(false);
 useEffect(()=>{const saved=readBrowserApiFootballKey();setApiKeyInput(saved);setApiKeySaved(Boolean(saved));},[]);
 const saveKey=()=>{try{saveBrowserApiFootballKey(apiKeyInput);setApiKeyInput(apiKeyInput.trim());setApiKeySaved(true);toast.success("Klucz zapisany tylko w tej przeglądarce.");}catch(e){toast.error(e instanceof Error?e.message:"Nie udało się zapisać klucza.");}};
 const removeKey=()=>{clearBrowserApiFootballKey();setApiKeyInput("");setApiKeySaved(false);toast.success("Lokalny klucz został usunięty.");};
 const scan=useMutation({
  mutationFn:runD1DailyScan,
  onSuccess:async(result:D1ScanResult)=>{
   toast.success("Skan zakończony: "+result.matches_found+" meczów, "+result.approved+" zatwierdzonych, "+result.rejected+" odrzuconych.");
   await Promise.all([
    client.invalidateQueries({queryKey:["live-d1-match-page"]}),
    client.invalidateQueries({queryKey:["d1-latest-scan-run"]}),
    client.invalidateQueries({queryKey:["d1-dashboard"]}),
    client.invalidateQueries({queryKey:["d1-coupon-page-data"]}),
    client.invalidateQueries({queryKey:["live-d1-statistics"]}),
   ]);
  },
  onError:(e:Error)=>toast.error(e.message),
 });
 const startScan=()=>{try{const current=readBrowserApiFootballKey();if(apiKeyInput.trim()&&apiKeyInput.trim()!==current){saveBrowserApiFootballKey(apiKeyInput);setApiKeySaved(true);}if(!readBrowserApiFootballKey()){toast.error("Najpierw wklej i zapisz klucz API-Football.");return;}autoScanAttemptedDate.current=today;scan.mutate();}catch(e){toast.error(e instanceof Error?e.message:"Nie udało się uruchomić skanu.");}};
 const today=brusselsDateKey();
 const oddsContinuationPending=hasPendingBrowserApiFootballOdds(today);
 useEffect(()=>{
  if(!apiKeySaved||!latestScanQuery.isSuccess||latestScanQuery.isFetching||scan.isPending||autoScanAttemptedDate.current===today)return;
  autoScanAttemptedDate.current=today;
  const lastScan=latestScanQuery.data;
  if(shouldRunEuropeDailyScan(lastScan,today)){
   toast.info("Automatycznie uruchamiam dzienny skan europejskich lig.");
   scan.mutate();
  }
 },[apiKeySaved,latestScanQuery.data,latestScanQuery.isSuccess,latestScanQuery.isFetching,scan.isPending,today]);
 if(query.isPending)return <PageLoader/>;
 if(query.isError||!query.data)return <div className="surface-card p-5 text-sm text-destructive">Nie udało się pobrać meczów z D1. <Button variant="outline" size="sm" onClick={()=>void query.refetch()}>Spróbuj ponownie</Button></div>;
 const data=query.data,matches=data.matches as R[],predictions=data.predictions as R[];
 const byMatch=new Map<string,R[]>();
 for(const p of predictions){const id=String(p["match_id"]??"");const rows=byMatch.get(id)??[];rows.push(p);byMatch.set(id,rows);}
 const approved=predictions.filter(x=>x["verdict"]==="WYBRANY").length,rejected=predictions.length-approved;
 const latest=data.latest_scan as R|null,result=scan.data as D1ScanResult|undefined;
 const historyContinuationPending=/teams_pending=[1-9][0-9]*/.test(String(latest?.["notes"]??""));
 return <div>
  <PageHeader eyebrow="Terminarz · kursy · model Poisson · Europe/Brussels" title="Mecze i prognozy"
   description="Codziennie pobieramy dostępne europejskie rozgrywki seniorów mężczyzn: ligi, puchary krajowe i UEFA. Pokazujemy każdy mecz; brak historii lub kursu blokuje zatwierdzenie, nie widoczność. Pierwszy potwierdzony kurs zostaje zablokowany."
   actions={<Button onClick={startScan} disabled={scan.isPending}><ScanLine className={scan.isPending?"animate-pulse":""}/>{scan.isPending?"Analizuję…":oddsContinuationPending&&historyContinuationPending?"Kontynuuj historię i kursy":oddsContinuationPending?"Kontynuuj pobieranie kursów":historyContinuationPending?"Dokończ historię drużyn":"Uruchom skan"}</Button>}/>
  <div className="surface-card mb-4 space-y-3 p-3">
   <div>
    <div className="font-semibold text-sm">Klucz API-Football · zapis lokalny</div>
    <p className="mt-1 text-xs text-muted-foreground">Klucz służy do pobrania terminarza i kursów wszystkich dostępnych bukmacherów z API-Football oraz odczytu statusu pakietu. Jest zapisany lokalnie w tej przeglądarce; nie trafia do bazy MONEYBALL.</p>
   </div>
   <input type="password" value={apiKeyInput} onChange={event=>{setApiKeyInput(event.target.value);setApiKeySaved(false);}} placeholder="Wklej klucz API-Football Pro" autoComplete="off" autoCapitalize="none" spellCheck={false} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"/>
   <div className="flex flex-wrap items-center gap-2">
    <Button size="sm" onClick={saveKey} disabled={!apiKeyInput.trim()}>Zapisz na tym urządzeniu</Button>
    <Button size="sm" variant="outline" onClick={removeKey} disabled={!apiKeySaved&&!apiKeyInput}>Usuń klucz</Button>
    <span className="text-xs text-muted-foreground">{apiKeySaved?"Klucz zapisany lokalnie":"Klucz nie jest jeszcze zapisany"}</span>
   </div>
  </div>
  <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
   <StatCard label="Mecze dzisiaj" value={matches.length} icon={CalendarDays}/>
   <StatCard label="Prognozy" value={predictions.length}/>
   <StatCard label="Zatwierdzone" value={approved} tone="primary" icon={CheckCircle2}/>
   <StatCard label="Odrzucone" value={rejected} tone="warning" icon={XCircle}/>
  </div>
  <div className="surface-card mb-4 flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
   <div><div className="font-semibold">Ostatni skan · {val(latest?.["status"],"brak")}</div><div className="text-muted-foreground">{when(latest?.["started_at"])} · {val(latest?.["notes"],"Jeszcze nie wykonano")}</div></div>
   <Button variant="outline" size="sm" onClick={()=>void query.refetch()} disabled={query.isFetching}><RefreshCw className={query.isFetching?"animate-spin":""}/> Odśwież</Button>
  </div>
  {!apiKeySaved&&<div className="mb-4 flex items-start gap-2 rounded-lg border border-warning/40 p-3 text-sm"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning"/><div><strong>Zapisz klucz API-Football na tym urządzeniu.</strong><p className="text-muted-foreground">Klucz jest potrzebny do pobrania terminarza. Bez niego skan nie pobierze terminarza API-Football.</p></div></div>}
  {result && (
   <div className="surface-card mb-4 p-3 text-sm">
    <strong>Raport bieżącego skanu</strong>
    <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4">
     <div>Mecze europejskie: {result.matches_found}</div>
     <div>Prognozy zapisane: {result.predictions_created}</div>
     <div>Kursy bukmacherskie: {result.fresh_bookmaker_quotes??result.fresh_belgian_quotes}</div>
     <div>API-Football: {result.api_football_status}{result.api_football_transport==="browser"?" · telefon":""}</div>
    </div>
    <div className="mt-2 text-xs text-muted-foreground">
     API-Football: {result.api_football_fixtures_total??result.matches_found} spotkań w odpowiedzi · {result.api_football_fixtures_eligible??result.matches_found} po filtrze lig europejskich · {Math.max(0,Number(result.api_football_fixtures_total??result.matches_found)-Number(result.api_football_fixtures_eligible??result.matches_found))} wykluczonych · źródło: {result.api_football_fixture_source??"—"} · kursy: {result.api_football_odds_pages_fetched??0}/{result.api_football_odds_pages_total??0} stron {result.api_football_odds_complete===false?"(częściowo)":""}
    </div>
    {result.api_football_filter_diagnostics&&(
     <div className="mt-3 rounded-lg border border-border p-3">
      <div className="font-semibold">Katalog lig i przyczyny odrzucenia</div>
      <div className="mt-1 text-xs text-muted-foreground">Sezony katalogu: {result.api_football_filter_diagnostics.catalog_seasons.join(", ")||"brak"} · trafienia pamięci lokalnej: {result.api_football_filter_diagnostics.catalog_cache_hits} · katalog użyty awaryjnie: {result.api_football_filter_diagnostics.stale_catalog_seasons.join(", ")||"nie"}</div>
      <div className="mt-1 grid grid-cols-2 gap-1 text-xs text-muted-foreground sm:grid-cols-3">
       {Object.entries(result.api_football_filter_diagnostics.reasons).map(([reason,count])=><div key={reason}>{reason}: {count}</div>)}
      </div>
      {result.api_football_filter_diagnostics.samples.length>0&&<div className="mt-2 space-y-1 text-xs text-muted-foreground">
       {result.api_football_filter_diagnostics.samples.slice(0,8).map((sample,index)=><div key={index}>{sample.country} · {sample.competition} · typ katalogu: {sample.type||"brak"} · ID ligi: {sample.league_id||"brak"} · {sample.home} – {sample.away} → {sample.reason}</div>)}
      </div>}
     </div>
    )}
    {result.history_sync&&<div className="mt-2 text-xs text-muted-foreground">Historia drużyn z API-Football: {result.history_sync.results_saved} zweryfikowanych wyników zapisanych · zapytania {result.history_sync.teams_requested}/{result.history_sync.teams_total} · {result.history_sync.cached_teams} z pamięci · pozostało {result.history_sync.teams_pending} · {result.history_sync.complete?"pełna historia drużyn":"historia częściowa — ponów skan, aby dociągnąć brakujące zespoły"} · {result.history_sync.skipped_reason??"bez błędów"}.{result.history_sync.error?" "+result.history_sync.error.message:""}</div>}
    <div className="mt-1 text-xs text-muted-foreground">
     Rynki z potwierdzonym kursem: {result.model_markets_with_quotes??0}/{result.model_markets_evaluated??0} · zablokowane typy użyte ponownie: {result.locked_predictions_reused??0} · powtórzone odrzucenia bez kursu pominięte: {result.duplicate_unpriced_predictions_skipped??0}
    </div>
    {result.odds_provider && result.odds_provider_status!=="no_key" && result.odds_provider_status!=="not_configured" && (
     <div className="mt-3 rounded-lg border border-border p-3">
      <div className="font-semibold">Zapasowe źródło kursów: OddsPapi · Bwin Belgium</div>
      <div className="mt-1 text-xs text-muted-foreground">Status: {({imported:"zaimportowano",no_quotes:"brak świeżych kursów",no_key:"brak klucza API OddsPapi",provider_error:"błąd dostawcy",not_configured:"nie skonfigurowano"} as Record<string,string>)[String(result.odds_provider_status??"not_configured")]??"nieznany"} · sekret: {result.odds_provider_key_configured===true?"skonfigurowany":result.odds_provider_key_configured===false?"brak":"nieznany"} · zapisane świeże kursy: {result.odds_provider_quotes_imported??0}</div>
      {result.odds_provider_diagnostic&&<p className="mt-1 text-xs text-muted-foreground">{result.odds_provider_diagnostic.code} · {result.odds_provider_diagnostic.message}</p>}
      {result.odds_provider_import_diagnostics&&(
       <div className="mt-1 text-xs text-muted-foreground">
        Ligi europejskie: {result.odds_provider_import_diagnostics.tournaments_checked} · wydarzenia dostawcy: {result.odds_provider_import_diagnostics.provider_fixtures} · dopasowane mecze: {result.odds_provider_import_diagnostics.matched_fixtures} · świeże kursy: {result.odds_provider_import_diagnostics.quotes_saved} · stare: {result.odds_provider_import_diagnostics.stale_quotes} · bez czasu: {result.odds_provider_import_diagnostics.missing_timestamps} · zapytania: {result.odds_provider_import_diagnostics.requests}
       </div>
      )}
     </div>
    )}
    {result.api_football_odds_complete===false&&<div className="mt-2 text-xs text-warning">Pobieranie kursów jest częściowe. Postęp strony został zapisany na tym urządzeniu; naciśnij „Kontynuuj pobieranie kursów” po odblokowaniu limitu API, aby pobrać kolejne strony bez powtarzania poprzednich.</div>}
    {result.api_football_diagnostic && (
     <div className="mt-3 rounded-lg border border-border p-3">
      <div className="font-semibold">{result.api_football_diagnostic.code}</div>
      <p className="mt-1 text-muted-foreground">{result.api_football_diagnostic.message}</p>
      {result.api_football_account && (
       <div className="mt-2 text-xs text-muted-foreground">
        Pakiet: {result.api_football_account.plan??"nieznany"} · Subskrypcja aktywna: {result.api_football_account.subscription_active==null?"brak danych":result.api_football_account.subscription_active?"tak":"nie"} · Dziennie: {result.api_football_account.requests_current??"n/d"}/{result.api_football_account.requests_limit_day??"n/d"} · Pozostało: {result.api_football_account.requests_remaining??"n/d"} · Limit/min pozostało: {result.api_football_account.requests_per_minute_remaining??"n/d"}
       </div>
      )}
      {result.api_football_account_error && (
       <div className="mt-1 text-xs text-warning">
        Status planu API-Football: {result.api_football_account_error.code} · {result.api_football_account_error.message}
       </div>
      )}
      {result.api_football_bookmaker_queries && (
       <div className="mt-1 text-xs text-muted-foreground">
        Pobieranie kursów: {result.api_football_bookmaker_queries.map(query=>query.name+" (ID "+(query.id??"brak")+") — "+({returned:"zwrócono",empty:"0 wydarzeń",error:"błąd",not_in_catalog:"brak w katalogu",skipped_quota:"pominięto z powodu limitu"} as Record<string,string>)[query.status]+", "+query.fixtures+" wydarzeń, strony "+query.pages_fetched+"/"+query.pages_total).join(" · ")}
       </div>
      )}
      {result.api_football_odds_coverage && (
       <>
        <div className="mt-1 text-xs text-muted-foreground">
         Metadane dostępności odds w katalogu lig API-Football (nie oznaczają obecności kursów dla dzisiejszych meczów): {result.api_football_odds_coverage.covered} z kursami · {result.api_football_odds_coverage.not_covered} bez kursów · {result.api_football_odds_coverage.unknown} brak danych
        </div>
        <div className="mt-1 text-xs text-muted-foreground">
         Deklaracja katalogu API: {result.api_football_odds_coverage.leagues.map(league=>league.country+" · "+league.name+" — "+(league.odds_available===true?"odds: tak":league.odds_available===false?"odds: nie":"odds: brak danych")).join(" · ")}
        </div>
       </>
      )}
      <div className="mt-1 text-xs text-warning">
       Moneyball akceptuje kursy od dowolnego bukmachera zwróconego przez API-Football. Nazwa bukmachera i czas aktualizacji są zapisywane przy każdym kursie.
      </div>
      {result.api_football_import_diagnostics && (
       <>
        <div className="mt-1 text-xs text-muted-foreground">
        <div className="mt-1 text-xs text-muted-foreground">
         Rzeczywiste pokrycie kursami w tym skanie: {result.api_football_import_diagnostics.matched_fixtures}/{result.matches_found} meczów · rynki modelu z kursem: {result.model_markets_with_quotes??0}/{result.model_markets_evaluated??0}
        </div>
         Odpowiedź kursowa API: {result.api_football_import_diagnostics.provider_fixtures} wydarzeń · Dopasowane: {result.api_football_import_diagnostics.matched_fixtures} · Po ID: {result.api_football_import_diagnostics.matched_by_fixture_id} · Rozpoczęte/zakończone: {result.api_football_import_diagnostics.started_or_finished_fixtures} · Bukmacherzy z zaakceptowanymi kursami: {result.api_football_import_diagnostics.bookmakers_with_quotes} · Kursy wczytane: {result.api_football_import_diagnostics.mapped_quotes}
         </div>
         <div className="mt-1 text-xs text-muted-foreground">
          Wiersze z grupami bukmacherskimi: {result.api_football_import_diagnostics.odds_rows_with_bookmakers} · bez grup: {result.api_football_import_diagnostics.odds_rows_without_bookmakers} · aktualizacje starsze niż 6 h: {result.api_football_import_diagnostics.stale_odds_updates} · brak czasu aktualizacji: {result.api_football_import_diagnostics.missing_odds_updates} · czas z przyszłości: {result.api_football_import_diagnostics.future_odds_updates}
         </div>
         <div className="mt-1 text-xs text-muted-foreground">
          Katalog bukmacherów: {result.api_football_import_diagnostics.bookmaker_catalog_status} · bukmacherzy w katalogu: {result.api_football_import_diagnostics.available_bookmakers.map(book=>book.name+" (ID "+book.id+")").join(", ")||"brak"} · wszystkich operatorów: {result.api_football_import_diagnostics.bookmaker_catalog_total}
         </div>
         <div className="mt-1 text-xs text-muted-foreground">
          Nazwy z katalogu API (próbka): {result.api_football_import_diagnostics.bookmaker_catalog_names.join(", ")||"brak"}
         </div>
         <div className="mt-1 text-xs text-muted-foreground">
          Bukmacherzy z odpowiedzi: {result.api_football_import_diagnostics.observed_bookmakers.join(", ")||"brak"} · z zaimportowanymi rynkami: {result.api_football_import_diagnostics.accepted_bookmakers.join(", ")||"brak"}
         </div>
         {result.api_football_import_diagnostics.bookmaker_catalog_error && (
          <div className="mt-1 text-xs text-warning">
           Błąd katalogu bukmacherów: {result.api_football_import_diagnostics.bookmaker_catalog_error.message}
          </div>
         )}
        {result.api_football_import_diagnostics.unmatched_samples.length > 0 && (
         <div className="mt-1 text-xs text-muted-foreground">
          Przykładowe nazwy z API: {result.api_football_import_diagnostics.unmatched_samples.join(" · ")}
         </div>
        )}
       </>
      )}
     </div>
    )}
   </div>
  )}
  {matches.length===0?<EmptyState icon={CalendarDays} title="Brak meczów do analizy" description="Skan pobiera mecze zaplanowane na dzisiaj w europejskich ligach seniorów." action={<Button onClick={startScan} disabled={scan.isPending}>Uruchom skan</Button>}/>:<div className="grid gap-3">
   {matches.map(match=>{
    const rows=byMatch.get(String(match["id"]))??[];
    return <article key={String(match["id"])} className="surface-card p-4">
     <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><div className="eyebrow">{val(match["country"])} · {val(match["competition"])}</div><h2 className="mt-1 text-lg font-bold">{val(match["home_team"])} — {val(match["away_team"])}</h2><div className="text-xs text-muted-foreground">{when(match["kickoff_at"])} · {val(match["status"])}</div></div><Badge variant="outline">{rows.length} prognoz</Badge></div>
     {rows.length===0?<p className="mt-3 text-sm text-muted-foreground">{["live","inplay","1h","2h","ht","finished","ft","aet","pen","postponed","cancelled","abandoned"].includes(String(match["status"]??"").toLowerCase())?"Mecz rozpoczęty, zakończony lub niedostępny — Moneyball nie tworzy nowych typów przedmeczowych.":"Brak prognozy spełniającej warunki modelu lub brak zatwierdzonego kursu bukmacherskiego."}</p>:<div className="mt-3 grid gap-2">
      {rows.map(p=>{
       const cov=(p["data_coverage"]&&typeof p["data_coverage"]==="object"?p["data_coverage"]:{}) as R;
       const odds=num(p["odds"]),ev=num(cov["ev_percent"]),prob=num(p["probability"]),gross=odds==null?null:Math.round(5*odds*100)/100,chosen=p["verdict"]==="WYBRANY";
       return <div key={String(p["id"])} className="rounded-lg border border-border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><div className="font-semibold">{val(p["market"])} · {pick(String(p["market"]),String(p["selection"]))}</div><Badge variant={chosen?"success":"destructive"}>{chosen?"ZATWIERDZONY":"ODRZUCONY"}</Badge></div>
        {cov["odds_locked"]===true&&<div className="mt-1 text-xs text-success">Kurs zablokowany: {val(cov["odds_bookmaker"])} · {when(cov["odds_captured_at"])}</div>}
        <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
         <div><span className="text-muted-foreground">Model</span><div className="num font-semibold">{fmtPct(prob)}</div></div>
         <div><span className="text-muted-foreground">Kurs</span><div className="num font-semibold">{fmtOdds(odds)}</div></div>
         <div><span className="text-muted-foreground">EV</span><div className="num font-semibold">{ev==null?"—":(ev>0?"+":"")+ev.toFixed(2)+"%"}</div></div>
         <div><span className="text-muted-foreground">Zwrot z 5 €</span><div className="num font-semibold">{gross==null?"—":gross.toFixed(2)+" €"}</div></div>
        </div>
        {odds!=null&&<div className="mt-1 text-xs text-muted-foreground">{val(cov["odds_bookmaker"])} · kurs z {when(cov["odds_captured_at"])}</div>}
        <div className="mt-2 grid grid-cols-2 gap-2 text-xs"><div className="rounded bg-muted/50 p-2"><strong>{val(match["home_team"])}</strong><div className="text-muted-foreground">{form(cov["home_form"])}</div></div><div className="rounded bg-muted/50 p-2"><strong>{val(match["away_team"])}</strong><div className="text-muted-foreground">{form(cov["away_form"])}</div></div></div>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{val(p["rejection_reason"]??p["rationale"])}</p>
       </div>;
      })}
     </div>}
    </article>;
   })}
  </div>}
  <p className="mt-4 text-xs text-muted-foreground">Zwrot to szacunek brutto (stawka × kurs), a nie gwarantowana wygrana. xG, strzały, składy i kontuzje oznaczamy jako niedostępne, jeśli źródło ich nie dostarczy.</p>
 </div>;
}
