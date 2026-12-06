-- 005_any_certification_code.sql — permite codigos de qualquer certificacao (ex.: PMI-ACP, PMP, AWS-SAA, CKA, DP-300).
-- Preserva a tabela certifications e todas as migrations anteriores intactas.

ALTER TABLE public.certifications
  DROP CONSTRAINT IF EXISTS certifications_code_check;

DO $$
DECLARE
  v_conname text;
BEGIN
  FOR v_conname IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'certifications'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ~* '\ycode\y'
  LOOP
    EXECUTE format('ALTER TABLE public.certifications DROP CONSTRAINT %I', v_conname);
  END LOOP;
END $$;

ALTER TABLE public.certifications
  ADD CONSTRAINT certifications_code_check
  CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{1,31}$');

INSERT INTO public.certifications (code, name)
VALUES ('PMI-ACP', 'PMI Agile Certified Practitioner')
ON CONFLICT (code) DO NOTHING;
