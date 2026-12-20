import { useDraggable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { Accessibility, AlertTriangle, GripVertical, Lock, LockOpen, X } from 'lucide-react';
import { AGE_LABELS, needsLabel } from '../lib/format';

/**
 * A draggable guest chip. Locked guests cannot be dragged, and all state
 * changes are applied optimistically by the board then confirmed by the API.
 */
export default function GuestChip({
  guest,
  violations = [],
  highlight = null,
  onToggleLock,
  onUnseat,
  interactive = true,
  overlay = false,
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `guest-${guest._id}`,
    data: { guest },
    disabled: !interactive || guest.locked || overlay,
  });

  const style = transform ? { transform: CSS.Translate.toString(transform) } : undefined;
  const wheelchair = guest.needs?.includes('wheelchair');
  const needsText = needsLabel(guest.needs || []);
  const violationTitle = violations.map((item) => `• ${item.message}`).join('\n');
  const classes = [
    'guest-chip',
    `age-${guest.ageGroup}`,
    guest.locked ? 'is-locked' : '',
    isDragging ? 'is-dragging' : '',
    highlight ? `highlight-${highlight}` : '',
    violations.length > 0 ? 'has-violation' : '',
    overlay ? 'is-overlay' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={classes}
      title={
        violationTitle ||
        (guest.locked ? 'Locked — unlock to move this guest' : interactive ? 'Drag to move this guest' : undefined)
      }
      {...(interactive && !guest.locked && !overlay ? { ...listeners, ...attributes } : {})}
    >
      <span className="chip-drag" aria-hidden="true">
        {interactive && !guest.locked && !overlay ? <GripVertical size={13} /> : guest.locked ? <Lock size={12} /> : null}
      </span>
      <span className="chip-body">
        <span className="chip-name">{guest.name}</span>
        <span className="chip-meta">
          {AGE_LABELS[guest.ageGroup] || guest.ageGroup}
          {wheelchair && (
            <span className="chip-needs">
              <Accessibility size={12} aria-hidden="true" /> 2 seats
            </span>
          )}
          {!wheelchair && guest.seatUnits > 1 && <span className="chip-needs">{guest.seatUnits} seats</span>}
          {needsText && !wheelchair && <span className="chip-needs">{needsText}</span>}
        </span>
      </span>
      {violations.length > 0 && (
        <span className="chip-warning" title={violationTitle}>
          <AlertTriangle size={13} aria-hidden="true" />
        </span>
      )}
      {interactive && !overlay && (onToggleLock || (onUnseat && !guest.locked)) && (
        <span
          className="chip-actions"
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {onToggleLock && (
            <button
              type="button"
              className="icon-button chip-action"
              onClick={() => onToggleLock(guest)}
              aria-label={guest.locked ? `Unlock ${guest.name}` : `Lock ${guest.name}`}
              title={guest.locked ? 'Unlock guest' : 'Lock guest in place'}
            >
              {guest.locked ? <Lock size={13} /> : <LockOpen size={13} />}
            </button>
          )}
          {onUnseat && guest.tableId && !guest.locked && (
            <button
              type="button"
              className="icon-button chip-action"
              onClick={() => onUnseat(guest)}
              aria-label={`Unseat ${guest.name}`}
              title="Move to unseated tray"
            >
              <X size={13} />
            </button>
          )}
        </span>
      )}
    </div>
  );
}
