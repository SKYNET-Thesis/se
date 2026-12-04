-- Course rows are deliverable versions. The original course row is version 1.
ALTER TABLE public.learning_courses
  ADD COLUMN version_root_id uuid REFERENCES public.learning_courses(id) ON DELETE RESTRICT,
  ADD COLUMN version_number integer NOT NULL DEFAULT 1,
  ADD COLUMN curriculum_locked boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT learning_courses_version_shape CHECK (
    (version_number = 1 AND version_root_id IS NULL) OR
    (version_number > 1 AND version_root_id IS NOT NULL AND version_root_id <> id)
  ),
  ADD CONSTRAINT learning_courses_version_key UNIQUE (version_root_id, version_number);

CREATE INDEX learning_courses_version_series_idx ON public.learning_courses (COALESCE(version_root_id, id));

UPDATE public.learning_courses c SET curriculum_locked = true
WHERE c.status IN ('published', 'archived') AND (
  EXISTS (SELECT 1 FROM public.learning_course_offerings o WHERE o.course_id=c.id)
  OR EXISTS (SELECT 1 FROM public.learning_enrollments e WHERE e.course_id=c.id)
);

-- A copied library entry owns its metadata and refers to the original private object.
ALTER TABLE public.learning_media_assets
  ADD COLUMN source_asset_id uuid REFERENCES public.learning_media_assets(id) ON DELETE RESTRICT;

ALTER TABLE public.learning_assignments ADD COLUMN classroom_authored boolean NOT NULL DEFAULT false;
UPDATE public.learning_assignments a SET classroom_authored = true
WHERE EXISTS (SELECT 1 FROM public.learning_classroom_assignments ca WHERE ca.assignment_id=a.id)
  AND NOT EXISTS (SELECT 1 FROM public.learning_activities act
    WHERE act.content_ref->>'kind'='assignment' AND act.content_ref->>'id'=a.id::text);

ALTER TABLE public.learning_questions DROP CONSTRAINT learning_questions_organization_id_code_key;
DROP INDEX public.learning_questions_global_course_code_key;
ALTER TABLE public.learning_questions
  ADD CONSTRAINT learning_questions_course_id_code_key UNIQUE (course_id, code);

