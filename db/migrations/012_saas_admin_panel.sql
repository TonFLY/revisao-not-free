-- Commercial admin role. Only the owner/migrator may provision admin membership.
ALTER TABLE public.study_materials ADD COLUMN admin_revision bigint NOT NULL DEFAULT 1;
CREATE TABLE public.admin_action_log (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor_user_id bigint NOT NULL REFERENCES public.users(id),
 action text NOT NULL,
 target_type text NOT NULL,
 target_id text NOT NULL,
 reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 500),
 detail jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(detail)='object'),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_action_log_time_ix ON public.admin_action_log(id DESC);
CREATE TRIGGER admin_action_log_immutable BEFORE UPDATE OR DELETE ON public.admin_action_log
 FOR EACH ROW EXECUTE FUNCTION public.forbid_change();
ALTER TABLE public.admin_action_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_action_log FROM PUBLIC;

-- Authorization independently checked inside the DB for every operation, not a client-supplied user ID/GUC.
CREATE FUNCTION public.admin_actor(p_hash text) RETURNS bigint
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE uid bigint;
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'admin forbidden' USING ERRCODE='42501'; END IF;
 SELECT u.id INTO uid FROM public.user_sessions s JOIN public.users u ON u.id=s.user_id
 WHERE s.token_hash=p_hash AND s.auth_provider='google' AND s.revoked_at IS NULL
   AND s.expires_at>now() AND s.last_seen_at>now()-interval '1 hour' AND u.status='active'
   AND EXISTS(SELECT 1 FROM public.user_identities i WHERE i.user_id=u.id AND i.provider='google')
   AND EXISTS(SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id=ur.role_id WHERE ur.user_id=u.id AND r.code='admin')
 FOR SHARE OF s,u;
 IF uid IS NULL THEN RAISE EXCEPTION 'admin forbidden' USING ERRCODE='42501'; END IF;
 RETURN uid;
END $$;

CREATE FUNCTION public.admin_record(p_actor bigint,p_action text,p_type text,p_id text,p_reason text,p_detail jsonb) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 INSERT INTO public.admin_action_log(actor_user_id,action,target_type,target_id,reason,detail)
 VALUES(p_actor,p_action,p_type,p_id,p_reason,p_detail)
$$;

-- Ordinary editorial imports/edits may stage content but cannot publish or attach existing approved questions
-- to a new certification without review. The owner can still run controlled migrations/maintenance.
CREATE FUNCTION public.admin_publication_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF current_user='revisao_app' THEN
  IF TG_TABLE_NAME='questions' THEN
   IF NEW.status='published' OR NEW.license_status='authorized' THEN
    IF TG_OP='INSERT' THEN RAISE EXCEPTION 'publication requires admin review' USING ERRCODE='42501'; END IF;
    IF OLD.status IS DISTINCT FROM NEW.status OR OLD.license_status IS DISTINCT FROM NEW.license_status OR OLD.current_version_id IS DISTINCT FROM NEW.current_version_id
    THEN RAISE EXCEPTION 'publication requires admin review' USING ERRCODE='42501'; END IF;
   END IF;
  ELSIF TG_TABLE_NAME='case_studies' THEN
   IF NEW.status='published' OR NEW.license_status='authorized' THEN
    IF TG_OP='INSERT' THEN RAISE EXCEPTION 'publication requires admin review' USING ERRCODE='42501'; END IF;
    IF OLD.status IS DISTINCT FROM NEW.status OR OLD.license_status IS DISTINCT FROM NEW.license_status OR OLD.document IS DISTINCT FROM NEW.document OR OLD.title IS DISTINCT FROM NEW.title
    THEN RAISE EXCEPTION 'publication requires admin review' USING ERRCODE='42501'; END IF;
   END IF;
  ELSIF TG_TABLE_NAME='question_certifications' THEN
   IF EXISTS(SELECT 1 FROM public.questions q WHERE q.id=NEW.question_id AND q.status='published' AND q.license_status='authorized')
    AND NOT EXISTS(SELECT 1 FROM public.question_certifications qc WHERE qc.question_id=NEW.question_id AND qc.certification_id=NEW.certification_id)
   THEN RAISE EXCEPTION 'new commercial scope requires admin review' USING ERRCODE='42501'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER admin_guard_question BEFORE INSERT OR UPDATE ON public.questions FOR EACH ROW EXECUTE FUNCTION public.admin_publication_guard();
CREATE TRIGGER admin_guard_case BEFORE INSERT OR UPDATE ON public.case_studies FOR EACH ROW EXECUTE FUNCTION public.admin_publication_guard();
CREATE TRIGGER admin_guard_question_cert BEFORE INSERT OR UPDATE ON public.question_certifications FOR EACH ROW EXECUTE FUNCTION public.admin_publication_guard();

