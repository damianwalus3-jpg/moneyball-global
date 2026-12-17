-- Align legacy Supabase prediction/coupon gates with the all-bookmaker API-Football policy.
-- This changes only validation functions; it does not rewrite historical prices, picks or coupons.

CREATE OR REPLACE FUNCTION public.moneyball_prediction_has_sufficient_evidence(
  p_model_version text,
  p_data_source text,
  p_rationale text,
  p_data_coverage jsonb
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT nullif(btrim(coalesce(p_data_source,'')),'') IS NOT NULL
    AND upper(coalesce(p_data_source,'')) NOT IN ('NO_VERIFIED_SOURCE','BASELINE_FALLBACK')
    AND nullif(btrim(coalesce(p_rationale,'')),'') IS NOT NULL
    AND lower(coalesce(p_data_coverage->>'baseline_only','false')) <> 'true'
    AND nullif(btrim(coalesce(p_data_coverage->>'model_source_type','')),'') IS NOT NULL
    AND upper(coalesce(p_data_coverage->>'model_source_type','')) NOT IN ('BASELINE_ONLY','BEYONDELO_ONLY')
    AND CASE WHEN coalesce(p_data_coverage->>'model_coverage','') ~ '^[0-9]+([.][0-9]+)?$'
      THEN (p_data_coverage->>'model_coverage')::numeric >= 55 ELSE false END
    AND (
      (CASE WHEN coalesce(p_data_coverage->>'home_history_matches','') ~ '^[0-9]+$'
        THEN (p_data_coverage->>'home_history_matches')::integer ELSE 0 END >= 3
       AND CASE WHEN coalesce(p_data_coverage->>'away_history_matches','') ~ '^[0-9]+$'
        THEN (p_data_coverage->>'away_history_matches')::integer ELSE 0 END >= 3)
      OR (
        lower(coalesce(p_data_coverage->>'market_odds','false'))='true'
        AND upper(coalesce(p_data_coverage->>'odds_status',''))='CONFIRMED'
        AND lower(coalesce(p_data_coverage->>'odds_phase',''))='prematch'
        AND lower(coalesce(p_data_coverage->>'odds_suspended','false')) <> 'true'
        AND nullif(btrim(coalesce(p_data_coverage->>'odds_bookmaker','')),'') IS NOT NULL
        AND regexp_replace(lower(btrim(coalesce(p_data_coverage->>'odds_bookmaker',''))),'[^a-z0-9]+','','g')
          NOT IN ('unknown','na','none','null')
        AND coalesce(p_data_coverage->>'odds_source','') !~* '(tipsaudit|fair.?market|fair.?odds)'
      )
    );
$function$;

CREATE OR REPLACE FUNCTION public.moneyball_prediction_has_fresh_confirmed_odds(
  p_odds numeric,
  p_data_coverage jsonb,
  p_now timestamptz DEFAULT now()
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path TO ''
AS $function$
DECLARE
  v_source text := btrim(coalesce(p_data_coverage->>'odds_source',''));
  v_bookmaker text := btrim(coalesce(p_data_coverage->>'odds_bookmaker',''));
  v_captured timestamptz := public.moneyball_safe_timestamptz(p_data_coverage->>'odds_captured_at');
BEGIN
  IF p_odds IS NULL OR p_odds <= 1 OR v_source='' OR v_bookmaker='' THEN RETURN false; END IF;
  IF lower(regexp_replace(v_bookmaker,'[^a-z0-9]+','','g')) IN ('unknown','na','none','null') THEN RETURN false; END IF;
  IF v_source ~* '(tipsaudit|fair.?market|fair.?odds)' THEN RETURN false; END IF;
  IF upper(coalesce(p_data_coverage->>'odds_status','')) <> 'CONFIRMED' THEN RETURN false; END IF;
  IF lower(coalesce(p_data_coverage->>'odds_phase','')) <> 'prematch' THEN RETURN false; END IF;
  IF lower(coalesce(p_data_coverage->>'odds_suspended','false'))='true' THEN RETURN false; END IF;
  IF v_captured IS NULL OR v_captured>p_now OR v_captured<p_now-interval '6 hours' THEN RETURN false; END IF;
  IF lower(v_source)='manual' AND coalesce(p_data_coverage->>'odds_source_url','') !~* '^https?://[^[:space:]]+$' THEN RETURN false; END IF;
  RETURN true;
END;
$function$;

DO $all_bookmaker_odds_assertions$
DECLARE
  v_now timestamptz := now();
  v_pinnacle jsonb := jsonb_build_object(
    'odds_source','API-Football',
    'odds_bookmaker','Pinnacle',
    'odds_status','CONFIRMED',
    'odds_phase','prematch',
    'odds_suspended',false,
    'odds_captured_at',now()::text
  );
  v_bet365 jsonb := jsonb_build_object(
    'odds_source','API-Football',
    'odds_bookmaker','Bet365',
    'odds_status','CONFIRMED',
    'odds_phase','prematch',
    'odds_suspended',false,
    'odds_captured_at',now()::text
  );
  v_evidence jsonb;
BEGIN
  IF NOT public.moneyball_prediction_has_fresh_confirmed_odds(2.10,v_pinnacle,v_now) THEN
    RAISE EXCEPTION 'Fresh Pinnacle pre-match quote was unexpectedly rejected.';
  END IF;
  IF NOT public.moneyball_prediction_has_fresh_confirmed_odds(2.05,v_bet365,v_now) THEN
    RAISE EXCEPTION 'Fresh Bet365 pre-match quote was unexpectedly rejected.';
  END IF;
  IF public.moneyball_prediction_has_fresh_confirmed_odds(2.10,v_pinnacle || jsonb_build_object('odds_bookmaker','unknown'),v_now) THEN
    RAISE EXCEPTION 'Quote with unknown bookmaker identity was unexpectedly accepted.';
  END IF;
  IF public.moneyball_prediction_has_fresh_confirmed_odds(2.10,v_pinnacle || jsonb_build_object('odds_phase','inplay'),v_now) THEN
    RAISE EXCEPTION 'In-play quote was unexpectedly accepted.';
  END IF;
  IF public.moneyball_prediction_has_fresh_confirmed_odds(2.10,v_pinnacle || jsonb_build_object('odds_captured_at',(v_now-interval '7 hours')::text),v_now) THEN
    RAISE EXCEPTION 'Stale quote was unexpectedly accepted.';
  END IF;

  v_evidence := jsonb_build_object(
    'model_source_type','MARKET_ODDS_MODEL',
    'model_coverage',60,
    'market_odds',true,
    'odds_status','CONFIRMED',
    'odds_phase','prematch',
    'odds_suspended',false,
    'odds_bookmaker','Pinnacle',
    'odds_source','API-Football',
    'home_history_matches',1,
    'away_history_matches',1
  );
  IF NOT public.moneyball_prediction_has_sufficient_evidence(
    'MONEYBALL GLOBAL 3.8','API-Football','Market quote and model evidence',v_evidence
  ) THEN
    RAISE EXCEPTION 'Market evidence with Pinnacle quote was unexpectedly rejected.';
  END IF;
  IF public.moneyball_prediction_has_sufficient_evidence(
    'MONEYBALL GLOBAL 3.8','API-Football','Market quote and model evidence',
    v_evidence || jsonb_build_object('odds_bookmaker','')
  ) THEN
    RAISE EXCEPTION 'Market evidence without a bookmaker name was unexpectedly accepted.';
  END IF;
END;
$all_bookmaker_odds_assertions$;

-- Production trigger alignment: accept any named operator and freeze the first confirmed quote.

-- Production trigger alignment: accept any named operator and freeze the first confirmed quote.

CREATE OR REPLACE FUNCTION public.moneyball_prediction_has_fresh_confirmed_odds(
  p_odds numeric,
  p_data_coverage jsonb,
  p_now timestamptz DEFAULT now()
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path TO ''
AS $function$
DECLARE
  v_source text := btrim(coalesce(p_data_coverage->>'odds_source',''));
  v_bookmaker text := btrim(coalesce(p_data_coverage->>'odds_bookmaker',''));
  v_captured timestamptz := public.moneyball_safe_timestamptz(p_data_coverage->>'odds_captured_at');
  v_polled timestamptz := public.moneyball_safe_timestamptz(p_data_coverage->>'odds_provider_polled_at');
  v_price timestamptz := public.moneyball_safe_timestamptz(p_data_coverage->>'odds_price_timestamp');
  v_locked_at timestamptz := public.moneyball_safe_timestamptz(p_data_coverage->>'odds_locked_at');
  v_immutable_lock boolean :=
    lower(coalesce(p_data_coverage->>'odds_locked','false'))='true'
    AND coalesce(p_data_coverage->>'odds_lock_policy','')='FIRST_CONFIRMED_PREMATCH_SNAPSHOT'
    AND v_captured IS NOT NULL
    AND v_locked_at IS NOT NULL
    AND v_captured<=p_now
    AND v_locked_at<=p_now
    AND v_locked_at>=v_captured
    AND (
      lower(v_source)='manual'
      OR (v_polled IS NOT NULL AND v_polled<=p_now AND v_price IS NOT NULL AND v_price<=p_now)
    );
BEGIN
  IF p_odds IS NULL OR p_odds<=1 OR v_source='' OR v_bookmaker='' THEN RETURN false; END IF;
  IF lower(regexp_replace(v_bookmaker,'[^a-z0-9]+','','g')) IN ('unknown','na','none','null') THEN RETURN false; END IF;
  IF v_source ~* '(tipsaudit|fair.?market|fair.?odds|strikerapi)' THEN RETURN false; END IF;
  IF upper(coalesce(p_data_coverage->>'odds_status',''))<>'CONFIRMED' THEN RETURN false; END IF;
  IF lower(coalesce(p_data_coverage->>'odds_phase',''))<>'prematch' THEN RETURN false; END IF;
  IF lower(coalesce(p_data_coverage->>'odds_suspended','false'))='true' THEN RETURN false; END IF;
  IF NOT v_immutable_lock THEN
    IF v_captured IS NULL OR v_captured>p_now OR v_captured<p_now-interval '6 hours' THEN
      RETURN false;
    END IF;
    IF lower(v_source)<>'manual' AND (
      v_polled IS NULL OR v_polled>p_now OR v_polled<p_now-interval '6 hours'
      OR v_price IS NULL OR v_price>p_now OR v_price<p_now-interval '6 hours'
    ) THEN
      RETURN false;
    END IF;
  END IF;
  IF lower(v_source)='manual'
     AND coalesce(p_data_coverage->>'odds_source_url','') !~* '^https?://[^[:space:]]+
  END IF;
  RETURN true;
END;
$function$;

-- Strict provider-quote predicate shared by both AFTER INSERT/UPDATE triggers.
-- It intentionally requires all three timestamps to be present and fresh.
CREATE OR REPLACE FUNCTION public.moneyball_provider_quote_is_fresh(
  p_odds numeric,
  p_bookmaker text,
  p_provider text,
  p_phase text,
  p_suspended boolean,
  p_mapped_market text,
  p_mapped_selection text,
  p_captured_at timestamptz,
  p_provider_polled_at timestamptz,
  p_price_timestamp timestamptz,
  p_now timestamptz DEFAULT now()
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  SELECT p_odds IS NOT NULL AND p_odds>1
    AND nullif(btrim(coalesce(p_bookmaker,'')),'') IS NOT NULL
    AND lower(regexp_replace(btrim(coalesce(p_bookmaker,'')),'[^a-z0-9]+','','g'))
      NOT IN ('unknown','na','none','null')
    AND nullif(btrim(coalesce(p_provider,'')),'') IS NOT NULL
    AND lower(coalesce(p_provider,'')) !~ '(tipsaudit|fair.?market|fair.?odds|strikerapi)'
    AND lower(coalesce(p_phase,''))='prematch'
    AND p_suspended IS FALSE
    AND upper(coalesce(p_mapped_market,'')) IN ('1X2','DOUBLE_CHANCE','GOALS')
    AND nullif(btrim(coalesce(p_mapped_selection,'')),'') IS NOT NULL
    AND p_captured_at IS NOT NULL AND p_captured_at<=p_now AND p_captured_at>=p_now-interval '6 hours'
    AND p_provider_polled_at IS NOT NULL AND p_provider_polled_at<=p_now AND p_provider_polled_at>=p_now-interval '6 hours'
    AND p_price_timestamp IS NOT NULL AND p_price_timestamp<=p_now AND p_price_timestamp>=p_now-interval '6 hours';
$function$;

-- Prediction insert/update: preserve a prior immutable snapshot; otherwise use
-- an already supplied valid quote or the earliest fresh quote available for this
-- exact owner/match/market/selection. No Bwin-specific priority remains.
CREATE OR REPLACE FUNCTION public.apply_latest_provider_odds_to_prediction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_quote public.provider_odds%rowtype;
  v_coverage jsonb;
  v_captured timestamptz;
  v_locked_at timestamptz;
  v_same_key boolean:=true;
  v_new_quote_supplied boolean:=true;
BEGIN
  IF TG_OP='UPDATE' THEN
    v_same_key :=
      OLD.match_id IS NOT DISTINCT FROM NEW.match_id
      AND OLD.market IS NOT DISTINCT FROM NEW.market
      AND coalesce(OLD.selection,OLD.pick) IS NOT DISTINCT FROM coalesce(NEW.selection,NEW.pick)
      AND coalesce(OLD.owner_id,OLD.user_id) IS NOT DISTINCT FROM coalesce(NEW.owner_id,NEW.user_id);
    v_new_quote_supplied :=
      NEW.data_coverage->>'odds_quote_id' IS DISTINCT FROM OLD.data_coverage->>'odds_quote_id'
      OR NEW.data_coverage->>'odds_source' IS DISTINCT FROM OLD.data_coverage->>'odds_source'
      OR NEW.data_coverage->>'odds_bookmaker' IS DISTINCT FROM OLD.data_coverage->>'odds_bookmaker'
      OR NEW.data_coverage->>'odds_captured_at' IS DISTINCT FROM OLD.data_coverage->>'odds_captured_at';
    IF NOT v_same_key AND NOT v_new_quote_supplied THEN
      NEW.odds:=NULL;
      NEW.data_coverage:=coalesce(NEW.data_coverage,'{}'::jsonb) - ARRAY[
        'market_odds','odds_source','odds_bookmaker','odds_captured_at',
        'odds_provider_polled_at','odds_price_timestamp','odds_status',
        'odds_phase','odds_suspended','odds_source_url','odds_locked',
        'odds_lock_policy','odds_locked_at','odds_quote_id'
      ];
    END IF;
  END IF;

  IF TG_OP='UPDATE'
     AND v_same_key
     AND OLD.odds IS NOT NULL
     AND public.moneyball_prediction_has_fresh_confirmed_odds(OLD.odds,OLD.data_coverage,now()) THEN
    v_coverage:=coalesce(OLD.data_coverage,'{}'::jsonb);
    v_captured:=public.moneyball_safe_timestamptz(v_coverage->>'odds_captured_at');
    v_locked_at:=coalesce(
      public.moneyball_safe_timestamptz(v_coverage->>'odds_locked_at'),
      now()
    );
    NEW.odds:=OLD.odds;
    NEW.data_source:=coalesce(OLD.data_source,NEW.data_source);
    NEW.data_coverage:=coalesce(NEW.data_coverage,'{}'::jsonb)
      || jsonb_strip_nulls(jsonb_build_object(
        'market_odds',true,
        'odds_status','CONFIRMED',
        'odds_source',v_coverage->>'odds_source',
        'odds_bookmaker',v_coverage->>'odds_bookmaker',
        'odds_captured_at',v_captured,
        'odds_provider_polled_at',v_coverage->>'odds_provider_polled_at',
        'odds_price_timestamp',v_coverage->>'odds_price_timestamp',
        'odds_phase','prematch',
        'odds_suspended',false,
        'odds_source_url',v_coverage->>'odds_source_url',
        'odds_locked',true,
        'odds_lock_policy','FIRST_CONFIRMED_PREMATCH_SNAPSHOT',
        'odds_locked_at',v_locked_at,
        'odds_quote_id',v_coverage->>'odds_quote_id'
      ));
    RETURN NEW;
  END IF;

  -- A valid fresh quote supplied by the caller is itself the first observed
  -- snapshot and must be locked before any later trigger can replace it.
  IF (TG_OP='INSERT' OR v_same_key OR v_new_quote_supplied)
     AND NEW.odds IS NOT NULL
     AND public.moneyball_prediction_has_fresh_confirmed_odds(NEW.odds,NEW.data_coverage,now()) THEN
    v_coverage:=coalesce(NEW.data_coverage,'{}'::jsonb);
    v_captured:=public.moneyball_safe_timestamptz(v_coverage->>'odds_captured_at');
    v_locked_at:=coalesce(
      public.moneyball_safe_timestamptz(v_coverage->>'odds_locked_at'),
      now()
    );
    NEW.data_coverage:=v_coverage || jsonb_build_object(
      'market_odds',true,
      'odds_status','CONFIRMED',
      'odds_locked',true,
      'odds_lock_policy','FIRST_CONFIRMED_PREMATCH_SNAPSHOT',
      'odds_locked_at',v_locked_at
    );
    RETURN NEW;
  END IF;

  -- Manual prices without a valid source URL never qualify as payout odds,
  -- and must not be silently replaced by an automated provider.
  IF lower(coalesce(NEW.data_coverage->>'odds_source',''))='manual' THEN
    RETURN NEW;
  END IF;

  SELECT po.* INTO v_quote
  FROM public.provider_odds po
  WHERE po.owner_id=coalesce(NEW.owner_id,NEW.user_id)
    AND po.match_id=NEW.match_id
    AND po.mapped_market=NEW.market
    AND po.mapped_selection=coalesce(NEW.selection,NEW.pick)
    AND public.moneyball_provider_quote_is_fresh(
      po.odds,po.bookmaker,po.provider,po.phase,po.suspended,
      po.mapped_market,po.mapped_selection,po.captured_at,
      po.provider_polled_at,po.price_timestamp,now()
    )
  ORDER BY po.captured_at ASC,po.id ASC
  LIMIT 1;

  IF FOUND THEN
    NEW.odds:=v_quote.odds;
    NEW.data_source:=coalesce(v_quote.provider,'provider')||'/'||v_quote.bookmaker;
    NEW.data_coverage:=coalesce(NEW.data_coverage,'{}'::jsonb)||jsonb_build_object(
      'market_odds',true,
      'odds_status','CONFIRMED',
      'odds_source',v_quote.provider,
      'odds_bookmaker',v_quote.bookmaker,
      'odds_captured_at',v_quote.captured_at,
      'odds_provider_polled_at',v_quote.provider_polled_at,
      'odds_price_timestamp',v_quote.price_timestamp,
      'odds_phase','prematch',
      'odds_suspended',false,
      'odds_locked',true,
      'odds_lock_policy','FIRST_CONFIRMED_PREMATCH_SNAPSHOT',
      'odds_locked_at',now(),
      'odds_quote_id',v_quote.id::text
    );
  END IF;
  RETURN NEW;
END;
$function$;

-- Quote ingestion: the first valid price locks each matching prediction.
-- Existing fresh quotes are promoted to a lock without changing their price.
CREATE OR REPLACE FUNCTION public.apply_provider_odds_to_matching_predictions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.moneyball_provider_quote_is_fresh(
    NEW.odds,NEW.bookmaker,NEW.provider,NEW.phase,NEW.suspended,
    NEW.mapped_market,NEW.mapped_selection,NEW.captured_at,
    NEW.provider_polled_at,NEW.price_timestamp,now()
  ) THEN
    RETURN NEW;
  END IF;

  UPDATE public.predictions p
  SET data_coverage=coalesce(p.data_coverage,'{}'::jsonb)||jsonb_build_object(
    'odds_status','CONFIRMED',
    'odds_locked',true,
    'odds_lock_policy','FIRST_CONFIRMED_PREMATCH_SNAPSHOT',
    'odds_locked_at',now()
  )
  WHERE p.match_id=NEW.match_id
    AND coalesce(p.owner_id,p.user_id)=NEW.owner_id
    AND p.market=NEW.mapped_market
    AND coalesce(p.selection,p.pick)=NEW.mapped_selection
    AND p.odds>1
    AND lower(coalesce(p.data_coverage->>'odds_source',''))<>'manual'
    AND lower(coalesce(p.data_coverage->>'odds_locked','false'))<>'true'
    AND public.moneyball_prediction_has_fresh_confirmed_odds(p.odds,p.data_coverage,now());

  UPDATE public.predictions p
  SET odds=NEW.odds,
      data_source=coalesce(NEW.provider,'provider')||'/'||NEW.bookmaker,
      data_coverage=coalesce(p.data_coverage,'{}'::jsonb)||jsonb_build_object(
        'market_odds',true,
        'odds_status','CONFIRMED',
        'odds_source',NEW.provider,
        'odds_bookmaker',NEW.bookmaker,
        'odds_captured_at',NEW.captured_at,
        'odds_provider_polled_at',NEW.provider_polled_at,
        'odds_price_timestamp',NEW.price_timestamp,
        'odds_phase','prematch',
        'odds_suspended',false,
        'odds_locked',true,
        'odds_lock_policy','FIRST_CONFIRMED_PREMATCH_SNAPSHOT',
        'odds_locked_at',now(),
        'odds_quote_id',NEW.id::text
      )
  WHERE p.match_id=NEW.match_id
    AND coalesce(p.owner_id,p.user_id)=NEW.owner_id
    AND p.market=NEW.mapped_market
    AND coalesce(p.selection,p.pick)=NEW.mapped_selection
    AND lower(coalesce(p.data_coverage->>'odds_source',''))<>'manual'
    AND lower(coalesce(p.data_coverage->>'odds_locked','false'))<>'true'
    AND NOT public.moneyball_prediction_has_fresh_confirmed_odds(p.odds,p.data_coverage,now());

  RETURN NEW;
END;
$function$;

-- Legacy duplicate trigger uses the same immutable all-bookmaker policy. The
-- second trigger becomes idempotent because the first one marks odds_locked.
CREATE OR REPLACE FUNCTION public.apply_provider_odds_to_predictions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.moneyball_provider_quote_is_fresh(
    NEW.odds,NEW.bookmaker,NEW.provider,NEW.phase,NEW.suspended,
    NEW.mapped_market,NEW.mapped_selection,NEW.captured_at,
    NEW.provider_polled_at,NEW.price_timestamp,now()
  ) THEN
    RETURN NEW;
  END IF;

  UPDATE public.predictions p
  SET data_coverage=coalesce(p.data_coverage,'{}'::jsonb)||jsonb_build_object(
    'odds_status','CONFIRMED',
    'odds_locked',true,
    'odds_lock_policy','FIRST_CONFIRMED_PREMATCH_SNAPSHOT',
    'odds_locked_at',now()
  )
  WHERE p.match_id=NEW.match_id
    AND coalesce(p.owner_id,p.user_id)=NEW.owner_id
    AND p.market=NEW.mapped_market
    AND coalesce(p.selection,p.pick)=NEW.mapped_selection
    AND p.odds>1
    AND lower(coalesce(p.data_coverage->>'odds_source',''))<>'manual'
    AND lower(coalesce(p.data_coverage->>'odds_locked','false'))<>'true'
    AND public.moneyball_prediction_has_fresh_confirmed_odds(p.odds,p.data_coverage,now());

  UPDATE public.predictions p
  SET odds=NEW.odds,
      data_source=coalesce(NEW.provider,'provider')||'/'||NEW.bookmaker,
      data_coverage=coalesce(p.data_coverage,'{}'::jsonb)||jsonb_build_object(
        'market_odds',true,
        'odds_status','CONFIRMED',
        'odds_source',NEW.provider,
        'odds_bookmaker',NEW.bookmaker,
        'odds_captured_at',NEW.captured_at,
        'odds_provider_polled_at',NEW.provider_polled_at,
        'odds_price_timestamp',NEW.price_timestamp,
        'odds_phase','prematch',
        'odds_suspended',false,
        'odds_locked',true,
        'odds_lock_policy','FIRST_CONFIRMED_PREMATCH_SNAPSHOT',
        'odds_locked_at',now(),
        'odds_quote_id',NEW.id::text
      )
  WHERE p.match_id=NEW.match_id
    AND coalesce(p.owner_id,p.user_id)=NEW.owner_id
    AND p.market=NEW.mapped_market
    AND coalesce(p.selection,p.pick)=NEW.mapped_selection
    AND lower(coalesce(p.data_coverage->>'odds_source',''))<>'manual'
    AND lower(coalesce(p.data_coverage->>'odds_locked','false'))<>'true'
    AND NOT public.moneyball_prediction_has_fresh_confirmed_odds(p.odds,p.data_coverage,now());

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.moneyball_provider_quote_is_fresh(
  numeric,text,text,text,boolean,text,text,timestamptz,timestamptz,timestamptz,timestamptz
) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.moneyball_provider_quote_is_fresh(
  numeric,text,text,text,boolean,text,text,timestamptz,timestamptz,timestamptz,timestamptz
) TO service_role;

REVOKE ALL ON FUNCTION public.apply_latest_provider_odds_to_prediction() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.apply_provider_odds_to_matching_predictions() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.apply_provider_odds_to_predictions() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_latest_provider_odds_to_prediction() TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_provider_odds_to_matching_predictions() TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_provider_odds_to_predictions() TO service_role;

DO $all_bookmaker_trigger_assertions$
DECLARE
  v_now timestamptz:=now();
BEGIN
  IF NOT public.moneyball_provider_quote_is_fresh(
    2.10,'Pinnacle','API-Football','prematch',false,'1X2','1',
    v_now,v_now,v_now,v_now
  ) THEN RAISE EXCEPTION 'Fresh Pinnacle quote must pass provider validation.'; END IF;
  IF NOT public.moneyball_provider_quote_is_fresh(
    1.95,'Bet365','API-Football','prematch',false,'1X2','1',
    v_now,v_now,v_now,v_now
  ) THEN RAISE EXCEPTION 'Fresh Bet365 quote must pass provider validation.'; END IF;
  IF public.moneyball_provider_quote_is_fresh(
    2.10,'unknown','API-Football','prematch',false,'1X2','1',
    v_now,v_now,v_now,v_now
  ) THEN RAISE EXCEPTION 'Unknown bookmaker must be rejected.'; END IF;
  IF public.moneyball_provider_quote_is_fresh(
    2.10,'Pinnacle','API-Football','inplay',false,'1X2','1',
    v_now,v_now,v_now,v_now
  ) THEN RAISE EXCEPTION 'In-play price must be rejected.'; END IF;
  IF public.moneyball_provider_quote_is_fresh(
    2.10,'Pinnacle','API-Football','prematch',true,'1X2','1',
    v_now,v_now,v_now,v_now
  ) THEN RAISE EXCEPTION 'Suspended price must be rejected.'; END IF;
  IF public.moneyball_prediction_has_fresh_confirmed_odds(
    2.10,
    jsonb_build_object(
      'odds_source','API-Football','odds_bookmaker','Pinnacle',
      'odds_status','CONFIRMED','odds_phase','prematch','odds_suspended',false,
      'odds_captured_at',(v_now-interval '7 hours')::text,
      'odds_provider_polled_at',(v_now-interval '7 hours')::text,
      'odds_price_timestamp',(v_now-interval '7 hours')::text,
      'odds_locked',true,'odds_lock_policy','FIRST_CONFIRMED_PREMATCH_SNAPSHOT',
      'odds_locked_at',(v_now-interval '6 hours')::text
    ),
    v_now
  ) THEN RAISE EXCEPTION 'A locked first quote must remain usable as an immutable snapshot.'; END IF;
END;
$all_bookmaker_trigger_assertions$;

-- Preserve one quote row per bookmaker as well as fixture/market/selection.

-- The old unique key omitted bookmaker, so two operators quoting the same
-- fixture/market/selection overwrote one another during PostgREST upsert.
-- The old constraint guarantees there are no duplicates under the wider key.
ALTER TABLE public.provider_odds
  DROP CONSTRAINT IF EXISTS provider_odds_provider_provider_fixture_id_market_group_id__key,
  DROP CONSTRAINT IF EXISTS provider_odds_provider_provider_fixture_id_market_group_id_market_id_selection_id_key;

ALTER TABLE public.provider_odds
  ADD CONSTRAINT provider_odds_bookmaker_quote_unique
  UNIQUE (provider,provider_fixture_id,bookmaker,market_group_id,market_id,selection_id);

-- Do not add a larger covering index while the Free-plan database is
-- already over its storage allowance. The existing match_market index can
-- still narrow the trigger lookup by match_id; revisit after quota recovery.

-- Recreate the quote sync triggers so updates to bookmaker/provider and each
-- timestamp also invoke the same all-bookmaker freshness and lock policy.
DROP TRIGGER IF EXISTS trg_apply_provider_odds_to_matching_predictions ON public.provider_odds;
CREATE TRIGGER trg_apply_provider_odds_to_matching_predictions
AFTER INSERT OR UPDATE OF odds,bookmaker,provider,provider_fixture_id,provider_polled_at,
  price_timestamp,captured_at,suspended,phase,mapped_market,mapped_selection
ON public.provider_odds
FOR EACH ROW EXECUTE FUNCTION public.apply_provider_odds_to_matching_predictions();

DROP TRIGGER IF EXISTS trg_apply_provider_odds_to_predictions ON public.provider_odds;
CREATE TRIGGER trg_apply_provider_odds_to_predictions
AFTER INSERT OR UPDATE OF odds,bookmaker,provider,provider_fixture_id,provider_polled_at,
  price_timestamp,captured_at,suspended,phase,mapped_market,mapped_selection
ON public.provider_odds
FOR EACH ROW EXECUTE FUNCTION public.apply_provider_odds_to_predictions();

DO $verify_bookmaker_unique_key_and_triggers$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.provider_odds'::regclass
      AND conname='provider_odds_bookmaker_quote_unique'
      AND pg_get_constraintdef(oid) LIKE '%provider, provider_fixture_id, bookmaker,%'
  ) THEN
    RAISE EXCEPTION 'Bookmaker-specific provider_odds unique constraint was not installed.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.provider_odds'::regclass
      AND contype='u'
      AND pg_get_constraintdef(oid) LIKE '%provider, provider_fixture_id, market_group_id%'
      AND pg_get_constraintdef(oid) NOT LIKE '%bookmaker%'
  ) THEN
    RAISE EXCEPTION 'Legacy unique constraint still blocks separate bookmakers.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    WHERE t.tgrelid='public.provider_odds'::regclass
      AND t.tgname='trg_apply_provider_odds_to_matching_predictions'
      AND pg_get_triggerdef(t.oid) ILIKE '%bookmaker%'
  ) THEN
    RAISE EXCEPTION 'Provider-odds trigger does not watch bookmaker updates.';
  END IF;
END;
$verify_bookmaker_unique_key_and_triggers$;
 THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$function$;

-- Strict provider-quote predicate shared by both AFTER INSERT/UPDATE triggers.
-- It intentionally requires all three timestamps to be present and fresh.
CREATE OR REPLACE FUNCTION public.moneyball_provider_quote_is_fresh(
  p_odds numeric,
  p_bookmaker text,
  p_provider text,
  p_phase text,
  p_suspended boolean,
  p_mapped_market text,
  p_mapped_selection text,
  p_captured_at timestamptz,
  p_provider_polled_at timestamptz,
  p_price_timestamp timestamptz,
  p_now timestamptz DEFAULT now()
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  SELECT p_odds IS NOT NULL AND p_odds>1
    AND nullif(btrim(coalesce(p_bookmaker,'')),'') IS NOT NULL
    AND lower(regexp_replace(btrim(coalesce(p_bookmaker,'')),'[^a-z0-9]+','','g'))
      NOT IN ('unknown','na','none','null')
    AND nullif(btrim(coalesce(p_provider,'')),'') IS NOT NULL
    AND lower(coalesce(p_provider,'')) !~ '(tipsaudit|fair.?market|fair.?odds|strikerapi)'
    AND lower(coalesce(p_phase,''))='prematch'
    AND p_suspended IS FALSE
    AND upper(coalesce(p_mapped_market,'')) IN ('1X2','DOUBLE_CHANCE','GOALS')
    AND nullif(btrim(coalesce(p_mapped_selection,'')),'') IS NOT NULL
    AND p_captured_at IS NOT NULL AND p_captured_at<=p_now AND p_captured_at>=p_now-interval '6 hours'
    AND p_provider_polled_at IS NOT NULL AND p_provider_polled_at<=p_now AND p_provider_polled_at>=p_now-interval '6 hours'
    AND p_price_timestamp IS NOT NULL AND p_price_timestamp<=p_now AND p_price_timestamp>=p_now-interval '6 hours';
$function$;

-- Prediction insert/update: preserve a prior immutable snapshot; otherwise use
-- an already supplied valid quote or the earliest fresh quote available for this
-- exact owner/match/market/selection. No Bwin-specific priority remains.
CREATE OR REPLACE FUNCTION public.apply_latest_provider_odds_to_prediction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_quote public.provider_odds%rowtype;
  v_coverage jsonb;
  v_captured timestamptz;
  v_locked_at timestamptz;
  v_same_key boolean:=true;
  v_new_quote_supplied boolean:=true;
BEGIN
  IF TG_OP='UPDATE' THEN
    v_same_key :=
      OLD.match_id IS NOT DISTINCT FROM NEW.match_id
      AND OLD.market IS NOT DISTINCT FROM NEW.market
      AND coalesce(OLD.selection,OLD.pick) IS NOT DISTINCT FROM coalesce(NEW.selection,NEW.pick)
      AND coalesce(OLD.owner_id,OLD.user_id) IS NOT DISTINCT FROM coalesce(NEW.owner_id,NEW.user_id);
    v_new_quote_supplied :=
      NEW.data_coverage->>'odds_quote_id' IS DISTINCT FROM OLD.data_coverage->>'odds_quote_id'
      OR NEW.data_coverage->>'odds_source' IS DISTINCT FROM OLD.data_coverage->>'odds_source'
      OR NEW.data_coverage->>'odds_bookmaker' IS DISTINCT FROM OLD.data_coverage->>'odds_bookmaker'
      OR NEW.data_coverage->>'odds_captured_at' IS DISTINCT FROM OLD.data_coverage->>'odds_captured_at';
    IF NOT v_same_key AND NOT v_new_quote_supplied THEN
      NEW.odds:=NULL;
      NEW.data_coverage:=coalesce(NEW.data_coverage,'{}'::jsonb) - ARRAY[
        'market_odds','odds_source','odds_bookmaker','odds_captured_at',
        'odds_provider_polled_at','odds_price_timestamp','odds_status',
        'odds_phase','odds_suspended','odds_source_url','odds_locked',
        'odds_lock_policy','odds_locked_at','odds_quote_id'
      ];
    END IF;
  END IF;

  IF TG_OP='UPDATE'
     AND v_same_key
     AND OLD.odds IS NOT NULL
     AND public.moneyball_prediction_has_fresh_confirmed_odds(OLD.odds,OLD.data_coverage,now()) THEN
    v_coverage:=coalesce(OLD.data_coverage,'{}'::jsonb);
    v_captured:=public.moneyball_safe_timestamptz(v_coverage->>'odds_captured_at');
    v_locked_at:=coalesce(
      public.moneyball_safe_timestamptz(v_coverage->>'odds_locked_at'),
      now()
    );
    NEW.odds:=OLD.odds;
    NEW.data_source:=coalesce(OLD.data_source,NEW.data_source);
    NEW.data_coverage:=coalesce(NEW.data_coverage,'{}'::jsonb)
      || jsonb_strip_nulls(jsonb_build_object(
        'market_odds',true,
        'odds_status','CONFIRMED',
        'odds_source',v_coverage->>'odds_source',
        'odds_bookmaker',v_coverage->>'odds_bookmaker',
        'odds_captured_at',v_captured,
        'odds_provider_polled_at',v_coverage->>'odds_provider_polled_at',
        'odds_price_timestamp',v_coverage->>'odds_price_timestamp',
        'odds_phase','prematch',
        'odds_suspended',false,
        'odds_source_url',v_coverage->>'odds_source_url',
        'odds_locked',true,
        'odds_lock_policy','FIRST_CONFIRMED_PREMATCH_SNAPSHOT',
        'odds_locked_at',v_locked_at,
        'odds_quote_id',v_coverage->>'odds_quote_id'
      ));
    RETURN NEW;
  END IF;

  -- A valid fresh quote supplied by the caller is itself the first observed
  -- snapshot and must be locked before any later trigger can replace it.
  IF (TG_OP='INSERT' OR v_same_key OR v_new_quote_supplied)
     AND NEW.odds IS NOT NULL
     AND public.moneyball_prediction_has_fresh_confirmed_odds(NEW.odds,NEW.data_coverage,now()) THEN
    v_coverage:=coalesce(NEW.data_coverage,'{}'::jsonb);
    v_captured:=public.moneyball_safe_timestamptz(v_coverage->>'odds_captured_at');
    v_locked_at:=coalesce(
      public.moneyball_safe_timestamptz(v_coverage->>'odds_locked_at'),
      now()
    );
    NEW.data_coverage:=v_coverage || jsonb_build_object(
      'market_odds',true,
      'odds_status','CONFIRMED',
      'odds_locked',true,
      'odds_lock_policy','FIRST_CONFIRMED_PREMATCH_SNAPSHOT',
      'odds_locked_at',v_locked_at
    );
    RETURN NEW;
  END IF;

  -- Manual prices without a valid source URL never qualify as payout odds,
  -- and must not be silently replaced by an automated provider.
  IF lower(coalesce(NEW.data_coverage->>'odds_source',''))='manual' THEN
    RETURN NEW;
  END IF;

  SELECT po.* INTO v_quote
  FROM public.provider_odds po
  WHERE po.owner_id=coalesce(NEW.owner_id,NEW.user_id)
    AND po.match_id=NEW.match_id
    AND po.mapped_market=NEW.market
    AND po.mapped_selection=coalesce(NEW.selection,NEW.pick)
    AND public.moneyball_provider_quote_is_fresh(
      po.odds,po.bookmaker,po.provider,po.phase,po.suspended,
      po.mapped_market,po.mapped_selection,po.captured_at,
      po.provider_polled_at,po.price_timestamp,now()
    )
  ORDER BY po.captured_at ASC,po.id ASC
  LIMIT 1;

  IF FOUND THEN
    NEW.odds:=v_quote.odds;
    NEW.data_source:=coalesce(v_quote.provider,'provider')||'/'||v_quote.bookmaker;
    NEW.data_coverage:=coalesce(NEW.data_coverage,'{}'::jsonb)||jsonb_build_object(
      'market_odds',true,
      'odds_status','CONFIRMED',
      'odds_source',v_quote.provider,
      'odds_bookmaker',v_quote.bookmaker,
      'odds_captured_at',v_quote.captured_at,
      'odds_provider_polled_at',v_quote.provider_polled_at,
      'odds_price_timestamp',v_quote.price_timestamp,
      'odds_phase','prematch',
      'odds_suspended',false,
      'odds_locked',true,
      'odds_lock_policy','FIRST_CONFIRMED_PREMATCH_SNAPSHOT',
      'odds_locked_at',now(),
      'odds_quote_id',v_quote.id::text
    );
  END IF;
  RETURN NEW;
END;
$function$;

-- Quote ingestion: the first valid price locks each matching prediction.
-- Existing fresh quotes are promoted to a lock without changing their price.
CREATE OR REPLACE FUNCTION public.apply_provider_odds_to_matching_predictions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.moneyball_provider_quote_is_fresh(
    NEW.odds,NEW.bookmaker,NEW.provider,NEW.phase,NEW.suspended,
    NEW.mapped_market,NEW.mapped_selection,NEW.captured_at,
    NEW.provider_polled_at,NEW.price_timestamp,now()
  ) THEN
    RETURN NEW;
  END IF;

  UPDATE public.predictions p
  SET data_coverage=coalesce(p.data_coverage,'{}'::jsonb)||jsonb_build_object(
    'odds_status','CONFIRMED',
    'odds_locked',true,
    'odds_lock_policy','FIRST_CONFIRMED_PREMATCH_SNAPSHOT',
    'odds_locked_at',now()
  )
  WHERE p.match_id=NEW.match_id
    AND coalesce(p.owner_id,p.user_id)=NEW.owner_id
    AND p.market=NEW.mapped_market
    AND coalesce(p.selection,p.pick)=NEW.mapped_selection
    AND p.odds>1
    AND lower(coalesce(p.data_coverage->>'odds_source',''))<>'manual'
    AND lower(coalesce(p.data_coverage->>'odds_locked','false'))<>'true'
    AND public.moneyball_prediction_has_fresh_confirmed_odds(p.odds,p.data_coverage,now());

  UPDATE public.predictions p
  SET odds=NEW.odds,
      data_source=coalesce(NEW.provider,'provider')||'/'||NEW.bookmaker,
      data_coverage=coalesce(p.data_coverage,'{}'::jsonb)||jsonb_build_object(
        'market_odds',true,
        'odds_status','CONFIRMED',
        'odds_source',NEW.provider,
        'odds_bookmaker',NEW.bookmaker,
        'odds_captured_at',NEW.captured_at,
        'odds_provider_polled_at',NEW.provider_polled_at,
        'odds_price_timestamp',NEW.price_timestamp,
        'odds_phase','prematch',
        'odds_suspended',false,
        'odds_locked',true,
        'odds_lock_policy','FIRST_CONFIRMED_PREMATCH_SNAPSHOT',
        'odds_locked_at',now(),
        'odds_quote_id',NEW.id::text
      )
  WHERE p.match_id=NEW.match_id
    AND coalesce(p.owner_id,p.user_id)=NEW.owner_id
    AND p.market=NEW.mapped_market
    AND coalesce(p.selection,p.pick)=NEW.mapped_selection
    AND lower(coalesce(p.data_coverage->>'odds_source',''))<>'manual'
    AND lower(coalesce(p.data_coverage->>'odds_locked','false'))<>'true'
    AND NOT public.moneyball_prediction_has_fresh_confirmed_odds(p.odds,p.data_coverage,now());

  RETURN NEW;
END;
$function$;

-- Legacy duplicate trigger uses the same immutable all-bookmaker policy. The
-- second trigger becomes idempotent because the first one marks odds_locked.
CREATE OR REPLACE FUNCTION public.apply_provider_odds_to_predictions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.moneyball_provider_quote_is_fresh(
    NEW.odds,NEW.bookmaker,NEW.provider,NEW.phase,NEW.suspended,
    NEW.mapped_market,NEW.mapped_selection,NEW.captured_at,
    NEW.provider_polled_at,NEW.price_timestamp,now()
  ) THEN
    RETURN NEW;
  END IF;

  UPDATE public.predictions p
  SET data_coverage=coalesce(p.data_coverage,'{}'::jsonb)||jsonb_build_object(
    'odds_status','CONFIRMED',
    'odds_locked',true,
    'odds_lock_policy','FIRST_CONFIRMED_PREMATCH_SNAPSHOT',
    'odds_locked_at',now()
  )
  WHERE p.match_id=NEW.match_id
    AND coalesce(p.owner_id,p.user_id)=NEW.owner_id
    AND p.market=NEW.mapped_market
    AND coalesce(p.selection,p.pick)=NEW.mapped_selection
    AND p.odds>1
    AND lower(coalesce(p.data_coverage->>'odds_source',''))<>'manual'
    AND lower(coalesce(p.data_coverage->>'odds_locked','false'))<>'true'
    AND public.moneyball_prediction_has_fresh_confirmed_odds(p.odds,p.data_coverage,now());

  UPDATE public.predictions p
  SET odds=NEW.odds,
      data_source=coalesce(NEW.provider,'provider')||'/'||NEW.bookmaker,
      data_coverage=coalesce(p.data_coverage,'{}'::jsonb)||jsonb_build_object(
        'market_odds',true,
        'odds_status','CONFIRMED',
        'odds_source',NEW.provider,
        'odds_bookmaker',NEW.bookmaker,
        'odds_captured_at',NEW.captured_at,
        'odds_provider_polled_at',NEW.provider_polled_at,
        'odds_price_timestamp',NEW.price_timestamp,
        'odds_phase','prematch',
        'odds_suspended',false,
        'odds_locked',true,
        'odds_lock_policy','FIRST_CONFIRMED_PREMATCH_SNAPSHOT',
        'odds_locked_at',now(),
        'odds_quote_id',NEW.id::text
      )
  WHERE p.match_id=NEW.match_id
    AND coalesce(p.owner_id,p.user_id)=NEW.owner_id
    AND p.market=NEW.mapped_market
    AND coalesce(p.selection,p.pick)=NEW.mapped_selection
    AND lower(coalesce(p.data_coverage->>'odds_source',''))<>'manual'
    AND lower(coalesce(p.data_coverage->>'odds_locked','false'))<>'true'
    AND NOT public.moneyball_prediction_has_fresh_confirmed_odds(p.odds,p.data_coverage,now());

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.moneyball_provider_quote_is_fresh(
  numeric,text,text,text,boolean,text,text,timestamptz,timestamptz,timestamptz,timestamptz
) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.moneyball_provider_quote_is_fresh(
  numeric,text,text,text,boolean,text,text,timestamptz,timestamptz,timestamptz,timestamptz
) TO service_role;

REVOKE ALL ON FUNCTION public.apply_latest_provider_odds_to_prediction() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.apply_provider_odds_to_matching_predictions() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.apply_provider_odds_to_predictions() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_latest_provider_odds_to_prediction() TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_provider_odds_to_matching_predictions() TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_provider_odds_to_predictions() TO service_role;

DO $all_bookmaker_trigger_assertions$
DECLARE
  v_now timestamptz:=now();
BEGIN
  IF NOT public.moneyball_provider_quote_is_fresh(
    2.10,'Pinnacle','API-Football','prematch',false,'1X2','1',
    v_now,v_now,v_now,v_now
  ) THEN RAISE EXCEPTION 'Fresh Pinnacle quote must pass provider validation.'; END IF;
  IF NOT public.moneyball_provider_quote_is_fresh(
    1.95,'Bet365','API-Football','prematch',false,'1X2','1',
    v_now,v_now,v_now,v_now
  ) THEN RAISE EXCEPTION 'Fresh Bet365 quote must pass provider validation.'; END IF;
  IF public.moneyball_provider_quote_is_fresh(
    2.10,'unknown','API-Football','prematch',false,'1X2','1',
    v_now,v_now,v_now,v_now
  ) THEN RAISE EXCEPTION 'Unknown bookmaker must be rejected.'; END IF;
  IF public.moneyball_provider_quote_is_fresh(
    2.10,'Pinnacle','API-Football','inplay',false,'1X2','1',
    v_now,v_now,v_now,v_now
  ) THEN RAISE EXCEPTION 'In-play price must be rejected.'; END IF;
  IF public.moneyball_provider_quote_is_fresh(
    2.10,'Pinnacle','API-Football','prematch',true,'1X2','1',
    v_now,v_now,v_now,v_now
  ) THEN RAISE EXCEPTION 'Suspended price must be rejected.'; END IF;
  IF public.moneyball_prediction_has_fresh_confirmed_odds(
    2.10,
    jsonb_build_object(
      'odds_source','API-Football','odds_bookmaker','Pinnacle',
      'odds_status','CONFIRMED','odds_phase','prematch','odds_suspended',false,
      'odds_captured_at',(v_now-interval '7 hours')::text,
      'odds_provider_polled_at',(v_now-interval '7 hours')::text,
      'odds_price_timestamp',(v_now-interval '7 hours')::text,
      'odds_locked',true,'odds_lock_policy','FIRST_CONFIRMED_PREMATCH_SNAPSHOT',
      'odds_locked_at',(v_now-interval '6 hours')::text
    ),
    v_now
  ) THEN RAISE EXCEPTION 'A locked first quote must remain usable as an immutable snapshot.'; END IF;
END;
$all_bookmaker_trigger_assertions$;

-- Preserve one quote row per bookmaker as well as fixture/market/selection.

-- The old unique key omitted bookmaker, so two operators quoting the same
-- fixture/market/selection overwrote one another during PostgREST upsert.
-- The old constraint guarantees there are no duplicates under the wider key.
ALTER TABLE public.provider_odds
  DROP CONSTRAINT IF EXISTS provider_odds_provider_provider_fixture_id_market_group_id__key,
  DROP CONSTRAINT IF EXISTS provider_odds_provider_provider_fixture_id_market_group_id_market_id_selection_id_key;

ALTER TABLE public.provider_odds
  ADD CONSTRAINT provider_odds_bookmaker_quote_unique
  UNIQUE (provider,provider_fixture_id,bookmaker,market_group_id,market_id,selection_id);

-- Do not add a larger covering index while the Free-plan database is
-- already over its storage allowance. The existing match_market index can
-- still narrow the trigger lookup by match_id; revisit after quota recovery.

-- Recreate the quote sync triggers so updates to bookmaker/provider and each
-- timestamp also invoke the same all-bookmaker freshness and lock policy.
DROP TRIGGER IF EXISTS trg_apply_provider_odds_to_matching_predictions ON public.provider_odds;
CREATE TRIGGER trg_apply_provider_odds_to_matching_predictions
AFTER INSERT OR UPDATE OF odds,bookmaker,provider,provider_fixture_id,provider_polled_at,
  price_timestamp,captured_at,suspended,phase,mapped_market,mapped_selection
ON public.provider_odds
FOR EACH ROW EXECUTE FUNCTION public.apply_provider_odds_to_matching_predictions();

DROP TRIGGER IF EXISTS trg_apply_provider_odds_to_predictions ON public.provider_odds;
CREATE TRIGGER trg_apply_provider_odds_to_predictions
AFTER INSERT OR UPDATE OF odds,bookmaker,provider,provider_fixture_id,provider_polled_at,
  price_timestamp,captured_at,suspended,phase,mapped_market,mapped_selection
ON public.provider_odds
FOR EACH ROW EXECUTE FUNCTION public.apply_provider_odds_to_predictions();

DO $verify_bookmaker_unique_key_and_triggers$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.provider_odds'::regclass
      AND conname='provider_odds_bookmaker_quote_unique'
      AND pg_get_constraintdef(oid) LIKE '%provider, provider_fixture_id, bookmaker,%'
  ) THEN
    RAISE EXCEPTION 'Bookmaker-specific provider_odds unique constraint was not installed.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.provider_odds'::regclass
      AND contype='u'
      AND pg_get_constraintdef(oid) LIKE '%provider, provider_fixture_id, market_group_id%'
      AND pg_get_constraintdef(oid) NOT LIKE '%bookmaker%'
  ) THEN
    RAISE EXCEPTION 'Legacy unique constraint still blocks separate bookmakers.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    WHERE t.tgrelid='public.provider_odds'::regclass
      AND t.tgname='trg_apply_provider_odds_to_matching_predictions'
      AND pg_get_triggerdef(t.oid) ILIKE '%bookmaker%'
  ) THEN
    RAISE EXCEPTION 'Provider-odds trigger does not watch bookmaker updates.';
  END IF;
END;
$verify_bookmaker_unique_key_and_triggers$;
