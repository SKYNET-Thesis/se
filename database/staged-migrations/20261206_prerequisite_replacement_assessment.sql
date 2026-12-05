ALTER TABLE public.learning_courses
  ADD COLUMN prerequisite_assessment_for uuid REFERENCES public.learning_courses(id) ON DELETE RESTRICT,
  ADD COLUMN prerequisite_assessment_assignment_id uuid REFERENCES public.learning_assignments(id) ON DELETE RESTRICT,
  ADD CONSTRAINT learning_courses_prerequisite_assessment_pair CHECK (
    (prerequisite_assessment_for IS NULL AND prerequisite_assessment_assignment_id IS NULL)
    OR (prerequisite_assessment_for IS NOT NULL AND prerequisite_assessment_assignment_id IS NOT NULL
      AND prerequisite_assessment_for <> id)
  );

CREATE UNIQUE INDEX learning_courses_prerequisite_assessment_source_key
  ON public.learning_courses (prerequisite_assessment_for) WHERE prerequisite_assessment_for IS NOT NULL;
