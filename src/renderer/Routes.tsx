import { Navigate, Route, Routes } from 'react-router';

import MainLayout from './layouts/main';
import OrderWorkbench from './pages/orders/order-workbench';
import WorkspaceGate from './pages/workspace-gate';
import WorkspaceSettings from './pages/workspace-settings';

export default function AppRoutes() {
  return (
    <Routes>
      <Route path='/' element={<WorkspaceGate />} />
      <Route path='/new-company' element={<Navigate to='/' replace />} />

      <Route path='/' element={<MainLayout />}>
        <Route path='orders' element={<OrderWorkbench />} />
        <Route path='settings/*' element={<WorkspaceSettings />} />

        {/* Legacy URLs remain harmless but are no longer user-visible. */}
        <Route path='dashboard' element={<Navigate to='/orders' replace />} />
        <Route path='*' element={<Navigate to='/orders' replace />} />
      </Route>
    </Routes>
  );
}
