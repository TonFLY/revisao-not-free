-- Compact expression index accelerates normalized-stem deduplication.
CREATE INDEX IF NOT EXISTS question_versions_norm_stem_md5_type_ix
  ON question_versions ((md5(lower(regexp_replace(btrim(stem), '\s+', ' ', 'g')))), question_type);
