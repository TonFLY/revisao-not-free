-- Commercial identity layer. Run as migrator in an independent database.
-- Google claims may enter only through the trusted server OAuth exchange.
CREATE TABLE public.user_identities (
 provider text NOT NULL CHECK (provider = 'google'),
 subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
 user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (provider,subject),
 UNIQUE (provider,user_id)
);
CREATE TABLE public.auth_oauth_states (
 state_hash text PRIMARY KEY CHECK (state_hash ~ '^[0-9a-f]{64}$'),
 browser_hash text NOT NULL CHECK (browser_hash ~ '^[0-9a-f]{64}$'),
 nonce text NOT NULL CHECK (length(nonce)=43),
 verifier text NOT NULL CHECK (length(verifier)=43),
 expires_at timestamptz NOT NULL
);
CREATE INDEX auth_oauth_states_exp_ix ON public.auth_oauth_states(expires_at);
ALTER TABLE public.user_sessions ADD COLUMN auth_provider text NOT NULL DEFAULT 'legacy'
 CHECK (auth_provider IN ('legacy','google'));
ALTER TABLE public.user_sessions ADD COLUMN last_seen_at timestamptz NOT NULL DEFAULT now();
-- Legacy password sessions cannot enter the commercial edition after cutover.
UPDATE public.user_sessions SET revoked_at=now() WHERE revoked_at IS NULL;

CREATE FUNCTION public.auth_begin_google(p_state text,p_browser text,p_nonce text,p_verifier text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 -- Serialize bounded cleanup. Only the dedicated auth role can invoke this.
 PERFORM pg_advisory_xact_lock(90314029);
 DELETE FROM public.auth_oauth_states WHERE expires_at <= now() OR browser_hash=p_browser;
 IF (SELECT count(*) FROM public.auth_oauth_states)>=10000 THEN
   RAISE EXCEPTION 'oauth capacity exceeded' USING ERRCODE='54000';
 END IF;
 INSERT INTO public.auth_oauth_states VALUES(p_state,p_browser,p_nonce,p_verifier,now()+interval '10 minutes');
END $$;
CREATE FUNCTION public.auth_consume_google(p_state text,p_browser text)
RETURNS TABLE(nonce text,verifier text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 DELETE FROM public.auth_oauth_states s
 WHERE s.state_hash=p_state AND s.browser_hash=p_browser AND s.expires_at>now()
 RETURNING s.nonce,s.verifier
$$;

CREATE FUNCTION public.auth_login_google(p_subject text,p_email text,p_name text,p_hash text,p_ua text,p_old_hash text)
RETURNS TABLE(id bigint,public_id uuid,handle text,display_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE uid bigint; normalized_email text:=lower(btrim(p_email)); account_status text;
BEGIN
 IF p_subject IS NULL OR length(p_subject) NOT BETWEEN 1 AND 255
    OR normalized_email IS NULL OR length(normalized_email)>320 OR position('@' IN normalized_email)<2
    OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN
   RAISE EXCEPTION 'invalid identity' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('google:'||p_subject, 90314029));
 SELECT i.user_id INTO uid FROM public.user_identities i WHERE i.provider='google' AND i.subject=p_subject;
 IF uid IS NULL THEN
   -- Never link an existing account by email (including legacy admin accounts).
   INSERT INTO public.users(handle,display_name,email)
     VALUES('g_'||replace(gen_random_uuid()::text,'-',''),left(coalesce(nullif(btrim(p_name),''),'Estudante'),120),normalized_email)
     RETURNING users.id INTO uid;
   INSERT INTO public.user_identities(provider,subject,user_id) VALUES('google',p_subject,uid);
   INSERT INTO public.user_roles(user_id,role_id) SELECT uid,r.id FROM public.roles r WHERE r.code='student';
 END IF;
 SELECT u.status INTO account_status FROM public.users u WHERE u.id=uid FOR UPDATE;
 IF account_status IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'account unavailable' USING ERRCODE='28000'; END IF;
 -- Rotate the browser session on login (including account switch).
 UPDATE public.user_sessions s SET revoked_at=now() WHERE s.token_hash=p_old_hash AND s.revoked_at IS NULL;
 INSERT INTO public.user_sessions(user_id,token_hash,user_agent,expires_at,auth_provider,last_seen_at)
 VALUES(uid,p_hash,left(p_ua,500),now()+interval '7 days','google',now());
 RETURN QUERY SELECT u.id,u.public_id,u.handle,u.display_name FROM public.users u WHERE u.id=uid;
END $$;

CREATE FUNCTION public.auth_session_user(p_hash text)
RETURNS TABLE(id bigint,public_id uuid,handle text,display_name text,status text,roles text[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 -- One-hour idle expiry, fixed seven-day absolute expiry. Throttle writes to 5 minutes.
 UPDATE public.user_sessions s SET last_seen_at=now()
 WHERE s.token_hash=p_hash AND s.auth_provider='google' AND s.revoked_at IS NULL
   AND s.expires_at>now() AND s.last_seen_at>now()-interval '1 hour'
   AND s.last_seen_at<=now()-interval '5 minutes'
   AND EXISTS(SELECT 1 FROM public.users u WHERE u.id=s.user_id AND u.status='active');
 RETURN QUERY SELECT u.id,u.public_id,u.handle,u.display_name,u.status,
  coalesce(array_agg(r.code) FILTER(WHERE r.code IS NOT NULL),'{}'::text[])
 FROM public.user_sessions s JOIN public.users u ON u.id=s.user_id
 LEFT JOIN public.user_roles ur ON ur.user_id=u.id LEFT JOIN public.roles r ON r.id=ur.role_id
 WHERE s.token_hash=p_hash AND s.auth_provider='google' AND s.revoked_at IS NULL
   AND s.expires_at>now() AND s.last_seen_at>now()-interval '1 hour' AND u.status='active'
 GROUP BY u.id;
END $$;

CREATE FUNCTION public.auth_revoke_session(p_hash text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 UPDATE public.user_sessions SET revoked_at=now() WHERE token_hash=p_hash AND revoked_at IS NULL
$$;

REVOKE ALL ON FUNCTION public.auth_begin_google(text,text,text,text),public.auth_consume_google(text,text),
 public.auth_login_google(text,text,text,text,text,text),public.auth_session_user(text),public.auth_revoke_session(text) FROM PUBLIC;
REVOKE ALL ON public.user_identities,public.auth_oauth_states FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='revisao_app') THEN
   REVOKE ALL ON public.user_sessions,public.user_identities,public.auth_oauth_states FROM revisao_app;
   REVOKE EXECUTE ON FUNCTION public.app_register_student(text,text,text,text) FROM revisao_app;
   REVOKE SELECT ON public.users FROM revisao_app;
   GRANT SELECT(id,public_id,handle,display_name,status,created_at,updated_at) ON public.users TO revisao_app;
 END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='revisao_auth') THEN
   GRANT USAGE ON SCHEMA public TO revisao_auth;
   GRANT EXECUTE ON FUNCTION public.auth_begin_google(text,text,text,text),public.auth_consume_google(text,text),
    public.auth_login_google(text,text,text,text,text,text),public.auth_session_user(text),public.auth_revoke_session(text)
    TO revisao_auth;
 END IF;
END $$;
