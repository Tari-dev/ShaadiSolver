'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  LayoutGrid,
  Settings2,
  Sparkles,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { usePlan } from '../hooks/usePlan';
import { solveEvent } from '../api/plans';
import { seatGuest, updateGuest, recordRsvp } from '../api/guests';
import { getErrorMessage } from '../api/client';
import { formatDateTime, formatScore } from '../lib/format';
import {
  UNSEATED_ID,
  applyOptimisticMove,
  violationsByGuest,
} from '../lib/planUtils';
import GuestChip from '../components/GuestChip';
import TableCard from '../components/TableCard';
import UnseatedTray from '../components/UnseatedTray';
import ScoreBadge from '../components/ScoreBadge';
import RsvpForm from '../components/RsvpForm';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews';
import { useToast } from '../components/Toast';

const HIGHLIGHT_MS = 9000;

function RsvpResultBanner({ result, onDismiss }) {
  const moved = result.movedGuests || [];
  const placed = result.placedGuests || [];
  const relocated = result.relocatedHouseholds || [];
  const householdName = result.household?.name || 'Household';

  return (
    <section className="rsvp-result" role="status" aria-live="polite">
      <div className="rsvp-result-head">
        <h3>
          <CheckCircle2 size={18} aria-hidden="true" /> Late RSVP placed: {householdName}
        </h3>
        <button type="button" className="icon-button" onClick={onDismiss} aria-label="Dismiss RSVP result">
          <X size={16} />
        </button>
      </div>
      <p className="rsvp-result-summary">
        {result.zeroMoves
          ? `${placed.length} guest${placed.length === 1 ? '' : 's'} seated with zero moves — nobody else had to move.`
          : `${placed.length} guest${placed.length === 1 ? '' : 's'} seated by relocating ${result.unitsMoved} unlocked household${
              result.unitsMoved === 1 ? '' : 's'
            } and moving ${moved.length} existing guest${moved.length === 1 ? '' : 's'}. The room was not reshuffled.`}
      </p>
      <div className="rsvp-result-columns">
        <div>
          <h4>Newly seated</h4>
          <ul className="rsvp-result-list">
            {placed.map((guest) => (
              <li key={guest.guestId} className="rsvp-placed">
                <span>{guest.name}</span>
                <span className="arrow">→</span>
                <strong>{guest.tableName}</strong>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h4>Existing guests who moved</h4>
          {moved.length === 0 ? (
            <p className="rsvp-none-moved">Nobody. This is the fewest possible moves.</p>
          ) : (
            <ul className="rsvp-result-list">
              {moved.map((guest) => (
                <li key={guest.guestId} className="rsvp-moved">
                  <span>{guest.name}</span>
                  <span className="arrow">→</span>
                  <span>
                    {guest.fromTableName || 'Unseated'} <span className="arrow">→</span>{' '}
                    <strong>{guest.toTableName}</strong>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {relocated.length > 0 && (
            <p className="rsvp-relocated">
              Relocated household{relocated.length === 1 ? '' : 's'}: {relocated.map((item) => item.householdName).join(', ')}
            </p>
          )}
        </div>
      </div>
      <p className="rsvp-result-score">
        Plan score is now <strong>{formatScore(result.score)}</strong>
        {typeof result.previousScore === 'number' && (
          <span>
            {' '}
            (was {formatScore(result.previousScore)}, penalty delta {Number(result.penaltyDelta) >= 0 ? '+' : ''}
            {formatScore(result.penaltyDelta)}).
          </span>
        )}
      </p>
    </section>
  );
}

function PendingPanel({ pendingHouseholds, onOpen }) {
  if (!pendingHouseholds || pendingHouseholds.length === 0) return null;
  return (
    <section className="pending-panel">
      <div className="pending-head">
        <div>
          <h3>
            <Clock size={17} aria-hidden="true" /> Pending RSVPs <span className="count-pill">{pendingHouseholds.length}</span>
          </h3>
          <p>These households are not seated yet. Confirm one when they reply and the solver will fit them in.</p>
        </div>
        <button type="button" className="button secondary small" onClick={onOpen}>
          <UserPlus size={15} aria-hidden="true" /> Record RSVP
        </button>
      </div>
      <ul className="pending-list">
        {pendingHouseholds.map((household) => (
          <li key={household._id}>
            <strong>{household.name}</strong>
            <span>
              {household.guestCount} guest{household.guestCount === 1 ? '' : 's'} · {household.seatUnits} seat unit
              {household.seatUnits === 1 ? '' : 's'}
            </span>
            {household.guestNames?.length > 0 && <small>{household.guestNames.join(', ')}</small>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function SeatingBoard() {
  const { eventId } = useParams();
  const queryClient = useQueryClient();
  const toast = useToast();
  const planQuery = usePlan(eventId);

  const [seedInput, setSeedInput] = useState('1');
  const [solveError, setSolveError] = useState(null);
  const [activeGuest, setActiveGuest] = useState(null);
  const [showRsvp, setShowRsvp] = useState(false);
  const [rsvpResult, setRsvpResult] = useState(null);
  const [highlightMap, setHighlightMap] = useState(() => new Map());
  const highlightTimer = useRef(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  );

  const clearHighlights = useCallback(() => {
    if (highlightTimer.current) {
      window.clearTimeout(highlightTimer.current);
      highlightTimer.current = null;
    }
    setHighlightMap(new Map());
  }, []);

  useEffect(
    () => () => {
      if (highlightTimer.current) window.clearTimeout(highlightTimer.current);
    },
    [],
  );

  const plan = planQuery.data;

  const solveMutation = useMutation({
    mutationFn: ({ seed }) => solveEvent(eventId, { seed }),
    onSuccess: (result) => {
      queryClient.setQueryData(['plan', eventId], result);
      queryClient.invalidateQueries({ queryKey: ['plan', eventId] });
      queryClient.invalidateQueries({ queryKey: ['guests', eventId] });
      clearHighlights();
      setRsvpResult(null);
      const unmet = result.violations.length;
      toast.success(
        `Plan solved with score ${formatScore(result.score)}: ${
          unmet === 0 ? 'every soft rule satisfied.' : `${unmet} soft rule${unmet === 1 ? '' : 's'} unmet and explained below.`
        }`,
      );
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const seatMutation = useMutation({
    mutationFn: ({ guestId, tableId }) => seatGuest(guestId, tableId),
    onMutate: async ({ guestId, tableId }) => {
      await queryClient.cancelQueries({ queryKey: ['plan', eventId] });
      const previous = queryClient.getQueryData(['plan', eventId]);
      queryClient.setQueryData(['plan', eventId], (old) => applyOptimisticMove(old, guestId, tableId));
      return { previous };
    },
    onError: (error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(['plan', eventId], context.previous);
      toast.error(getErrorMessage(error));
    },
    onSuccess: (data, variables) => {
      queryClient.setQueryData(['plan', eventId], data.plan);
      queryClient.invalidateQueries({ queryKey: ['guests', eventId] });
      const guest = data.plan.guests.find((item) => item._id === variables.guestId);
      const tableName = variables.tableId
        ? data.plan.tables.find((table) => table._id === variables.tableId)?.name || 'the table'
        : null;
      const summary = tableName
        ? `${guest?.name || 'Guest'} seated at ${tableName}`
        : `${guest?.name || 'Guest'} moved to the unseated tray`;
      const broken = data.brokenRules || [];
      if (broken.length > 0) {
        toast.warning(`${summary}, but: ${broken.map((rule) => rule.message).join(' ')}`);
      } else {
        toast.success(`${summary}.`);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['plan', eventId] });
    },
  });

  const lockMutation = useMutation({
    mutationFn: ({ guest, locked }) => updateGuest(guest._id, { locked }),
    onSuccess: (_data, variables) => {
      queryClient.setQueryData(['plan', eventId], (old) =>
        old
          ? {
              ...old,
              guests: old.guests.map((guest) =>
                guest._id === variables.guest._id ? { ...guest, locked: variables.locked } : guest,
              ),
            }
          : old,
      );
      queryClient.invalidateQueries({ queryKey: ['plan', eventId] });
      queryClient.invalidateQueries({ queryKey: ['guests', eventId] });
      toast.success(
        variables.locked
          ? `${variables.guest.name} locked in place — future solves will not move them.`
          : `${variables.guest.name} unlocked and can move again.`,
      );
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const rsvpMutation = useMutation({
    mutationFn: (payload) => recordRsvp(eventId, payload),
  });

  const handleSolve = () => {
    const trimmed = String(seedInput).trim();
    const seed = trimmed === '' ? 1 : Number(trimmed);
    if (!Number.isInteger(seed) || seed < 0 || seed > 2147483647) {
      setSolveError('Seed must be a whole number between 0 and 2147483647.');
      return;
    }
    setSolveError(null);
    solveMutation.mutate({ seed });
  };

  const handleToggleLock = (guest) => {
    if (lockMutation.isPending) return;
    lockMutation.mutate({ guest, locked: !guest.locked });
  };

  const handleUnseat = (guest) => {
    if (seatMutation.isPending) return;
    clearHighlights();
    seatMutation.mutate({ guestId: guest._id, tableId: null });
  };

  const handleDragStart = (event) => {
    const guest = event.active?.data?.current?.guest;
    if (guest) setActiveGuest(guest);
  };

  const handleDragEnd = (event) => {
    const guest = event.active?.data?.current?.guest;
    setActiveGuest(null);
    if (!guest) return;
    if (guest.locked) {
      toast.warning(`${guest.name} is locked. Unlock them before moving them.`);
      return;
    }
    const overId = event.over?.id;
    if (overId == null) return;
    if (seatMutation.isPending) {
      toast.info('Still seating the previous guest — try that move again in a moment.');
      return;
    }
    const currentTableId = guest.tableId ?? null;
    const targetTableId = overId === UNSEATED_ID ? null : String(overId);
    if (targetTableId === currentTableId) return;
    if (targetTableId && !(plan?.tables || []).some((table) => table._id === targetTableId)) return;
    clearHighlights();
    seatMutation.mutate({ guestId: guest._id, tableId: targetTableId });
  };

  const handleRsvp = (payload) => rsvpMutation.mutateAsync(payload);

  const handleRsvpSuccess = (result) => {
    setShowRsvp(false);
    queryClient.setQueryData(['plan', eventId], result.plan);
    queryClient.invalidateQueries({ queryKey: ['guests', eventId] });
    queryClient.invalidateQueries({ queryKey: ['plan', eventId] });

    clearHighlights();
    const map = new Map();
    for (const guest of result.movedGuests || []) map.set(guest.guestId, 'moved');
    for (const guest of result.placedGuests || []) map.set(guest.guestId, 'placed');
    setHighlightMap(map);
    highlightTimer.current = window.setTimeout(() => {
      setHighlightMap(new Map());
      highlightTimer.current = null;
    }, HIGHLIGHT_MS);

    setRsvpResult(result);
    const householdName = result.household?.name || 'Household';
    if (result.zeroMoves) {
      toast.success(`${householdName} seated with zero moves.`);
    } else {
      toast.info(
        `${householdName} seated. ${result.movedGuests.length} existing guest${result.movedGuests.length === 1 ? '' : 's'} moved — highlighted in amber.`,
      );
    }
  };

  const guestViolations = useMemo(() => violationsByGuest(plan), [plan]);
  const unseatedGuests = useMemo(
    () => (plan?.guests || []).filter((guest) => guest.active && !guest.tableId),
    [plan],
  );

  if (planQuery.isLoading) {
    return <LoadingState label="Loading the seating plan…" />;
  }

  if (planQuery.isError) {
    return (
      <ErrorState
        title="Could not load the seating plan"
        error={planQuery.error}
        onRetry={() => planQuery.refetch()}
      />
    );
  }

  if (!plan) return null;

  const stats = plan.stats;
  const pendingHouseholds = plan.pendingHouseholds || [];
  const hasTables = plan.tables.length > 0;
  const hasConfirmedGuests = stats.activeGuests > 0;

  return (
    <div className="page-stack board-page">
      <section className="board-toolbar">
        <div className="board-toolbar-top">
          <div>
            <h2 className="page-title">Seating board</h2>
            <p className="page-subtitle">
              {plan.lastSolvedAt
                ? `Last solved ${formatDateTime(plan.lastSolvedAt)}. `
                : 'Not solved yet. '}
              Drag guests between tables to override the plan. Hard rule violations are rejected and rolled back with a
              reason; soft preferences are allowed and reported.
            </p>
          </div>
          <ScoreBadge score={plan.score} violations={plan.violations} />
        </div>

        <div className="board-controls">
          <label className="seed-field" title="The same seed and the same input always produce the same plan.">
            <span>Seed</span>
            <input
              type="number"
              min="0"
              step="1"
              value={seedInput}
              onChange={(event) => setSeedInput(event.target.value)}
              aria-label="Solver seed"
            />
          </label>
          <button type="button" className="button primary" onClick={handleSolve} disabled={solveMutation.isPending}>
            <Sparkles size={17} aria-hidden="true" />
            {solveMutation.isPending ? 'Solving…' : plan.hasSnapshot ? 'Solve again' : 'Solve seating'}
          </button>
          <button
            type="button"
            className={`button ${showRsvp ? 'ghost' : 'secondary'}`}
            onClick={() => setShowRsvp((open) => !open)}
            aria-expanded={showRsvp}
          >
            <UserPlus size={16} aria-hidden="true" /> {showRsvp ? 'Close late RSVP' : 'Late RSVP'}
          </button>
        </div>
        {solveError && (
          <p className="form-error" role="alert">
            <AlertCircle size={15} aria-hidden="true" /> {solveError}
          </p>
        )}
      </section>

      <div className="stat-strip">
        <div className="stat-tile">
          <span className="stat-label">Confirmed guests</span>
          <strong>{stats.activeGuests}</strong>
        </div>
        <div className="stat-tile">
          <span className="stat-label">Seated</span>
          <strong>{stats.seatedGuests}</strong>
        </div>
        <div className="stat-tile">
          <span className="stat-label">Unseated</span>
          <strong>{stats.unseatedGuests}</strong>
        </div>
        <div className="stat-tile">
          <span className="stat-label">Seat units used</span>
          <strong>
            {stats.seatedSeatUnits} <small>/ {stats.totalCapacity} capacity</small>
          </strong>
        </div>
        <div className="stat-tile">
          <span className="stat-label">Locked</span>
          <strong>{stats.lockedGuests}</strong>
        </div>
        {stats.pendingGuests > 0 && (
          <div className="stat-tile accent">
            <span className="stat-label">Pending guests</span>
            <strong>{stats.pendingGuests}</strong>
          </div>
        )}
      </div>

      {showRsvp && (
        <RsvpForm
          pendingHouseholds={pendingHouseholds}
          onSubmit={handleRsvp}
          onSuccess={handleRsvpSuccess}
          onCancel={() => setShowRsvp(false)}
        />
      )}

      {rsvpResult && <RsvpResultBanner result={rsvpResult} onDismiss={() => setRsvpResult(null)} />}

      {!hasTables ? (
        <EmptyState
          icon={LayoutGrid}
          title="No tables to seat guests yet"
          action={
            <Link href={`/events/${eventId}/setup`} className="button primary">
              <Settings2 size={16} aria-hidden="true" /> Set up tables
            </Link>
          }
        >
          <p>Add at least one table with a capacity and zone, then come back to solve the room.</p>
        </EmptyState>
      ) : !hasConfirmedGuests ? (
        <EmptyState
          icon={Users}
          title="No confirmed guests yet"
          action={
            <Link href={`/events/${eventId}/guests`} className="button primary">
              <Users size={16} aria-hidden="true" /> Add guests
            </Link>
          }
        >
          <p>
            Add guests or import a CSV first.
            {pendingHouseholds.length > 0
              ? ' You can also confirm a pending household with Late RSVP.'
              : ' Pending households are seated when you record their RSVP.'}
          </p>
        </EmptyState>
      ) : (
        <>
          <DndContext
            sensors={sensors}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            onDragCancel={() => setActiveGuest(null)}
          >
            <UnseatedTray
              guests={unseatedGuests}
              guestViolations={guestViolations}
              highlightMap={highlightMap}
              onToggleLock={handleToggleLock}
            />

            <div className="board-legend">
              <span>
                <i className="legend-dot legend-warm" /> Warm
              </span>
              <span>
                <i className="legend-dot legend-neutral" /> Neutral
              </span>
              <span>
                <i className="legend-dot legend-draughty" /> Draughty
              </span>
              <span className="legend-hint">Drag a chip onto a table, or use the unseat button. Lock a seated guest to keep the solver from moving them.</span>
            </div>

            <section className="board-grid" aria-label="Tables">
              {plan.tables.map((table) => (
                <TableCard
                  key={table._id}
                  table={table}
                  violations={plan.violations}
                  guestViolations={guestViolations}
                  highlightMap={highlightMap}
                  onToggleLock={handleToggleLock}
                  onUnseat={handleUnseat}
                />
              ))}
            </section>

            <DragOverlay dropAnimation={null}>
              {activeGuest ? <GuestChip guest={activeGuest} overlay /> : null}
            </DragOverlay>
          </DndContext>
        </>
      )}

      <PendingPanel pendingHouseholds={pendingHouseholds} onOpen={() => setShowRsvp(true)} />

      <section className="violations-panel">
        <div className="section-head">
          <div>
            <h2>Why this plan scores {formatScore(plan.score)}</h2>
            <p>
              Hard constraints (capacity in seat units, apart rules, accessible tables, locked guests) are always
              satisfied. Soft preferences below explain every remaining compromise.
            </p>
          </div>
        </div>
        {plan.violations.length === 0 ? (
          <div className="callout success">
            <CheckCircle2 size={18} aria-hidden="true" />
            <p>
              {plan.hasSnapshot || stats.seatedGuests > 0
                ? 'All soft preferences are satisfied. There is nothing to explain.'
                : 'Nobody is seated yet. Run Solve seating or drag guests onto tables to see the score and explanations.'}
            </p>
          </div>
        ) : (
          <ul className="violation-list">
            {plan.violations.map((violation, index) => (
              <li key={`${violation.code}-${violation.ruleId || violation.householdId || violation.guestIds?.[0] || 'x'}-${index}`}>
                <span className="violation-code">
                  <AlertTriangle size={13} aria-hidden="true" /> {violation.code.replaceAll('_', ' ').toLowerCase()}
                </span>
                <span className="violation-message">{violation.message}</span>
                <span className="violation-penalty">+{formatScore(violation.penalty)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