-- Build one ID map for the whole curriculum. Replace JSON UUID values while preserving
-- object keys, array order, JSON nulls and strings that do not identify copied rows.
CREATE FUNCTION public.remap_course_content(body jsonb, ids jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE jsonb_typeof(body)
    WHEN 'object' THEN COALESCE((
      SELECT jsonb_object_agg(key, public.remap_course_content(value, ids)) FROM jsonb_each(body)
    ), '{}'::jsonb)
    WHEN 'array' THEN COALESCE((
      SELECT jsonb_agg(public.remap_course_content(value, ids) ORDER BY ord)
      FROM jsonb_array_elements(body) WITH ORDINALITY AS items(value, ord)
    ), '[]'::jsonb)
    WHEN 'string' THEN COALESCE(ids -> (body #>> '{}'), body)
    ELSE body
  END
$$;

CREATE FUNCTION public.copy_course_curriculum(source_course uuid, draft_course uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  ids jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM learning_courses source
    JOIN learning_courses draft ON draft.version_root_id=COALESCE(source.version_root_id, source.id)
      AND draft.organization_id IS NOT DISTINCT FROM source.organization_id
    WHERE source.id=source_course AND source.status='published' AND source.curriculum_locked
      AND draft.id=draft_course AND draft.status='draft' AND draft.version_number>source.version_number
  ) THEN
    RAISE EXCEPTION 'Invalid source or draft course version' USING ERRCODE='23514';
  END IF;

  WITH lessons AS (SELECT id FROM learning_lessons WHERE course_id=source_course),
  sections AS (SELECT id FROM learning_sections WHERE lesson_id IN (SELECT id FROM lessons)),
  activities AS (SELECT id FROM learning_activities WHERE section_id IN (SELECT id FROM sections)),
  assignments AS (
    SELECT a.id FROM learning_assignments a WHERE a.lesson_id IN (SELECT id FROM lessons) AND NOT a.classroom_authored
  ),
  questions AS (SELECT id FROM learning_questions WHERE course_id=source_course),
  curriculum_ids AS (
    SELECT id FROM lessons UNION ALL SELECT id FROM sections UNION ALL SELECT id FROM activities
    UNION ALL SELECT id FROM assignments UNION ALL SELECT id FROM questions
    UNION ALL SELECT id FROM learning_question_versions WHERE question_id IN (SELECT id FROM questions)
    UNION ALL SELECT id FROM learning_objectives WHERE lesson_id IN (SELECT id FROM lessons)
    UNION ALL SELECT id FROM learning_media_assets WHERE course_id=source_course AND status='ready'
  )
  SELECT COALESCE(jsonb_object_agg(id, gen_random_uuid()), '{}'::jsonb)
    || jsonb_build_object(source_course::text, draft_course) INTO ids FROM curriculum_ids;

  INSERT INTO learning_lessons(id, course_id, title, content, ordinal)
    SELECT (ids->>id::text)::uuid, draft_course, title, public.remap_course_content(content, ids), ordinal
    FROM learning_lessons WHERE course_id=source_course;
  INSERT INTO learning_lesson_prerequisites(lesson_id, prerequisite_lesson_id, required, minimum_score)
    SELECT (ids->>p.lesson_id::text)::uuid,
      COALESCE((ids->>p.prerequisite_lesson_id::text)::uuid, p.prerequisite_lesson_id), p.required, p.minimum_score
    FROM learning_lesson_prerequisites p JOIN learning_lessons l ON l.id=p.lesson_id WHERE l.course_id=source_course;
  INSERT INTO learning_objectives(id, lesson_id, code, description, ordinal)
    SELECT (ids->>o.id::text)::uuid, (ids->>o.lesson_id::text)::uuid, o.code, o.description, o.ordinal
    FROM learning_objectives o JOIN learning_lessons l ON l.id=o.lesson_id WHERE l.course_id=source_course;
  INSERT INTO learning_objective_competencies(objective_id, competency_id, weight)
    SELECT (ids->>objective_id::text)::uuid, competency_id, weight
    FROM learning_objective_competencies WHERE ids ? objective_id::text;
  INSERT INTO learning_media_assets(id, course_id, object_key, original_filename, mime_type, size_bytes, status,
      created_by, archived_at, archived_by_user_id, archive_reason, source_asset_id)
    SELECT (ids->>id::text)::uuid, draft_course,
      replace(replace(object_key, source_course::text, draft_course::text), id::text, ids->>id::text),
      original_filename, mime_type, size_bytes, status, created_by, archived_at, archived_by_user_id, archive_reason,
      COALESCE(source_asset_id, id)
    FROM learning_media_assets WHERE course_id=source_course AND status='ready';
  INSERT INTO learning_assignments(id, lesson_id, challenge_id, title, instructions, allowed_blocks, constraints,
      difficulty, assignment_type, pass_score, grading_method, learning_objectives, due_at)
    SELECT (ids->>id::text)::uuid, (ids->>lesson_id::text)::uuid, challenge_id, title, instructions, allowed_blocks,
      public.remap_course_content(constraints, ids), difficulty, assignment_type, pass_score, grading_method,
      public.remap_course_content(learning_objectives, ids), due_at
    FROM learning_assignments WHERE ids ? id::text;
  INSERT INTO learning_rubric_criteria(assignment_id, title, description, max_points, ordinal, descriptors)
    SELECT (ids->>assignment_id::text)::uuid, title, description, max_points, ordinal, descriptors
    FROM learning_rubric_criteria WHERE ids ? assignment_id::text;
  INSERT INTO learning_sections(id, lesson_id, title, ordinal, status)
    SELECT (ids->>s.id::text)::uuid, (ids->>s.lesson_id::text)::uuid, s.title, s.ordinal, s.status
    FROM learning_sections s JOIN learning_lessons l ON l.id=s.lesson_id WHERE l.course_id=source_course;
  INSERT INTO learning_activities(id, section_id, title, type, ordinal, required, content_ref, content, status)
    SELECT (ids->>id::text)::uuid, (ids->>section_id::text)::uuid, title, type, ordinal, required,
      public.remap_course_content(content_ref, ids), public.remap_course_content(content, ids), status
    FROM learning_activities WHERE ids ? id::text;
  INSERT INTO learning_activity_objectives(activity_id, objective_id)
    SELECT (ids->>activity_id::text)::uuid, (ids->>objective_id::text)::uuid
    FROM learning_activity_objectives WHERE ids ? activity_id::text;
  INSERT INTO learning_questions(id, organization_id, code, course_id, lesson_id, domain, created_by)
    SELECT (ids->>id::text)::uuid, organization_id, code, draft_course, (ids->>lesson_id::text)::uuid, domain, created_by
    FROM learning_questions WHERE course_id=source_course;
  -- Existing Question Bank guards require objectives to be mapped before publishing
  -- and require published versions when pinning a quiz.
  INSERT INTO learning_question_versions(id, question_id, version_number, type, difficulty, cognitive_level,
      stem, options, answer_key, explanation, source_reference, authored_by, reviewed_by, published_by)
    SELECT (ids->>id::text)::uuid, (ids->>question_id::text)::uuid, version_number, type, difficulty, cognitive_level,
      stem, options, answer_key, explanation, source_reference, authored_by, reviewed_by, published_by
    FROM learning_question_versions WHERE ids ? id::text;
  INSERT INTO learning_question_version_objectives(question_version_id, objective_id)
    SELECT (ids->>question_version_id::text)::uuid, (ids->>objective_id::text)::uuid
    FROM learning_question_version_objectives WHERE ids ? question_version_id::text;
  UPDATE learning_question_versions draft SET status='in_review'
    FROM learning_question_versions original
    WHERE draft.id=(ids->>original.id::text)::uuid AND original.status <> 'draft';
  UPDATE learning_question_versions draft SET status='published'
    FROM learning_question_versions original
    WHERE draft.id=(ids->>original.id::text)::uuid AND original.status IN ('published', 'archived');
  INSERT INTO learning_assignment_question_versions(assignment_id, question_id, question_version_id, ordinal, points)
    SELECT (ids->>assignment_id::text)::uuid, (ids->>question_id::text)::uuid, (ids->>question_version_id::text)::uuid, ordinal, points
    FROM learning_assignment_question_versions WHERE ids ? assignment_id::text;
  UPDATE learning_question_versions draft SET status='archived'
    FROM learning_question_versions original
    WHERE draft.id=(ids->>original.id::text)::uuid AND original.status='archived';
  RETURN true;
END
$$;

-- The API calls the copy with its existing restricted database role.
REVOKE EXECUTE ON FUNCTION public.copy_course_curriculum(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.copy_course_curriculum(uuid, uuid) TO vista_app_runtime;

-- Serialize material edits with the transaction that first pins the course.
CREATE FUNCTION public.guard_course_curriculum() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  material jsonb := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  course uuid;
  lesson uuid;
  assignment uuid;
  locked boolean;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'learning_lessons', 'learning_media_assets', 'learning_questions' THEN
      course := (material->>'course_id')::uuid;
    WHEN 'learning_sections', 'learning_lesson_prerequisites', 'learning_objectives' THEN
      lesson := (material->>'lesson_id')::uuid;
    WHEN 'learning_activities' THEN
      SELECT lesson_id INTO lesson FROM learning_sections WHERE id=(material->>'section_id')::uuid;
    WHEN 'learning_activity_objectives' THEN
      SELECT s.lesson_id INTO lesson FROM learning_activities a JOIN learning_sections s ON s.id=a.section_id
        WHERE a.id=(material->>'activity_id')::uuid;
    WHEN 'learning_objective_competencies' THEN
      SELECT lesson_id INTO lesson FROM learning_objectives WHERE id=(material->>'objective_id')::uuid;
    WHEN 'learning_question_versions' THEN
      SELECT course_id INTO course FROM learning_questions WHERE id=(material->>'question_id')::uuid;
    WHEN 'learning_question_version_objectives' THEN
      SELECT q.course_id INTO course FROM learning_question_versions v JOIN learning_questions q ON q.id=v.question_id
        WHERE v.id=(material->>'question_version_id')::uuid;
    WHEN 'learning_assignments' THEN
      IF NOT (material->>'classroom_authored')::boolean THEN lesson := (material->>'lesson_id')::uuid; END IF;
    WHEN 'learning_rubric_criteria', 'learning_assignment_question_versions' THEN
      assignment := (material->>'assignment_id')::uuid;
      SELECT lesson_id INTO lesson FROM learning_assignments WHERE id=assignment AND NOT classroom_authored;
  END CASE;
  IF lesson IS NOT NULL THEN SELECT course_id INTO course FROM learning_lessons WHERE id=lesson; END IF;
  SELECT curriculum_locked INTO locked FROM learning_courses WHERE id=course FOR NO KEY UPDATE;
  IF locked THEN
    RAISE EXCEPTION 'COURSE_VERSION_LOCKED' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;

DO $$
DECLARE material_table text;
BEGIN
  FOREACH material_table IN ARRAY ARRAY[
    'learning_lessons', 'learning_lesson_prerequisites', 'learning_objectives', 'learning_objective_competencies',
    'learning_sections', 'learning_activities', 'learning_activity_objectives', 'learning_media_assets',
    'learning_questions', 'learning_question_versions', 'learning_question_version_objectives',
    'learning_assignments', 'learning_assignment_question_versions', 'learning_rubric_criteria'
  ] LOOP
    EXECUTE format('CREATE TRIGGER guard_course_curriculum BEFORE INSERT OR UPDATE OR DELETE ON public.%I
      FOR EACH ROW EXECUTE FUNCTION public.guard_course_curriculum()', material_table);
  END LOOP;
END
$$;

CREATE FUNCTION public.guard_course_version_metadata() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD.curriculum_locked AND (
    (to_jsonb(NEW) - 'status' - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'updated_at')
    OR NEW.status='draft'
  ) THEN
    RAISE EXCEPTION 'COURSE_VERSION_LOCKED' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER guard_course_version_metadata BEFORE UPDATE ON public.learning_courses
  FOR EACH ROW EXECUTE FUNCTION public.guard_course_version_metadata();

-- Function privileges (reviewed): nothing in this migration is callable by PUBLIC, anon, authenticated or service_role.
-- The API's restricted runtime role may execute exactly the copy function and the pure JSON helper it calls (copy_course_curriculum is SECURITY INVOKER,
-- so it runs with the caller's own table privileges and the helper reads no table). The two trigger functions need no caller privilege at all.
REVOKE EXECUTE ON FUNCTION public.remap_course_content(jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.remap_course_content(jsonb, jsonb) TO vista_app_runtime;
REVOKE EXECUTE ON FUNCTION public.guard_course_curriculum() FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.guard_course_version_metadata() FROM PUBLIC, anon, authenticated, service_role;
