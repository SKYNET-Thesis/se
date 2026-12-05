CREATE OR REPLACE FUNCTION public.guard_course_version_metadata() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  removed uuid[];
  replaced boolean := false;
BEGIN
  IF NOT OLD.curriculum_locked THEN RETURN NEW; END IF;

  IF OLD.status <> 'archived' AND NEW.prerequisite_course_ids IS DISTINCT FROM OLD.prerequisite_course_ids THEN
    removed := ARRAY(SELECT unnest(OLD.prerequisite_course_ids) EXCEPT SELECT unnest(NEW.prerequisite_course_ids));
    replaced := cardinality(removed) > 0
      AND cardinality(NEW.prerequisite_course_ids) <= cardinality(OLD.prerequisite_course_ids)
      AND NOT EXISTS (
        SELECT 1 FROM unnest(removed) AS old_ref(id)
        WHERE NOT EXISTS (SELECT 1 FROM public.learning_courses c WHERE c.id = old_ref.id AND c.status = 'archived')
      )
      AND NOT EXISTS (
        SELECT 1 FROM unnest(NEW.prerequisite_course_ids) AS new_ref(id)
        WHERE NOT EXISTS (SELECT 1 FROM unnest(OLD.prerequisite_course_ids) AS old_ref(id) WHERE old_ref.id = new_ref.id)
          AND NOT EXISTS (
            SELECT 1 FROM public.learning_courses successor
            JOIN public.learning_courses retired ON retired.id = ANY(removed)
            WHERE successor.id = new_ref.id AND successor.status = 'published'
              AND successor.organization_id IS NOT DISTINCT FROM retired.organization_id
              AND COALESCE(successor.version_root_id, successor.id) = COALESCE(retired.version_root_id, retired.id)
              AND successor.version_number > retired.version_number
          )
      );
  END IF;

  IF (to_jsonb(NEW) - ARRAY['status', 'updated_at', 'description', 'prerequisite_course_ids']) IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status', 'updated_at', 'description', 'prerequisite_course_ids'])
    OR (NEW.prerequisite_course_ids IS DISTINCT FROM OLD.prerequisite_course_ids AND NOT replaced)
    OR (OLD.status = 'archived' AND NEW.description IS DISTINCT FROM OLD.description)
    OR NEW.status = 'draft'
  THEN
    RAISE EXCEPTION 'COURSE_VERSION_LOCKED' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION public.guard_course_version_metadata() IS 'Supports retired prerequisite transitions';
