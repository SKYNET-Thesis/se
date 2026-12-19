import {
  BookOpenIcon,
  BotIcon,
  BuildingIcon,
  ClipboardCheckIcon,
  ClipboardListIcon,
  CompassIcon,
  DatabaseIcon,
  FileQuestionIcon,
  Cpu,
  InboxIcon,
  LayoutDashboardIcon, RouteIcon,
  LayersIcon,
  LibraryIcon,
  PuzzleIcon,
  UsersIcon,
  type LucideIcon } from
'lucide-react';
import type { Role } from '../types/user';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  /** Extra routes that belong to this item, e.g. a student's course and lesson pages belong to My Learning. */
  activePattern?: RegExp;
  /** A live count shown beside the label (hidden at zero). */
  badge?: 'codingReview';
  /** A parent row with no page of its own: it only opens and closes its children, each of which is a route. */
  children?: NavChild[];
}

export interface NavChild {
  to: string;
  label: string;
  activePattern?: RegExp;
}

export interface NavSection {
  title?: string;
  items: NavItem[];
}

export const navigationByRole: Record<Role, NavSection[]> = {
  student: [
  {
    title: 'Learning',
    items: [
    // A07: no student "Dashboard" item: `/` redirects a student to /my-learning, so it duplicated My Learning.
    { to: '/courses', label: 'Courses', icon: BookOpenIcon, end: true },
    // Course paths, lessons and practice need an active enrollment: for a student they are part of My Learning.
    { to: '/my-learning', label: 'My Learning', icon: ClipboardListIcon, activePattern: /^\/(courses\/[^/]+|practice\/)/ },
    { to: '/catalog', label: 'Course Catalog', icon: CompassIcon },
    { to: '/learning-path', label: 'Learning Path', icon: RouteIcon },
    { to: '/assignments', label: 'Assignments', icon: ClipboardCheckIcon }]

  },
  {
    title: 'Build',
    items: [
    // Coding Studio is only a parent that opens and closes; Blockly and Python Lab are separate screens with their own routes. `/studio` (block programs saved in this browser) belongs to Blockly.
    { to: '/coding-studio', label: 'Coding Studio', icon: PuzzleIcon, children: [
      { to: '/blockly-lab', label: 'Blockly', activePattern: /^\/(blockly-lab|studio)(\/|$)/ },
      { to: '/python-lab', label: 'Python Lab', activePattern: /^\/python-lab(\/|$)/ },
      { to: '/coding-requests', label: 'My Requests', activePattern: /^\/coding-requests(\/|$)/ }] },
    { to: '/ask-instructor', label: 'Ask instructor', icon: InboxIcon },
    { to: '/lab', label: 'Robotics Practice', icon: Cpu },
    { to: '/ai-registry', label: 'AI models & data', icon: DatabaseIcon }]

  }],

  teacher: [
  {
    title: 'Teaching',
    items: [
    { to: '/teacher', label: 'Overview', icon: LayoutDashboardIcon, end: true },
    { to: '/teacher/classes', label: 'My Classes', icon: UsersIcon },
    { to: '/admin/courses', label: 'Course builder', icon: BookOpenIcon },
    { to: '/teacher/assignments', label: 'Assignments', icon: ClipboardCheckIcon },
    { to: '/teacher/challenges', label: 'Blockly challenges', icon: PuzzleIcon },
    { to: '/teacher/quizzes', label: 'Quizzes', icon: FileQuestionIcon },
    { to: '/teacher/submissions', label: 'Assignment submissions', icon: InboxIcon },
    { to: '/teacher/coding-studio', label: 'Coding Studio requests', icon: InboxIcon, badge: 'codingReview' },
    { to: '/teacher/vla-prompt', label: 'VLA prompt', icon: BotIcon }]

  },
  {
    title: 'Build',
    items: [
    { to: '/studio', label: 'Programming Studio', icon: PuzzleIcon },
    { to: '/teacher/python-jobs', label: 'Python Lab runs', icon: InboxIcon },
    { to: '/teacher/questions', label: 'Student questions', icon: InboxIcon },
    { to: '/lab', label: 'Robot Control & Practice', icon: Cpu },
    { to: '/ai-registry', label: 'AI models & data', icon: DatabaseIcon },
    { to: '/courses', label: 'Student catalogue', icon: BookOpenIcon }]

  }],

  teaching_assistant: [
  {
    title: 'Teaching',
    items: [
    { to: '/teacher', label: 'Overview', icon: LayoutDashboardIcon, end: true },
    { to: '/teacher/classes', label: 'My Classes', icon: UsersIcon },
    { to: '/teacher/submissions', label: 'Assignment submissions', icon: InboxIcon },
    { to: '/teacher/coding-studio', label: 'Coding Studio requests', icon: InboxIcon, badge: 'codingReview' },
    { to: '/teacher/vla-prompt', label: 'VLA prompt', icon: BotIcon }]
  }],

  admin: [
  {
    title: 'Administration',
    items: [
    { to: '/admin/organizations', label: 'Organizations', icon: BuildingIcon },
    { to: '/admin/robots', label: 'Robot Resources', icon: BotIcon },
    { to: '/admin/students', label: 'Student accounts', icon: UsersIcon },
    { to: '/admin/support', label: 'Support inbox', icon: InboxIcon }]

  },
  {
    title: 'Platform',
    items: [
    { to: '/lab', label: 'Robot Control & Practice', icon: Cpu },
    { to: '/ai-registry', label: 'AI models & data', icon: DatabaseIcon },
    { to: '/admin/courses', label: 'Course catalogue', icon: BookOpenIcon }]

  }],

  school_admin: [
  {
    title: 'School administration',
    items: [
    { to: '/school', label: 'School overview', icon: LayoutDashboardIcon, end: true },
    { to: '/school/users', label: 'Teachers & students', icon: UsersIcon },
    { to: '/school/classrooms', label: 'Classrooms', icon: LibraryIcon },
    { to: '/school/import', label: 'Import users', icon: InboxIcon },
    { to: '/school/roles', label: 'Roles & permissions', icon: ClipboardCheckIcon },
    { to: '/school/robots', label: 'Robots', icon: BotIcon },
    { to: '/school/ai-models', label: 'AI Models', icon: BotIcon },
    { to: '/school/devices', label: 'Edge devices', icon: Cpu },
    { to: '/school/support', label: 'Device support', icon: InboxIcon },
    { to: '/school/profile', label: 'School profile', icon: BuildingIcon }]
  },
  {
    title: 'Learning',
    items: [
    { to: '/school/courses', label: 'Courses', icon: BookOpenIcon },
    { to: '/school/offerings', label: 'Offerings', icon: LayersIcon },
    { to: '/school/quizzes', label: 'Quizzes', icon: FileQuestionIcon },
    { to: '/lab', label: 'Robot Control & Practice', icon: Cpu }]
  }]

};
