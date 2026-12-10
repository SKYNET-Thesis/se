#!/usr/bin/env bash
# Read-only inventory of the DISPOSABLE defense demo database (counts only; no credentials, no tokens). Refuses anything but the local defense container.
#   scripts/defense_demo_inventory.sh            # prints "item|count" lines
set -euo pipefail
PG=defense-pg; DB=vista_test_defense
q() { docker exec "$PG" psql -U vista_test -d "$DB" -Atc "$1"; }
row() { printf '%s|%s\n' "$1" "$(q "$2")"; }
row courses_theory "select count(*) from learning_courses where title like '%Theory%'"
row courses_practical "select count(*) from learning_courses where title like '%Programming%'"
row lessons "select count(*) from learning_lessons"
row assignments_blockly_l1 "select count(*) from learning_assignments where constraints->>'language'='blockly' or coalesce(constraints->>'language','')=''  and title ilike '%blockly%'"
row assignments_python_l2 "select count(*) from learning_assignments where constraints->>'language'='python'"
row assignments_total "select count(*) from learning_assignments"
row rubric_criteria "select count(*) from learning_rubric_criteria"
row questions "select count(*) from learning_questions"
row question_versions "select count(*) from learning_question_versions"
row classrooms "select count(*) from learning_classrooms"
row classroom_assignments "select count(*) from learning_classroom_assignments"
row classroom_members "select count(*) from learning_classroom_members"
row robots "select count(*) from robots"
row robot_allocations "select count(*) from learning_classroom_robot_allocations"
row edge_devices_active "select count(*) from robot_devices where status='active' and robot_id is not null"
row edge_devices_total "select count(*) from robot_devices"
row org_entitlements "select count(*) from org_entitlements"
row users "select count(*) from users"