-- Prevent changes to options/assets of a commercially published current version.
-- Lock the parent question to serialize changes with the administrative review.
CREATE FUNCTION public.admin_version_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE vid bigint; parent_id bigint; protected boolean;
BEGIN
 IF current_user='revisao_app' THEN
  IF TG_OP='DELETE' THEN vid:=OLD.version_id; ELSE vid:=NEW.version_id; END IF;
  SELECT q.id,(q.status='published' AND q.license_status='authorized' AND q.current_version_id=vid)
   INTO parent_id,protected FROM public.questions q JOIN public.question_versions v ON v.question_id=q.id
   WHERE v.id=vid FOR UPDATE OF q;
  IF protected THEN RAISE EXCEPTION 'published version requires new review' USING ERRCODE='42501'; END IF;
  IF TG_OP='UPDATE' AND OLD.version_id IS DISTINCT FROM NEW.version_id THEN
   SELECT (q.status='published' AND q.license_status='authorized' AND q.current_version_id=OLD.version_id)
    INTO protected FROM public.questions q JOIN public.question_versions v ON v.question_id=q.id
    WHERE v.id=OLD.version_id FOR UPDATE OF q;
   IF protected THEN RAISE EXCEPTION 'published version requires new review' USING ERRCODE='42501'; END IF;
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER admin_guard_option BEFORE INSERT OR UPDATE OR DELETE ON public.question_options FOR EACH ROW EXECUTE FUNCTION public.admin_version_guard();
CREATE TRIGGER admin_guard_asset BEFORE INSERT OR UPDATE OR DELETE ON public.question_assets FOR EACH ROW EXECUTE FUNCTION public.admin_version_guard();
REVOKE ALL ON FUNCTION public.admin_version_guard() FROM PUBLIC;

-- The administrative connection has execute on one allowlisted RPC, not raw table rights.
-- All SQL is static, parameterized and qualified. Only selected fields leave the function.
CREATE FUNCTION public.admin_rpc(p_hash text,p_action text,p_data jsonb DEFAULT '{}') RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actor bigint; reason text; search text; off integer; result jsonb;
 target public.users%ROWTYPE; cert public.certifications%ROWTYPE; m public.study_materials%ROWTYPE;
 plan public.billing_plans%ROWTYPE; q public.questions%ROWTYPE; v public.question_versions%ROWTYPE;
 grant_row public.user_certifications%ROWTYPE;
 target_uid bigint; certid smallint; newid uuid; newnum bigint; days integer; desired text;
 title_text text; material_body text; file_bytes bytea; proof text; price integer; active boolean;
