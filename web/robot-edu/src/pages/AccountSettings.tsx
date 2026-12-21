import { Navigate } from 'react-router-dom';

/** Legacy address retained as a safe redirect to the single Settings page. */
export function AccountSettings() { return <Navigate to="/settings" replace />; }
