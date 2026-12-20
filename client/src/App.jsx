import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell, EventLayout } from './components/Layout';
import EventList from './pages/EventList';
import EventSetup from './pages/EventSetup';
import Guests from './pages/Guests';
import SeatingBoard from './pages/SeatingBoard';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<EventList />} />
          <Route path="events/:eventId" element={<EventLayout />}>
            <Route index element={<Navigate to="board" replace />} />
            <Route path="setup" element={<EventSetup />} />
            <Route path="guests" element={<Guests />} />
            <Route path="board" element={<SeatingBoard />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
