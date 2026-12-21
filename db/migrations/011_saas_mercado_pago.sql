-- Commercial database only. Existing billing plans/orders remain intact; opt in explicitly.
ALTER TABLE public.billing_plans ADD COLUMN recurring_monthly boolean NOT NULL DEFAULT false;
ALTER TABLE public.billing_plans ADD CONSTRAINT billing_monthly_no_fixed_days
 CHECK (NOT recurring_monthly OR duration_days IS NULL);

CREATE TABLE public.billing_subscriptions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id bigint NOT NULL REFERENCES public.users(id),
 plan_id smallint NOT NULL REFERENCES public.billing_plans(id),
 plan_name text NOT NULL,
 certification_id smallint REFERENCES public.certifications(id),
 amount_cents integer NOT NULL CHECK(amount_cents>0),
 currency char(3) NOT NULL CHECK(currency='BRL'),
 mode text NOT NULL CHECK(mode IN ('test','live')),
 status text NOT NULL DEFAULT 'creating'
  CHECK(status IN ('creating','unknown','pending','authorized','paused','cancelled')),
 provider_id text UNIQUE,
 provider_updated_at timestamptz,
 checkout_url text,
 created_at timestamptz NOT NULL DEFAULT now(),
 last_checked_at timestamptz,
 last_user_sync_at timestamptz
);
CREATE INDEX billing_sub_user_ix ON public.billing_subscriptions(user_id,created_at DESC);
CREATE UNIQUE INDEX billing_sub_active_scope_uq ON public.billing_subscriptions(user_id,coalesce(certification_id,0))
 WHERE status<>'cancelled';
