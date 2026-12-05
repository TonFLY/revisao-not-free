-- 002_courses_and_chat.sql — modulo de cursos e controle de uso do chat de estudo

CREATE SCHEMA IF NOT EXISTS courses;

CREATE TABLE courses.courses (
  course_id     text PRIMARY KEY,
  title         text NOT NULL,
  folder_id     text NOT NULL,
  access_notice text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER courses_updated BEFORE UPDATE ON courses.courses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE courses.tracks (
  course_id    text NOT NULL REFERENCES courses.courses(course_id),
  track_number integer NOT NULL CHECK (track_number > 0),
  title        text NOT NULL,
  PRIMARY KEY (course_id, track_number)
);

CREATE TABLE courses.modules (
  module_id     text PRIMARY KEY,
  course_id     text NOT NULL,
  track_number  integer NOT NULL,
  module_number integer NOT NULL CHECK (module_number > 0),
  title         text NOT NULL,
  folder_id     text NOT NULL,
  UNIQUE (course_id, track_number, module_number),
  FOREIGN KEY (course_id, track_number) REFERENCES courses.tracks(course_id, track_number)
);

CREATE TABLE courses.lessons (
  lesson_id     text PRIMARY KEY,
  module_id     text NOT NULL REFERENCES courses.modules(module_id),
  sort_order    integer NOT NULL CHECK (sort_order > 0),
  title         text NOT NULL,
  drive_file_id text NOT NULL UNIQUE,
  size_bytes    bigint NOT NULL CHECK (size_bytes >= 0),
  original_path text NOT NULL,
  UNIQUE (module_id, lesson_id)
);
CREATE INDEX lessons_module_order_ix ON courses.lessons (module_id, sort_order);

CREATE TABLE courses.materials (
  material_id   text PRIMARY KEY,
  module_id     text NOT NULL REFERENCES courses.modules(module_id),
  lesson_id     text,
  title         text NOT NULL,
  drive_file_id text NOT NULL UNIQUE,
  mime_type     text NOT NULL,
  extension     text,
  size_bytes    bigint NOT NULL CHECK (size_bytes >= 0),
  original_path text NOT NULL,
  is_reference  boolean NOT NULL DEFAULT false,
  FOREIGN KEY (module_id, lesson_id) REFERENCES courses.lessons(module_id, lesson_id)
);
CREATE INDEX materials_module_lesson_ix ON courses.materials (module_id, lesson_id, is_reference);

CREATE TABLE courses.lesson_progress (
  user_id        bigint NOT NULL REFERENCES public.users(id),
  lesson_id      text   NOT NULL REFERENCES courses.lessons(lesson_id),
  completed      boolean NOT NULL DEFAULT false,
  favorite       boolean NOT NULL DEFAULT false,
  notes          text,
  started_at     timestamptz,
  completed_at   timestamptz,
  last_opened_at timestamptz,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, lesson_id)
);
CREATE TRIGGER lesson_progress_updated BEFORE UPDATE ON courses.lesson_progress
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE courses.module_progress (
  user_id    bigint NOT NULL REFERENCES public.users(id),
  module_id  text   NOT NULL REFERENCES courses.modules(module_id),
  completed  boolean NOT NULL DEFAULT false,
  favorite   boolean NOT NULL DEFAULT false,
  notes      text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, module_id)
);
CREATE TRIGGER module_progress_updated BEFORE UPDATE ON courses.module_progress
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE courses.lesson_progress ENABLE ROW LEVEL SECURITY;
CREATE POLICY lesson_progress_own ON courses.lesson_progress
  USING (user_id = public.app_user_id()) WITH CHECK (user_id = public.app_user_id());
ALTER TABLE courses.module_progress ENABLE ROW LEVEL SECURITY;
CREATE POLICY module_progress_own ON courses.module_progress
  USING (user_id = public.app_user_id()) WITH CHECK (user_id = public.app_user_id());

-- Controle de cota/tokens do chat de estudo
CREATE TABLE public.study_chat_requests (
  request_id      uuid PRIMARY KEY,
  user_id         bigint   NOT NULL REFERENCES public.users(id),
  certification_id smallint NOT NULL REFERENCES public.certifications(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz,
  reserved_tokens integer NOT NULL CHECK (reserved_tokens >= 0),
  actual_tokens   integer CHECK (actual_tokens IS NULL OR actual_tokens >= 0)
);
CREATE INDEX study_chat_requests_created_ix ON public.study_chat_requests (created_at)
  INCLUDE (finished_at, reserved_tokens, actual_tokens);
CREATE INDEX study_chat_requests_user_ix ON public.study_chat_requests (user_id, created_at DESC);

ALTER TABLE public.study_chat_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY study_chat_requests_own ON public.study_chat_requests
  USING (user_id = public.app_user_id()) WITH CHECK (user_id = public.app_user_id());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'revisao_app') THEN
    GRANT USAGE ON SCHEMA courses TO revisao_app;
    GRANT SELECT ON courses.courses, courses.tracks, courses.modules, courses.lessons, courses.materials TO revisao_app;
    GRANT SELECT, INSERT, UPDATE ON courses.lesson_progress, courses.module_progress TO revisao_app;
    GRANT SELECT, INSERT, UPDATE ON public.study_chat_requests TO revisao_app;
  END IF;
END $$;