BEGIN
 actor:=public.admin_actor(p_hash);
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>4400000 THEN
  RAISE EXCEPTION 'invalid payload' USING ERRCODE='22023'; END IF;
 search:=left(lower(coalesce(p_data->>'search','')),120);
 off:=coalesce((p_data->>'offset')::integer,0);
 IF off<0 OR off>100000 THEN RAISE EXCEPTION 'invalid offset' USING ERRCODE='22023'; END IF;

 CASE p_action
 WHEN 'overview' THEN
  RETURN jsonb_build_object(
    'students',(SELECT count(*) FROM public.users u WHERE EXISTS(SELECT 1 FROM public.user_identities i WHERE i.user_id=u.id AND i.provider='google') AND NOT EXISTS(SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id=ur.role_id WHERE ur.user_id=u.id AND r.code IN ('admin','editor')) AND u.status<>'deleted'),
    'active_students',(SELECT count(*) FROM public.users u WHERE u.status='active' AND EXISTS(SELECT 1 FROM public.user_identities i WHERE i.user_id=u.id AND i.provider='google') AND NOT EXISTS(SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id=ur.role_id WHERE ur.user_id=u.id AND r.code IN ('admin','editor'))),
    'active_certifications',(SELECT count(*) FROM public.certifications WHERE status='active'),
    'published_materials',(SELECT count(*) FROM public.study_materials WHERE status='published' AND license_status='authorized'),
    'questions_pending',(SELECT count(*) FROM public.questions WHERE status IN ('draft','review') OR (status='published' AND license_status<>'authorized')),
    'cases_pending',(SELECT count(*) FROM public.case_studies WHERE status IN ('draft','review') OR (status='published' AND license_status<>'authorized')),
    'subscriptions_authorized',(SELECT count(*) FROM public.billing_subscriptions WHERE status='authorized'),
    'subscriptions_pending',(SELECT count(*) FROM public.billing_subscriptions WHERE status IN ('creating','unknown','pending')),
    'paid_30d_live_cents',(SELECT coalesce(sum(ch.amount_cents),0) FROM public.billing_subscription_charges ch JOIN public.billing_subscriptions s ON s.id=ch.subscription_id WHERE s.mode='live' AND ch.status='paid' AND ch.approved_at>=now()-interval '30 days'),
    'paid_30d_test_cents',(SELECT coalesce(sum(ch.amount_cents),0) FROM public.billing_subscription_charges ch JOIN public.billing_subscriptions s ON s.id=ch.subscription_id WHERE s.mode='test' AND ch.status='paid' AND ch.approved_at>=now()-interval '30 days'));
 WHEN 'users' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO result FROM (
    SELECT u.public_id,u.display_name,u.email,u.status,u.created_at,
      EXISTS(SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id=ur.role_id WHERE ur.user_id=u.id AND r.code IN ('admin','editor')) AS privileged
    FROM public.users u WHERE EXISTS(SELECT 1 FROM public.user_identities i WHERE i.user_id=u.id AND i.provider='google')
      AND (search='' OR strpos(lower(u.display_name||' '||coalesce(u.email,'')||' '||u.public_id::text),search)>0)
    ORDER BY u.created_at DESC,u.id DESC LIMIT 25 OFFSET off) x;
  RETURN result;
 WHEN 'user' THEN
  SELECT * INTO target FROM public.users u WHERE u.public_id=(p_data->>'id')::uuid
   AND EXISTS(SELECT 1 FROM public.user_identities i WHERE i.user_id=u.id AND i.provider='google');
  IF NOT FOUND THEN RAISE EXCEPTION 'user not found' USING ERRCODE='P0002'; END IF;
  RETURN jsonb_build_object('public_id',target.public_id,'display_name',target.display_name,'email',target.email,'status',target.status,
    'privileged',EXISTS(SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id=ur.role_id WHERE ur.user_id=target.id AND r.code IN ('admin','editor')),
    'grants',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM
       (SELECT g.id::text AS id,c.code AS certification,g.source,g.starts_at,g.ends_at,g.revoked_at,
         (g.revoked_at IS NULL AND g.starts_at<=now() AND (g.ends_at IS NULL OR g.ends_at>now()) AND g.source<>'legacy') AS valid_period,
         (g.source='manual' AND g.payment_ref IS NULL AND g.revoked_at IS NULL) AS revocable
        FROM public.user_certifications g LEFT JOIN public.certifications c ON c.id=g.certification_id
        WHERE g.user_id=target.id ORDER BY g.created_at DESC,g.id DESC LIMIT 100) x));
 WHEN 'certifications' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO result FROM (
    SELECT c.code,c.name,c.status,
      (SELECT count(*) FROM public.question_certifications qc JOIN public.questions q1 ON q1.id=qc.question_id WHERE qc.certification_id=c.id AND q1.status='published' AND q1.license_status='authorized') AS questions,
      (SELECT count(*) FROM public.study_materials sm WHERE sm.certification_id=c.id AND sm.status='published') AS materials
    FROM public.certifications c WHERE search='' OR strpos(lower(c.code||' '||c.name),search)>0
    ORDER BY c.code LIMIT 25 OFFSET off) x; RETURN result;
 WHEN 'materials' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO result FROM (
    SELECT sm.id,c.code AS certification,sm.title,sm.summary,sm.kind,sm.status,sm.license_status,sm.admin_revision::text AS revision,
      u.public_id AS assigned_user, (sc.file_data IS NOT NULL) AS has_file,sm.created_at
    FROM public.study_materials sm JOIN public.certifications c ON c.id=sm.certification_id
      LEFT JOIN public.users u ON u.id=sm.assigned_user_id LEFT JOIN public.study_material_contents sc ON sc.material_id=sm.id
    WHERE search='' OR strpos(lower(c.code||' '||sm.title),search)>0
    ORDER BY sm.created_at DESC,sm.id LIMIT 25 OFFSET off) x; RETURN result;
 WHEN 'material','material-file' THEN
  SELECT * INTO m FROM public.study_materials WHERE id=(p_data->>'id')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION 'material not found' USING ERRCODE='P0002'; END IF;
  IF p_action='material-file' THEN
    SELECT jsonb_build_object('file_base64',encode(sc.file_data,'base64')) INTO result FROM public.study_material_contents sc WHERE sc.material_id=m.id AND sc.file_data IS NOT NULL;
    IF result IS NULL THEN RAISE EXCEPTION 'file not found' USING ERRCODE='P0002'; END IF; RETURN result;
  END IF;
  RETURN jsonb_build_object('id',m.id,'certification',(SELECT code FROM public.certifications WHERE id=m.certification_id),
   'assigned_user',(SELECT public_id FROM public.users WHERE id=m.assigned_user_id),'title',m.title,'summary',m.summary,'kind',m.kind,
   'status',m.status,'license_status',m.license_status,'license_note',m.license_note,'revision',m.admin_revision::text,
   'body_text',(SELECT sc.body_text FROM public.study_material_contents sc WHERE sc.material_id=m.id),
   'has_file',EXISTS(SELECT 1 FROM public.study_material_contents sc WHERE sc.material_id=m.id AND sc.file_data IS NOT NULL));
 WHEN 'plans' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO result FROM (
    SELECT p.code,p.name,p.kind,c.code AS certification,p.price_cents,p.currency,p.is_active,p.recurring_monthly,p.created_at,
     (SELECT count(*) FROM public.billing_subscriptions s WHERE s.plan_id=p.id AND s.status<>'cancelled') AS recurring_contracts
    FROM public.billing_plans p LEFT JOIN public.certifications c ON c.id=p.certification_id
    WHERE search='' OR strpos(lower(p.code||' '||p.name),search)>0
    ORDER BY p.created_at DESC,p.id DESC LIMIT 25 OFFSET off) x; RETURN result;
 WHEN 'subscriptions' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO result FROM (
    SELECT s.id,u.public_id AS user_id,u.display_name AS student,s.plan_name,s.amount_cents,s.mode,s.status,s.created_at,s.last_checked_at,
     c.code AS certification
    FROM public.billing_subscriptions s JOIN public.users u ON u.id=s.user_id LEFT JOIN public.certifications c ON c.id=s.certification_id
    WHERE search='' OR strpos(lower(s.plan_name||' '||s.status||' '||u.display_name||' '||s.id::text||' '||u.public_id::text),search)>0
    ORDER BY s.created_at DESC,s.id LIMIT 25 OFFSET off) x; RETURN result;
 WHEN 'subscription' THEN
  SELECT jsonb_build_object('id',s.id,'user_id',u.public_id,'student',u.display_name,'plan_name',s.plan_name,'status',s.status,'mode',s.mode,
    'amount_cents',s.amount_cents,'created_at',s.created_at,'last_checked_at',s.last_checked_at,
    'certification',c.code,'payments',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM
      (SELECT ch.amount_cents,ch.debit_at,ch.approved_at,ch.status FROM public.billing_subscription_charges ch WHERE ch.subscription_id=s.id ORDER BY ch.debit_at DESC LIMIT 24) x))
   INTO result FROM public.billing_subscriptions s JOIN public.users u ON u.id=s.user_id LEFT JOIN public.certifications c ON c.id=s.certification_id
   WHERE s.id=(p_data->>'id')::uuid;
  IF result IS NULL THEN RAISE EXCEPTION 'subscription not found' USING ERRCODE='P0002'; END IF; RETURN result;
 WHEN 'audit' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO result FROM (
   SELECT a.id::text AS id,u.public_id AS actor,a.action,a.target_type,a.target_id,a.reason,a.detail,a.created_at
   FROM public.admin_action_log a JOIN public.users u ON u.id=a.actor_user_id
   WHERE search='' OR strpos(lower(a.action||' '||a.target_type||' '||a.target_id),search)>0
   ORDER BY a.id DESC LIMIT 25 OFFSET off) x; RETURN result;
 WHEN 'questions' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO result FROM (
   SELECT q1.public_id,q1.status,q1.license_status,q1.origin,qv.id::text AS version_id,left(qv.stem,240) AS stem,qv.question_type,
    (SELECT string_agg(c.code,', ' ORDER BY c.code) FROM public.question_certifications qc JOIN public.certifications c ON c.id=qc.certification_id WHERE qc.question_id=q1.id) AS certifications
   FROM public.questions q1 JOIN public.question_versions qv ON qv.id=q1.current_version_id
   WHERE (search='' OR strpos(lower(qv.stem||' '||q1.status||' '||q1.public_id::text),search)>0
    OR EXISTS(SELECT 1 FROM public.question_certifications qc JOIN public.certifications c ON c.id=qc.certification_id WHERE qc.question_id=q1.id AND strpos(lower(c.code),search)>0))
   ORDER BY (q1.status IN ('draft','review') OR q1.license_status='unreviewed') DESC,q1.updated_at DESC,q1.id DESC LIMIT 25 OFFSET off) x; RETURN result;
 WHEN 'question' THEN
  SELECT * INTO q FROM public.questions WHERE public_id=(p_data->>'id')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION 'question not found' USING ERRCODE='P0002'; END IF;
  SELECT * INTO v FROM public.question_versions WHERE id=q.current_version_id AND question_id=q.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'version not found' USING ERRCODE='P0002'; END IF;
  RETURN jsonb_build_object('public_id',q.public_id,'status',q.status,'license_status',q.license_status,'origin',q.origin,
    'version_id',v.id::text,'stem',v.stem,'question_type',v.question_type,'answer_key',v.answer_key,'interaction',v.interaction,
    'explanation',v.explanation,'source_name',v.source_name,'source_url',v.source_url,
    'asset_count',(SELECT count(*) FROM public.question_assets WHERE version_id=v.id),
    'case_linked',v.case_study_id IS NOT NULL,
    'certifications',(SELECT string_agg(c.code,', ' ORDER BY c.code) FROM public.question_certifications qc JOIN public.certifications c ON c.id=qc.certification_id WHERE qc.question_id=q.id),
    'options',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM
      (SELECT option_key,body,why_wrong FROM public.question_options WHERE version_id=v.id ORDER BY position) x));
 ELSE NULL;
 END CASE;

 -- Every mutation must be attributable and explicit; logs never contain full content, payment payloads or tokens.
 reason:=btrim(coalesce(p_data->>'reason',''));
 IF length(reason) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'reason required' USING ERRCODE='22023'; END IF;
 IF p_action IN ('user-status','grant','revoke') THEN
   SELECT * INTO target FROM public.users u WHERE u.public_id=(p_data->>'user_id')::uuid
    AND EXISTS(SELECT 1 FROM public.user_identities i WHERE i.user_id=u.id AND i.provider='google') FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'user not found' USING ERRCODE='P0002'; END IF;
   IF target.id=actor OR target.status='deleted' OR EXISTS(SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id=ur.role_id WHERE ur.user_id=target.id AND r.code IN ('admin','editor'))
    THEN RAISE EXCEPTION 'protected account' USING ERRCODE='42501'; END IF;
 END IF;

 CASE p_action
 WHEN 'user-status' THEN
  desired:=p_data->>'status';
  IF coalesce(desired,'') NOT IN ('active','suspended') OR target.status IS DISTINCT FROM p_data->>'expected_status' OR desired=target.status THEN
   RAISE EXCEPTION 'status conflict' USING ERRCODE='40001'; END IF;
  UPDATE public.users SET status=desired WHERE id=target.id;
  IF desired='suspended' THEN UPDATE public.user_sessions SET revoked_at=now() WHERE user_id=target.id AND revoked_at IS NULL; END IF;
  PERFORM public.admin_record(actor,p_action,'user',target.public_id::text,reason,jsonb_build_object('from',target.status,'to',desired));
 WHEN 'grant' THEN
  IF target.status<>'active' THEN RAISE EXCEPTION 'inactive user' USING ERRCODE='22023'; END IF;
  days:=(p_data->>'days')::integer;
  IF days IS NULL OR days NOT BETWEEN 1 AND 365 THEN RAISE EXCEPTION 'invalid duration' USING ERRCODE='22023'; END IF;
  IF p_data->>'scope'='global' THEN
    certid:=NULL;
  ELSIF p_data->>'scope'='certification' THEN
    SELECT id INTO certid FROM public.certifications WHERE code=p_data->>'certification' AND status='active';
    IF NOT FOUND THEN RAISE EXCEPTION 'active certification required' USING ERRCODE='22023'; END IF;
  ELSE RAISE EXCEPTION 'invalid scope' USING ERRCODE='22023'; END IF;
  IF EXISTS(SELECT 1 FROM public.user_certifications g WHERE g.user_id=target.id AND g.source='manual' AND g.certification_id IS NOT DISTINCT FROM certid AND g.revoked_at IS NULL AND (g.ends_at IS NULL OR g.ends_at>now()))
   THEN RAISE EXCEPTION 'manual grant already exists' USING ERRCODE='23505'; END IF;
  INSERT INTO public.user_certifications(user_id,certification_id,source,starts_at,ends_at)
   VALUES(target.id,certid,'manual',now(),now()+make_interval(days=>days)) RETURNING id INTO newnum;
  PERFORM public.admin_record(actor,p_action,'grant',newnum::text,reason,jsonb_build_object('user_id',target.public_id,'scope',p_data->>'scope','certification',p_data->>'certification','days',days));
 WHEN 'revoke' THEN
  SELECT * INTO grant_row FROM public.user_certifications WHERE id=(p_data->>'grant_id')::bigint AND user_id=target.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'grant not found' USING ERRCODE='P0002'; END IF;
  IF grant_row.source<>'manual' OR grant_row.payment_ref IS NOT NULL OR grant_row.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'only manual grants revocable' USING ERRCODE='42501'; END IF;
  UPDATE public.user_certifications SET revoked_at=now(),revoked_reason='admin_manual_revocation' WHERE id=grant_row.id;
  PERFORM public.admin_record(actor,p_action,'grant',grant_row.id::text,reason,jsonb_build_object('user_id',target.public_id));
 WHEN 'cert-save' THEN
  desired:=p_data->>'status';title_text:=btrim(coalesce(p_data->>'name',''));
  IF coalesce(p_data->>'code','') !~ '^[A-Z0-9][A-Z0-9_-]{1,31}$' OR length(title_text) NOT BETWEEN 1 AND 180 OR coalesce(desired,'') NOT IN ('active','hidden','retired') THEN RAISE EXCEPTION 'invalid certification' USING ERRCODE='22023'; END IF;
  SELECT * INTO cert FROM public.certifications WHERE code=p_data->>'code' FOR UPDATE;
  IF NOT FOUND THEN
    IF p_data->>'expected_status' IS NOT NULL THEN RAISE EXCEPTION 'certification conflict' USING ERRCODE='40001'; END IF;
    INSERT INTO public.certifications(code,name,status) VALUES(p_data->>'code',title_text,desired);
  ELSE
    IF cert.status IS DISTINCT FROM p_data->>'expected_status' OR cert.name IS DISTINCT FROM p_data->>'expected_name' THEN RAISE EXCEPTION 'certification conflict' USING ERRCODE='40001'; END IF;
    IF desired<>'active' AND cert.status='active' AND
      (EXISTS(SELECT 1 FROM public.billing_subscriptions s WHERE s.certification_id=cert.id AND s.status<>'cancelled')
       OR EXISTS(SELECT 1 FROM public.user_certifications g WHERE g.certification_id=cert.id AND g.source IN ('purchase','subscription') AND g.revoked_at IS NULL AND (g.ends_at IS NULL OR g.ends_at>now())))
      THEN RAISE EXCEPTION 'certification with paid or recurring access' USING ERRCODE='40001'; END IF;
    UPDATE public.certifications SET name=title_text,status=desired WHERE id=cert.id;
  END IF;
  PERFORM public.admin_record(actor,p_action,'certification',p_data->>'code',reason,jsonb_build_object('from',cert.status,'to',desired,'name',title_text));
 WHEN 'mat-save' THEN
  title_text:=btrim(coalesce(p_data->>'title',''));
  IF length(title_text) NOT BETWEEN 1 AND 200 OR length(coalesce(p_data->>'summary',''))>2000 OR coalesce(p_data->>'kind','') NOT IN ('guide','reference','lesson','lab') THEN RAISE EXCEPTION 'invalid material' USING ERRCODE='22023'; END IF;
  SELECT id INTO certid FROM public.certifications WHERE code=p_data->>'certification';
  IF NOT FOUND THEN RAISE EXCEPTION 'certification not found' USING ERRCODE='P0002'; END IF;
  IF p_data->>'assigned_user' IS NOT NULL THEN
    SELECT u.id INTO target_uid FROM public.users u WHERE u.public_id=(p_data->>'assigned_user')::uuid AND u.status='active'
     AND EXISTS(SELECT 1 FROM public.user_identities i WHERE i.user_id=u.id AND i.provider='google');
    IF NOT FOUND THEN RAISE EXCEPTION 'active student required' USING ERRCODE='22023'; END IF;
  END IF;
  material_body:=p_data->>'body_text';
  IF p_data->>'file_base64' IS NOT NULL THEN
    IF length(p_data->>'file_base64')>4194304 OR material_body IS NOT NULL THEN RAISE EXCEPTION 'invalid content' USING ERRCODE='22023'; END IF;
    file_bytes:=decode(p_data->>'file_base64','base64');
    IF octet_length(file_bytes)>3145728 OR substring(file_bytes FROM 1 FOR 5)<>convert_to('%PDF-','UTF8') THEN RAISE EXCEPTION 'invalid PDF' USING ERRCODE='22023'; END IF;
  ELSIF material_body IS NOT NULL AND length(btrim(material_body)) NOT BETWEEN 1 AND 200000 THEN RAISE EXCEPTION 'invalid material body' USING ERRCODE='22023'; END IF;
  IF p_data->>'id' IS NULL THEN
    IF material_body IS NULL AND file_bytes IS NULL THEN RAISE EXCEPTION 'material content required' USING ERRCODE='22023'; END IF;
    INSERT INTO public.study_materials(certification_id,assigned_user_id,title,summary,kind) VALUES(certid,target_uid,title_text,coalesce(p_data->>'summary',''),p_data->>'kind') RETURNING id INTO newid;
  ELSE
    SELECT * INTO m FROM public.study_materials WHERE id=(p_data->>'id')::uuid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'material not found' USING ERRCODE='P0002'; END IF;
    IF m.status<>'draft' OR m.admin_revision::text IS DISTINCT FROM p_data->>'revision' THEN RAISE EXCEPTION 'material conflict' USING ERRCODE='40001'; END IF;
    newid:=m.id;
    UPDATE public.study_materials SET certification_id=certid,assigned_user_id=target_uid,title=title_text,summary=coalesce(p_data->>'summary',''),kind=p_data->>'kind',
      admin_revision=admin_revision+1,license_status='unreviewed',license_note=NULL WHERE id=newid;
  END IF;
  IF material_body IS NOT NULL OR file_bytes IS NOT NULL THEN
    INSERT INTO public.study_material_contents(material_id,body_text,file_data,mime_type) VALUES(newid,material_body,file_bytes,CASE WHEN file_bytes IS NOT NULL THEN 'application/pdf' ELSE NULL END)
    ON CONFLICT(material_id) DO UPDATE SET body_text=excluded.body_text,file_data=excluded.file_data,mime_type=excluded.mime_type;
  END IF;
  PERFORM public.admin_record(actor,p_action,'material',newid::text,reason,jsonb_build_object('certification',p_data->>'certification','assigned_user',p_data->>'assigned_user'));
  RETURN jsonb_build_object('ok',true,'id',newid);
 WHEN 'mat-publish','mat-retire' THEN
  SELECT * INTO m FROM public.study_materials WHERE id=(p_data->>'id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'material not found' USING ERRCODE='P0002'; END IF;
  IF m.admin_revision::text IS DISTINCT FROM p_data->>'revision' THEN RAISE EXCEPTION 'material conflict' USING ERRCODE='40001'; END IF;
  IF p_action='mat-publish' THEN
    proof:=btrim(coalesce(p_data->>'license_note',''));
    IF m.status<>'draft' OR p_data->'attested' IS DISTINCT FROM 'true'::jsonb OR length(proof) NOT BETWEEN 10 AND 1000
      OR NOT EXISTS(SELECT 1 FROM public.study_material_contents WHERE material_id=m.id)
      OR NOT EXISTS(SELECT 1 FROM public.certifications WHERE id=m.certification_id AND status='active')
      OR (m.assigned_user_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.users WHERE id=m.assigned_user_id AND status='active'))
      THEN RAISE EXCEPTION 'rights attestation, active scope and content required' USING ERRCODE='22023'; END IF;
    UPDATE public.study_materials SET status='published',license_status='authorized',license_note=proof,admin_revision=admin_revision+1 WHERE id=m.id;
  ELSE
    IF m.status NOT IN ('draft','published') THEN RAISE EXCEPTION 'material conflict' USING ERRCODE='40001'; END IF;
    UPDATE public.study_materials SET status='retired',admin_revision=admin_revision+1 WHERE id=m.id;
  END IF;
  PERFORM public.admin_record(actor,p_action,'material',m.id::text,reason,jsonb_build_object('from',m.status,'rights_attested',p_action='mat-publish'));
 WHEN 'plan-create' THEN
  price:=(p_data->>'price_cents')::integer;title_text:=btrim(coalesce(p_data->>'name',''));
  IF coalesce(p_data->>'code','')!~'^[a-z0-9_-]{1,80}$' OR length(title_text) NOT BETWEEN 1 AND 120 OR price IS NULL OR price NOT BETWEEN 1 AND 10000000 THEN RAISE EXCEPTION 'invalid plan' USING ERRCODE='22023'; END IF;
  IF p_data->>'scope'='global' THEN desired:='all_access_subscription';certid:=NULL;
  ELSIF p_data->>'scope'='certification' THEN
    desired:='single_certification'; SELECT id INTO certid FROM public.certifications WHERE code=p_data->>'certification' AND status='active';
    IF NOT FOUND THEN RAISE EXCEPTION 'active certification required' USING ERRCODE='22023'; END IF;
  ELSE RAISE EXCEPTION 'invalid scope' USING ERRCODE='22023'; END IF;
  INSERT INTO public.billing_plans(code,name,kind,certification_id,price_cents,recurring_monthly,is_active)
   VALUES(p_data->>'code',title_text,desired,certid,price,true,false);
  PERFORM public.admin_record(actor,p_action,'plan',p_data->>'code',reason,jsonb_build_object('price_cents',price,'scope',p_data->>'scope','active',false));
 WHEN 'plan-status' THEN
  SELECT * INTO plan FROM public.billing_plans WHERE code=p_data->>'code' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'plan not found' USING ERRCODE='P0002'; END IF;
  IF jsonb_typeof(p_data->'active') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_data->'expected_active') IS DISTINCT FROM 'boolean'
    OR plan.is_active IS DISTINCT FROM (p_data->>'expected_active')::boolean OR NOT plan.recurring_monthly
    THEN RAISE EXCEPTION 'plan conflict' USING ERRCODE='40001'; END IF;
  active:=(p_data->>'active')::boolean;
  IF active AND plan.certification_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.certifications WHERE id=plan.certification_id AND status='active')
    THEN RAISE EXCEPTION 'active certification required' USING ERRCODE='22023'; END IF;
  UPDATE public.billing_plans SET is_active=active WHERE id=plan.id;
  PERFORM public.admin_record(actor,p_action,'plan',plan.code,reason,jsonb_build_object('from',plan.is_active,'to',active));
 WHEN 'question-review' THEN
  SELECT * INTO q FROM public.questions WHERE public_id=(p_data->>'id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'question not found' USING ERRCODE='P0002'; END IF;
  IF q.current_version_id::text IS DISTINCT FROM p_data->>'version_id' OR q.status IS DISTINCT FROM p_data->>'expected_status'
   OR q.license_status IS DISTINCT FROM p_data->>'expected_license' THEN RAISE EXCEPTION 'question conflict' USING ERRCODE='40001'; END IF;
  desired:=p_data->>'decision';
  IF desired='publish' THEN
    proof:=btrim(coalesce(p_data->>'license_note',''));
    SELECT * INTO v FROM public.question_versions WHERE id=q.current_version_id AND question_id=q.id;
    IF NOT FOUND OR q.status NOT IN ('draft','review') OR p_data->'attested' IS DISTINCT FROM 'true'::jsonb OR length(proof) NOT BETWEEN 10 AND 1000
      OR v.question_type NOT IN ('single_choice','multi_select') OR v.case_study_id IS NOT NULL
      OR EXISTS(SELECT 1 FROM public.question_assets WHERE version_id=v.id)
      OR concat_ws(' ',v.stem,v.explanation,v.interaction::text) ~* '(!\[|<img|/api/question-assets|/api/questions/certiace)'
      OR EXISTS(SELECT 1 FROM public.question_options qo WHERE qo.version_id=v.id AND concat_ws(' ',qo.body,qo.why_wrong) ~* '(!\[|<img|/api/question-assets|/api/questions/certiace)')
      OR NOT EXISTS(SELECT 1 FROM public.question_certifications qc JOIN public.certifications c ON c.id=qc.certification_id WHERE qc.question_id=q.id AND c.status='active')
      OR jsonb_typeof(v.answer_key) IS DISTINCT FROM 'array'
      THEN RAISE EXCEPTION 'requires complete text question and explicit rights review' USING ERRCODE='22023'; END IF;
    IF jsonb_array_length(v.answer_key)<1 OR (v.question_type='single_choice' AND jsonb_array_length(v.answer_key)<>1)
      OR (SELECT count(*) FROM public.question_options WHERE version_id=v.id)<2
      OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(v.answer_key) a(key) WHERE NOT EXISTS(SELECT 1 FROM public.question_options qo WHERE qo.version_id=v.id AND qo.option_key=a.key))
      OR (SELECT count(DISTINCT key) FROM jsonb_array_elements_text(v.answer_key) a(key))<>jsonb_array_length(v.answer_key)
      THEN RAISE EXCEPTION 'invalid answer key' USING ERRCODE='22023'; END IF;
    UPDATE public.questions SET status='published',license_status='authorized' WHERE id=q.id;
  ELSIF desired='retire' THEN
    UPDATE public.questions SET status='retired' WHERE id=q.id;
  ELSIF desired='restrict' THEN
    UPDATE public.questions SET status='review',license_status='restricted' WHERE id=q.id;
  ELSE RAISE EXCEPTION 'invalid review decision' USING ERRCODE='22023'; END IF;
  PERFORM public.admin_record(actor,p_action,'question',q.public_id::text,reason,jsonb_build_object('version_id',q.current_version_id::text,'decision',desired,'rights_evidence',CASE WHEN desired='publish' THEN proof ELSE NULL END));
 ELSE RAISE EXCEPTION 'unknown admin action' USING ERRCODE='22023';
 END CASE;
 RETURN jsonb_build_object('ok',true);
END $$;

REVOKE ALL ON FUNCTION public.admin_actor(text),public.admin_record(bigint,text,text,text,text,jsonb),public.admin_rpc(text,text,jsonb),public.admin_publication_guard() FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='revisao_admin') THEN
  GRANT USAGE ON SCHEMA public TO revisao_admin;
  GRANT EXECUTE ON FUNCTION public.admin_rpc(text,text,jsonb) TO revisao_admin;
 END IF;
END $$;
