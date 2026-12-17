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
        AND lower(regexp_replace(btrim(coalesce(p_data_coverage->>'odds_bookmaker','')),'[^a-z0-9]+','','g'))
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
