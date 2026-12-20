import { useDroppable } from '@dnd-kit/core';
import { Accessibility, AlertTriangle, CloudSun, Flame, Snowflake, Armchair } from 'lucide-react';
import GuestChip from './GuestChip';
import { ZONE_LABELS } from '../lib/format';

const ZONE_ICONS = { warm: Flame, neutral: CloudSun, draughty: Snowflake };

export default function TableCard({
  table,
  violations = [],
  guestViolations,
  highlightMap,
  onToggleLock,
  onUnseat,
  isNewlyFilled = false,
}) {
  const { setNodeRef, isOver } = useDroppable({ id: table._id });
  const ZoneIcon = ZONE_ICONS[table.zone] || CloudSun;
  const used = table.seatUnitsUsed;
  const free = table.capacity - used;
  const percent = table.capacity > 0 ? Math.min(100, Math.round((used / table.capacity) * 100)) : 0;
  const over = used > table.capacity;
  const tableViolations = violations.filter((violation) => (violation.tableIds || []).includes(table._id));
  const unseatedOnTable = table.guests.length === 0;

  return (
    <article
      ref={setNodeRef}
      className={[
        'table-card',
        `zone-${table.zone}`,
        isOver ? 'is-over' : '',
        over ? 'is-over-capacity' : '',
        isNewlyFilled ? 'table-pulse' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      aria-label={`${table.name}, ${used} of ${table.capacity} seat units used`}
    >
      <header className="table-head">
        <div className="table-title-row">
          <h3>{table.name}</h3>
          <span className={`zone-pill zone-pill-${table.zone}`}>
            <ZoneIcon size={13} aria-hidden="true" /> {ZONE_LABELS[table.zone] || table.zone}
          </span>
        </div>
        <div className="table-flags">
          {table.accessible ? (
            <span className="flag accessible" title="Wheelchair-accessible table">
              <Accessibility size={14} aria-hidden="true" /> Accessible
            </span>
          ) : (
            <span className="flag muted">Not accessible</span>
          )}
          <span className={`seat-count ${free < 0 ? 'over' : free === 0 ? 'full' : ''}`}>
            {used} / {table.capacity} seat units
          </span>
        </div>
        <div className="occupancy-bar" aria-hidden="true">
          <span className={`occupancy-fill ${over ? 'over' : free === 0 ? 'full' : ''}`} style={{ width: `${percent}%` }} />
        </div>
        <p className="seat-free">{over ? `${used - table.capacity} over capacity` : free === 0 ? 'Table is full' : `${free} seat unit${free === 1 ? '' : 's'} free`}</p>
      </header>

      {tableViolations.length > 0 && (
        <div className="table-violations">
          {tableViolations.map((violation, index) => (
            <span
              key={`${violation.code}-${violation.ruleId || violation.guestIds?.[0] || 'table'}-${index}`}
              className="violation-pill"
              title={violation.message}
            >
              <AlertTriangle size={12} aria-hidden="true" /> {violation.code.replaceAll('_', ' ').toLowerCase()}
            </span>
          ))}
        </div>
      )}

      <div className={`table-seats ${unseatedOnTable ? 'is-empty' : ''}`}>
        {table.guests.map((guest) => (
          <GuestChip
            key={guest._id}
            guest={guest}
            violations={guestViolations?.get(guest._id) || []}
            highlight={highlightMap?.get(guest._id) || null}
            onToggleLock={onToggleLock}
            onUnseat={onUnseat}
          />
        ))}
        {unseatedOnTable && (
          <div className="drop-hint">
            <Armchair size={18} aria-hidden="true" />
            <span>{isOver ? 'Release to seat here' : 'Drop guests here'}</span>
          </div>
        )}
      </div>
    </article>
  );
}
