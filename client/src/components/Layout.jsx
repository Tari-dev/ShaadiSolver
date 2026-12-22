import { Link, NavLink, Outlet, useParams } from 'react-router-dom';
import { CalendarDays, LayoutGrid, ListChecks, Settings2, Users, HeartHandshake } from 'lucide-react';
import { useEvent } from '../hooks/useEvent';
import { formatDate } from '../lib/format';
import { ErrorState, LoadingState } from './StateViews';

export function AppShell({ children }) {
  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand">
            <span className="brand-mark" aria-hidden="true">
              <HeartHandshake size={20} />
            </span>
            <span>
              <span className="brand-name">Shaadi</span>
              <span className="brand-sub">Seating Solver</span>
            </span>
          </Link>
          <span className="topbar-tag">Every guest seated thoughtfully</span>
        </div>
      </header>
      <main className="page">{children ?? <Outlet />}</main>
      <footer className="footer">
        <span>Seat units are reserved honestly: wheelchair users count as two seats. Rules are always explained in plain language.</span>
      </footer>
    </div>
  );
}

export function EventLayout() {
  const { eventId } = useParams();
  const eventQuery = useEvent(eventId);

  if (eventQuery.isLoading) {
    return (
      <div className="container">
        <LoadingState label="Loading event…" />
      </div>
    );
  }

  if (eventQuery.isError) {
    return (
      <div className="container">
        <ErrorState
          title="We couldn't open this event"
          error={eventQuery.error}
          onRetry={() => eventQuery.refetch()}
        />
        <p className="center-link">
          <Link to="/">← Back to all events</Link>
        </p>
      </div>
    );
  }

  const event = eventQuery.data;

  return (
    <>
      <div className="event-header">
        <div className="container event-header-inner">
          <div>
            <Link to="/" className="back-link">
              ← All events
            </Link>
            <h1>{event.name}</h1>
            <p className="event-meta">
              <CalendarDays size={15} aria-hidden="true" /> {formatDate(event.date)}
            </p>
          </div>
          <nav className="event-tabs" aria-label="Event sections">
            <NavLink to="setup" className={({ isActive }) => `tab ${isActive ? 'active' : ''}`}>
              <Settings2 size={16} aria-hidden="true" /> Setup
            </NavLink>
            <NavLink to="guests" className={({ isActive }) => `tab ${isActive ? 'active' : ''}`}>
              <Users size={16} aria-hidden="true" /> Guests
            </NavLink>
            <NavLink to="board" className={({ isActive }) => `tab ${isActive ? 'active' : ''}`}>
              <LayoutGrid size={16} aria-hidden="true" /> Seating board
            </NavLink>
          </nav>
        </div>
      </div>
      <div className="container">
        <Outlet />
      </div>
    </>
  );
}

const HOW_IT_WORKS = [
  {
    icon: Settings2,
    title: '1. Set the room',
    text: 'Add tables with a capacity, a zone (warm, neutral or draughty) and a wheelchair-accessible flag.',
  },
  {
    icon: Users,
    title: '2. Invite the guests',
    text: 'Add households and guests by form or CSV. Wheelchair users automatically reserve two seat units.',
  },
  {
    icon: ListChecks,
    title: '3. Describe the family politics',
    text: 'Add hard “must sit apart” rules and soft “must sit together” wishes.',
  },
  {
    icon: LayoutGrid,
    title: '4. Solve, drag, repair',
    text: 'One click solves the room, drag to override, and a late RSVP is placed with as few moves as possible.',
  },
];

export { HOW_IT_WORKS };
