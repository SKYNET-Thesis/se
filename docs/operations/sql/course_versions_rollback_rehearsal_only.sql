-- REHEARSAL-ONLY rollback of 20261203_course_versions.sql + 20261204_course_description_edits.sql (never run on Production without a separate owner approval).
-- Valid ONLY while no course version > 1 exists (a version row would be lost); the guard below refuses otherwise.
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.learning_courses WHERE version_number > 1 OR (version_root_id IS NOT NULL AND version_root_id <> id)) THEN RAISE EXCEPTION 'ROLLBACK_REFUSED: course versions > 1 exist'; END IF;
  IF EXISTS (SELECT 1 FROM public.learning_questions GROUP BY course_id, code HAVING count(*) > 1) THEN RAISE EXCEPTION 'ROLLBACK_REFUSED: duplicate question codes per course'; END IF;
END $$;
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT c.relname FROM pg_trigger g JOIN pg_class c ON c.oid=g.tgrelid WHERE g.tgname='guard_course_curriculum' LOOP
    EXECUTE format('DROP TRIGGER guard_course_curriculum ON public.%I', t); END LOOP;
END $$;
DROP TRIGGER IF EXISTS guard_course_version_metadata ON public.learning_courses;
DROP FUNCTION IF EXISTS public.copy_course_curriculum(uuid, uuid);
DROP FUNCTION IF EXISTS public.remap_course_content(jsonb, jsonb);
DROP FUNCTION IF EXISTS public.guard_course_curriculum();
DROP FUNCTION IF EXISTS public.guard_course_version_metadata();
ALTER TABLE public.learning_questions DROP CONSTRAINT IF EXISTS learning_questions_course_id_code_key;
ALTER TABLE public.learning_questions ADD CONSTRAINT learning_questions_organization_id_code_key UNIQUE (organization_id, code);
CREATE UNIQUE INDEX learning_questions_global_course_code_key ON public.learning_questions (course_id, code) WHERE organization_id IS NULL;
ALTER TABLE public.learning_assignments DROP COLUMN classroom_authored;
ALTER TABLE public.learning_media_assets DROP COLUMN source_asset_id;
DROP INDEX IF EXISTS public.learning_courses_version_series_idx;
ALTER TABLE public.learning_courses DROP CONSTRAINT learning_courses_version_key, DROP CONSTRAINT learning_courses_version_shape,
  DROP COLUMN version_root_id, DROP COLUMN version_number, DROP COLUMN curriculum_locked;
COMMIT;
