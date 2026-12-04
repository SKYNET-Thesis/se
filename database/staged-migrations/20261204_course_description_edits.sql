CREATE OR REPLACE FUNCTION public.guard_course_version_metadata() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD.curriculum_locked AND (
    (to_jsonb(NEW) - ARRAY['status', 'updated_at', 'description']) IS DISTINCT FROM
    (to_jsonb(OLD) - ARRAY['status', 'updated_at', 'description'])
    OR (OLD.status = 'archived' AND NEW.description IS DISTINCT FROM OLD.description)
    OR NEW.status = 'draft'
  ) THEN
    RAISE EXCEPTION 'COURSE_VERSION_LOCKED' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END
$$;
