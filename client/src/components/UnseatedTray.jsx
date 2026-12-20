import { useDroppable } from '@dnd-kit/core';
import { UserMinus } from 'lucide-react';
import GuestChip from './GuestChip';
import { UNSEATED_ID } from '../lib/planUtils';
import { EmptyState } from './StateViews';

export default function UnseatedTray({ guests, guestViolations, highlightMap, onToggleLock, isOver: isOverProp }) {
  const { setNodeRef, isOver } = useDroppable({ id: UNSEATED_ID });
  const over = isOver || isOverProp;

  return (
    <section ref={setNodeRef} className={`unseated-tray ${over ? 'is-over' : ''}`} aria-label="Unseated guests">
      <div className="tray-head">
        <h3>
          <UserMinus size={17} aria-hidden="true" /> Unseated guests
          <span className="count-pill">{guests.length}</span>
        </h3>
        <p>Drag a guest here to take them out of the room. Pending and declined households are not listed.</p>
      </div>
      {guests.length === 0 ? (
        <EmptyState icon={UserMinus} title="Everyone confirmed is seated">
          <p>Any late RSVPs or new guests will appear here until they are placed.</p>
        </EmptyState>
      ) : (
        <div className="tray-chips">
          {guests.map((guest) => (
            <GuestChip
              key={guest._id}
              guest={guest}
              violations={guestViolations?.get(guest._id) || []}
              highlight={highlightMap?.get(guest._id) || null}
              onToggleLock={onToggleLock}
            />
          ))}
        </div>
      )}
    </section>
  );
}
