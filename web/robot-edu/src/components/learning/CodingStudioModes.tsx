import { Navigate, useLocation } from 'react-router-dom';

/**
 * Coding Studio is a menu, not a screen: Blockly (`/blockly-lab`) and Python Lab (`/python-lab`) are separate routes and the sidebar opens them. This only keeps an old
 * `/coding-studio` link working: it opens Blockly and keeps the query (lesson reference, assignment).
 */
export function CodingStudioRedirect() {
  const { search } = useLocation();
  return <Navigate replace to={{ pathname: '/blockly-lab', search }} />;
}