CREATE INDEX billing_sub_reconcile_ix ON public.billing_subscriptions(last_checked_at NULLS FIRST);
CREATE TABLE public.billing_subscription_charges (
 invoice_id text PRIMARY KEY,
 subscription_id uuid NOT NULL REFERENCES public.billing_subscriptions(id),
 payment_id text UNIQUE,
 debit_at timestamptz NOT NULL,
 approved_at timestamptz,
 amount_cents integer NOT NULL CHECK(amount_cents>0),
 currency char(3) NOT NULL CHECK(currency='BRL'),
 status text NOT NULL CHECK(status IN ('unpaid','paid','refunded','chargeback')),
 provider_updated_at timestamptz NOT NULL,
 CHECK(status<>'paid' OR (payment_id IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE INDEX billing_charge_sub_ix ON public.billing_subscription_charges(subscription_id,debit_at DESC);
-- Receipts contain no payer data/body or secret. Entitlement idempotency is independently enforced.
CREATE TABLE public.billing_webhook_receipts (
 signature_hash char(64) PRIMARY KEY,
 topic text NOT NULL,
 resource_id text NOT NULL,
 processed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.billing_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_subscription_charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_webhook_receipts ENABLE ROW LEVEL SECURITY;


-- Reserve exactly once before any external request. Serialize overlapping global/single subscriptions.
-- Payer email is returned only to the private billing role for the newly reserved subscription.
CREATE FUNCTION public.billing_reserve(p_user bigint,p_code text,p_amount integer,p_mode text)
RETURNS TABLE(subscription_id uuid,created boolean,payer_email text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE u public.users%ROWTYPE; p public.billing_plans%ROWTYPE; existing public.billing_subscriptions%ROWTYPE; new_id uuid;
BEGIN
 SELECT * INTO u FROM public.users WHERE id=p_user AND status='active' FOR UPDATE;
 IF NOT FOUND OR u.email IS NULL THEN RAISE EXCEPTION 'billing account unavailable' USING ERRCODE='28000'; END IF;
 SELECT * INTO p FROM public.billing_plans WHERE code=p_code AND is_active AND recurring_monthly
  AND currency='BRL' AND duration_days IS NULL
  AND (certification_id IS NULL OR EXISTS(SELECT 1 FROM public.certifications c WHERE c.id=billing_plans.certification_id AND c.status='active'));
 IF NOT FOUND OR p.price_cents<>p_amount THEN RAISE EXCEPTION 'plan unavailable or price changed' USING ERRCODE='22023'; END IF;
 SELECT * INTO existing FROM public.billing_subscriptions s WHERE s.user_id=p_user AND s.status<>'cancelled'
  AND (s.certification_id IS NULL OR p.certification_id IS NULL OR s.certification_id=p.certification_id)
  ORDER BY s.created_at DESC LIMIT 1;
 IF FOUND THEN
  IF existing.plan_id<>p.id OR existing.mode<>p_mode OR existing.amount_cents<>p_amount THEN
   RAISE EXCEPTION 'overlapping subscription' USING ERRCODE='23505';
  END IF;
  RETURN QUERY SELECT existing.id,false,NULL::text; RETURN;
 END IF;
 -- Do not charge again during a previously cancelled but still-paid overlapping period.
 IF EXISTS(SELECT 1 FROM public.user_certifications g
  WHERE g.user_id=p_user AND g.source='subscription' AND g.payment_ref LIKE 'mp-sub:%'
    AND g.revoked_at IS NULL AND g.ends_at>now()
    AND (g.certification_id IS NULL OR p.certification_id IS NULL OR g.certification_id=p.certification_id)) THEN
  RAISE EXCEPTION 'overlapping paid period' USING ERRCODE='23505';
 END IF;
 INSERT INTO public.billing_subscriptions(user_id,plan_id,plan_name,certification_id,amount_cents,currency,mode)
 VALUES(p_user,p.id,p.name,p.certification_id,p.price_cents,p.currency,p_mode) RETURNING id INTO new_id;
 RETURN QUERY SELECT new_id,true,u.email;
END $$;

-- Only the billing service can call this function. Scope and period derive from the immutable reservation
-- and its verified invoice, never from parameters supplied by a browser. No privilege on unrelated grants.
CREATE FUNCTION public.billing_sync_grant(p_invoice text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.billing_subscription_charges%ROWTYPE; s public.billing_subscriptions%ROWTYPE;
 ref text; start_at timestamptz; end_at timestamptz;
BEGIN
 SELECT * INTO c FROM public.billing_subscription_charges WHERE invoice_id=p_invoice;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO s FROM public.billing_subscriptions WHERE id=c.subscription_id;
 IF NOT FOUND OR c.amount_cents<>s.amount_cents OR c.currency<>s.currency THEN RAISE EXCEPTION 'invalid charge'; END IF;
 ref:='mp-sub:'||c.invoice_id;
 IF c.status='paid' THEN
  start_at:=greatest(c.debit_at,c.approved_at);
  end_at:=((c.debit_at AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC';
  IF start_at>=end_at THEN RETURN; END IF;
  INSERT INTO public.user_certifications(user_id,certification_id,source,starts_at,ends_at,payment_ref)
   VALUES(s.user_id,s.certification_id,'subscription',start_at,end_at,ref)
   ON CONFLICT(payment_ref) WHERE payment_ref IS NOT NULL DO UPDATE
    SET revoked_at=NULL,revoked_reason=NULL
    WHERE user_certifications.user_id=s.user_id
      AND user_certifications.certification_id IS NOT DISTINCT FROM s.certification_id
      AND user_certifications.source='subscription'
      AND user_certifications.revoked_reason='mp_payment_not_approved';
 ELSE
  UPDATE public.user_certifications SET revoked_at=now(),revoked_reason='mp_payment_not_approved'
   WHERE payment_ref=ref AND user_id=s.user_id AND source='subscription' AND revoked_at IS NULL;
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.billing_reserve(bigint,text,integer,text),public.billing_sync_grant(text) FROM PUBLIC;
REVOKE ALL ON public.billing_subscriptions,public.billing_subscription_charges,public.billing_webhook_receipts FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='revisao_app') THEN
  CREATE POLICY billing_sub_own ON public.billing_subscriptions FOR SELECT TO revisao_app
   USING(user_id=public.app_user_id() AND public.app_subject_active());
  CREATE POLICY billing_charge_own ON public.billing_subscription_charges FOR SELECT TO revisao_app
   USING(EXISTS(SELECT 1 FROM public.billing_subscriptions s WHERE s.id=subscription_id));
  GRANT SELECT(id,user_id,plan_id,plan_name,certification_id,amount_cents,currency,mode,status,created_at,last_checked_at) ON public.billing_subscriptions TO revisao_app;
  GRANT SELECT(invoice_id,subscription_id,debit_at,approved_at,amount_cents,currency,status) ON public.billing_subscription_charges TO revisao_app;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='revisao_billing') THEN
  GRANT USAGE ON SCHEMA public TO revisao_billing;
  CREATE POLICY billing_sub_service ON public.billing_subscriptions TO revisao_billing USING(true) WITH CHECK(true);
  CREATE POLICY billing_charge_service ON public.billing_subscription_charges TO revisao_billing USING(true) WITH CHECK(true);
  CREATE POLICY billing_receipt_service ON public.billing_webhook_receipts TO revisao_billing USING(true) WITH CHECK(true);
  GRANT SELECT ON public.billing_subscriptions TO revisao_billing;
  GRANT UPDATE(status,provider_id,provider_updated_at,checkout_url,last_checked_at,last_user_sync_at) ON public.billing_subscriptions TO revisao_billing;
  GRANT SELECT,INSERT ON public.billing_subscription_charges TO revisao_billing;
  GRANT UPDATE(payment_id,debit_at,approved_at,status,provider_updated_at) ON public.billing_subscription_charges TO revisao_billing;
  GRANT SELECT,INSERT ON public.billing_webhook_receipts TO revisao_billing;
  GRANT EXECUTE ON FUNCTION public.billing_reserve(bigint,text,integer,text),public.billing_sync_grant(text) TO revisao_billing;
 END IF;
END $$;
