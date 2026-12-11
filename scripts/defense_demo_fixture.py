#!/usr/bin/env python3
"""Turn the disposable defense dataset (scripts/defense_demo_local.sh) into the fixture shape the browser specs read (helpers/academic.ts).
`student` is the Level 2 student: only that classroom holds the Python practicals. Synthetic identities only, no password or token."""
import json, sys

data = json.load(open(sys.argv[1]))
users = {key: {'authUserId': a['authUserId'], 'userId': a['userId'], 'email': a['email']} for key, a in data['identities']['accounts'].items()}
users['student'] = users['student2']
# The approval and Desktop specs act in the Level 2 classroom with the demo school's robot.
json.dump({'schoolId': data['identities']['school'], 'users': users, 'classroomId': data['classes']['level2']['classroomId'], 'allocatedRobotId': data['identities']['robotId']}, open(sys.argv[2], 'w'))
