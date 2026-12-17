-- New Moneyball picks/coupons use a fixed EUR 5 stake.
-- Historical prediction, coupon and bankroll rows are intentionally not updated.

ALTER TABLE public.predictions
  ALTER COLUMN stake SET DEFAULT 5.00;

COMMENT ON COLUMN public.predictions.stake IS
  'Fixed analytical stake for newly selected picks; new picks default to EUR 5. Historical values remain unchanged.';

COMMENT ON COLUMN public.coupons.stake IS
  'Fixed virtual stake for newly created MAIN/MEGA/EXTRA coupons; new coupons use EUR 5. Historical values remain unchanged.';

CREATE OR REPLACE FUNCTION public.moneyball_coupon_default_stake()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP='INSERT' THEN
    NEW.stake:=COALESCE(NEW.stake,5.00);
  ELSE
    -- A stake is immutable after creation. This preserves historical EUR 4,
    -- EUR 5, paper/zero-stake and any other legacy records exactly as stored.
    NEW.stake:=OLD.stake;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_moneyball_coupon_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_target integer:=COALESCE(NEW.target_legs,3);
  v_type text:=COALESCE(NEW.coupon_type,'TEST');
BEGIN
  IF v_target NOT IN (1,3) THEN
    RAISE EXCEPTION 'MONEYBALL accepts only single-pick or 3-leg coupons (received target_legs=%)',NEW.target_legs
      USING errcode='check_violation';
  END IF;
  IF v_target=1 AND v_type<>'MAIN' THEN
    RAISE EXCEPTION 'A single-pick coupon must use coupon_type MAIN (received coupon_type=%)',v_type
      USING errcode='check_violation';
  END IF;
  -- New coupon INSERTs are always EUR 5, regardless of stale client payload.
  NEW.stake:=5.00;
  NEW.target_legs:=v_target;
  RETURN NEW;
END;
$function$;

-- Keep the existing guard intact. It permits already-saved EUR 4 coupons to
-- finish an incomplete legacy leg set, while all newly inserted coupons are
-- forced to EUR 5 by enforce_moneyball_coupon_rules().
DO $five_euro_coupon_leg_guard$
DECLARE
  v_definition text;
  v_old_predicate text:='v_coupon.stake IS DISTINCT FROM 4.00';
  v_new_predicate text:='v_coupon.stake IS DISTINCT FROM 4.00 AND v_coupon.stake IS DISTINCT FROM 5.00';
BEGIN
  SELECT pg_get_functiondef('public.moneyball_guard_coupon_leg_scope()'::regprocedure)
    INTO v_definition;

  IF position(v_old_predicate IN v_definition)>0 THEN
    v_definition:=replace(v_definition,v_old_predicate,v_new_predicate);
  ELSIF position(v_new_predicate IN v_definition)=0 THEN
    RAISE EXCEPTION 'Cannot safely recognize the current coupon-leg stake guard.';
  END IF;

  v_definition:=replace(
    v_definition,
    'Only official EUR 4 MAIN/AKO coupons can receive new legs.',
    'Only official EUR 4 legacy or EUR 5 MAIN/AKO coupons can receive new legs.'
  );
  EXECUTE v_definition;
END;
$five_euro_coupon_leg_guard$;

DO $verify_five_euro_new_stake_policy$
DECLARE
  v_prediction_default text;
  v_coupon_default text;
  v_coupon_insert text;
  v_leg_guard text;
BEGIN
  SELECT column_default INTO v_prediction_default
  FROM information_schema.columns
  WHERE table_schema='public' AND table_name='predictions' AND column_name='stake';

  SELECT pg_get_functiondef('public.moneyball_coupon_default_stake()'::regprocedure)
    INTO v_coupon_default;
  SELECT pg_get_functiondef('public.enforce_moneyball_coupon_rules()'::regprocedure)
    INTO v_coupon_insert;
  SELECT pg_get_functiondef('public.moneyball_guard_coupon_leg_scope()'::regprocedure)
    INTO v_leg_guard;

  IF COALESCE(v_prediction_default,'') NOT LIKE '%5.00%' THEN
    RAISE EXCEPTION 'New prediction stake default is not EUR 5.';
  END IF;
  IF position('new.stake:=coalesce(new.stake,5.00)' IN lower(replace(v_coupon_default,' ','')))=0
     OR position('old.stake' IN lower(v_coupon_default))=0 THEN
    RAISE EXCEPTION 'Coupon stake default/immutability function is not configured for new EUR 5 coupons.';
  END IF;
  IF position('new.stake:=5.00' IN lower(replace(v_coupon_insert,' ','')))=0 THEN
    RAISE EXCEPTION 'New coupon INSERT is not forced to EUR 5.';
  END IF;
  IF position('v_coupon.stake is distinct from 4.00 and v_coupon.stake is distinct from 5.00' IN lower(v_leg_guard))=0 THEN
    RAISE EXCEPTION 'Coupon-leg guard does not preserve EUR 4 legacy and EUR 5 current coupons.';
  END IF;
END;
$verify_five_euro_new_stake_policy$;
