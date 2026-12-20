import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './lib/auth.jsx';
import { ROLE_HOME } from './lib/format.js';
import Layout from './components/Layout.jsx';

import SignIn from './pages/auth/SignIn.jsx';
import ForgotPassword from './pages/auth/ForgotPassword.jsx';
import ResetPassword from './pages/auth/ResetPassword.jsx';
import PublicTrack from './pages/auth/PublicTrack.jsx';

import CustomerDashboard from './pages/customer/Dashboard.jsx';
import CustomerShipments from './pages/customer/Shipments.jsx';
import CreateShipment from './pages/customer/CreateShipment.jsx';
import History from './pages/customer/History.jsx';
import Support from './pages/customer/Support.jsx';
import Preferences from './pages/customer/Preferences.jsx';
import ShipmentDetail from './pages/shared/ShipmentDetail.jsx';

import DriverApp from './pages/driver/DriverApp.jsx';

import WarehouseOps from './pages/warehouse/Operations.jsx';
import Inventory from './pages/warehouse/Inventory.jsx';
import Replenishment from './pages/warehouse/Replenishment.jsx';
import Forecast from './pages/warehouse/Forecast.jsx';
import OutboundOrders from './pages/warehouse/OutboundOrders.jsx';

import Overview from './pages/admin/Overview.jsx';
import AdminShipments from './pages/admin/Shipments.jsx';
import RoutesPage from './pages/admin/Routes.jsx';
import Fleet from './pages/admin/Fleet.jsx';
import Analytics from './pages/admin/Analytics.jsx';
import Users from './pages/admin/Users.jsx';
import Integrations from './pages/admin/Integrations.jsx';
import Health from './pages/admin/Health.jsx';
import Settings from './pages/admin/Settings.jsx';
import AdminSupport from './pages/admin/Support.jsx';

function Guard({ role, children }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/sign-in" replace />;
  if (role && user.role !== role) return <Navigate to={ROLE_HOME[user.role]} replace />;
  return children;
}

export default function App() {
  const { user } = useAuth();
  return (
    <Routes>
      <Route path="/" element={<Navigate to={user ? ROLE_HOME[user.role] : '/sign-in'} replace />} />
      <Route path="/sign-in" element={user ? <Navigate to={ROLE_HOME[user.role]} replace /> : <SignIn />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/track" element={<PublicTrack />} />
      <Route path="/track/:no" element={<PublicTrack />} />

      <Route path="/customer" element={<Guard role="customer"><Layout /></Guard>}>
        <Route index element={<CustomerDashboard />} />
        <Route path="shipments" element={<CustomerShipments />} />
        <Route path="shipments/:id" element={<ShipmentDetail />} />
        <Route path="new" element={<CreateShipment />} />
        <Route path="history" element={<History />} />
        <Route path="support" element={<Support />} />
        <Route path="preferences" element={<Preferences />} />
      </Route>

      <Route path="/driver/*" element={<Guard role="driver"><DriverApp /></Guard>} />

      <Route path="/warehouse" element={<Guard role="warehouse_manager"><Layout /></Guard>}>
        <Route index element={<WarehouseOps />} />
        <Route path="inventory" element={<Inventory />} />
        <Route path="replenishment" element={<Replenishment />} />
        <Route path="forecast" element={<Forecast />} />
        <Route path="shipments" element={<OutboundOrders />} />
        <Route path="shipments/:id" element={<ShipmentDetail />} />
      </Route>

      <Route path="/admin" element={<Guard role="administrator"><Layout /></Guard>}>
        <Route index element={<Overview />} />
        <Route path="shipments" element={<AdminShipments />} />
        <Route path="shipments/:id" element={<ShipmentDetail />} />
        <Route path="routes" element={<RoutesPage />} />
        <Route path="routes/:id" element={<RoutesPage />} />
        <Route path="fleet" element={<Fleet />} />
        <Route path="warehouse" element={<WarehouseOps />} />
        <Route path="inventory" element={<><Inventory /><div className="mt" /><Replenishment embedded /></>} />
        <Route path="forecast" element={<Forecast />} />
        <Route path="analytics" element={<Analytics />} />
        <Route path="support" element={<AdminSupport />} />
        <Route path="users" element={<Users />} />
        <Route path="integrations" element={<Integrations />} />
        <Route path="health" element={<Health />} />
        <Route path="settings" element={<Settings />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
