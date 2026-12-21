'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Accessibility,
  AlertCircle,
  Check,
  CloudSun,
  Flame,
  Heart,
  LayoutGrid,
  Pencil,
  Plus,
  ShieldAlert,
  Snowflake,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { createTable, deleteTable, listTables, updateTable } from '../api/tables';
import { listGuests } from '../api/guests';
import { createRule, deleteRule, listRules } from '../api/rules';
import { getErrorMessage } from '../api/client';
import { tableSchema } from '../lib/schemas';
import { ZONE_LABELS } from '../lib/format';
import RuleForm from '../components/RuleForm';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews';
import { useToast } from '../components/Toast';

const ZONE_ICONS = { warm: Flame, neutral: CloudSun, draughty: Snowflake };

function TableForm({ initial, onSubmit, onCancel }) {
  const [submitError, setSubmitError] = useState(null);
  const isEdit = Boolean(initial);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(tableSchema),
    defaultValues: {
      name: initial?.name || '',
      capacity: initial?.capacity ?? 8,
      zone: initial?.zone || 'neutral',
      accessible: initial?.accessible ?? false,
    },
  });

  useEffect(() => {
    reset({
      name: initial?.name || '',
      capacity: initial?.capacity ?? 8,
      zone: initial?.zone || 'neutral',
      accessible: initial?.accessible ?? false,
    });
  }, [initial, reset]);

  const submit = async (values) => {
    setSubmitError(null);
    try {
      await onSubmit(values);
      if (!isEdit) reset({ name: '', capacity: 8, zone: 'neutral', accessible: false });
    } catch (error) {
      setSubmitError(getErrorMessage(error));
    }
  };

  return (
    <form className="form-card" onSubmit={handleSubmit(submit)} noValidate>
      <div className="form-card-head">
        <h3>{isEdit ? 'Edit table' : 'Add a table'}</h3>
        {isEdit && onCancel && (
          <button type="button" className="icon-button" onClick={onCancel} aria-label="Cancel editing table">
            <X size={16} />
          </button>
        )}
      </div>
      <label className="field">
        <span>Table name</span>
        <input type="text" placeholder="e.g. Rose Table 1" {...register('name')} aria-invalid={Boolean(errors.name)} />
        {errors.name && <span className="field-error">{errors.name.message}</span>}
      </label>
      <div className="form-row two">
        <label className="field">
          <span>Capacity (seat units)</span>
          <input type="number" min="1" step="1" {...register('capacity')} aria-invalid={Boolean(errors.capacity)} />
          {errors.capacity && <span className="field-error">{errors.capacity.message}</span>}
          <small className="hint">A wheelchair guest uses 2 units.</small>
        </label>
        <label className="field">
          <span>Zone</span>
          <select {...register('zone')} aria-invalid={Boolean(errors.zone)}>
            <option value="warm">Warm</option>
            <option value="neutral">Neutral</option>
            <option value="draughty">Draughty</option>
          </select>
          {errors.zone && <span className="field-error">{errors.zone.message}</span>}
          <small className="hint">Seniors and children prefer warm tables.</small>
        </label>
      </div>
      <label className="check-row accessible-check">
        <input type="checkbox" {...register('accessible')} />
        <span>
          <Accessibility size={14} aria-hidden="true" /> Wheelchair-accessible table
        </span>
      </label>
      {errors.accessible && <span className="field-error">{errors.accessible.message}</span>}
      {submitError && (
        <p className="form-error" role="alert">
          <AlertCircle size={15} aria-hidden="true" /> {submitError}
        </p>
      )}
      <div className="form-actions">
        <button type="submit" className="button primary" disabled={isSubmitting}>
          {isEdit ? <Check size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
          {isSubmitting ? 'Saving…' : isEdit ? 'Save table' : 'Add table'}
        </button>
        {isEdit && onCancel && (
          <button type="button" className="button ghost" onClick={onCancel} disabled={isSubmitting}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

export default function EventSetup() {
  const { eventId } = useParams();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [editingTable, setEditingTable] = useState(null);

  const tablesQuery = useQuery({ queryKey: ['tables', eventId], queryFn: () => listTables(eventId) });
  const rulesQuery = useQuery({ queryKey: ['rules', eventId], queryFn: () => listRules(eventId) });
  const guestsQuery = useQuery({ queryKey: ['guests', eventId], queryFn: () => listGuests(eventId) });

  const activeGuests = useMemo(() => {
    const data = guestsQuery.data;
    if (!data) return [];
    const householdById = new Map(data.households.map((household) => [household._id, household]));
    return data.guests
      .filter((guest) => {
        const household = householdById.get(String(guest.householdId));
        return household && household.rsvpStatus === 'confirmed';
      })
      .map((guest) => ({
        ...guest,
        id: guest._id,
        householdName: householdById.get(String(guest.householdId))?.name || 'Household',
      }))
      .sort((a, b) => a.householdName.localeCompare(b.householdName) || a.name.localeCompare(b.name));
  }, [guestsQuery.data]);

  const allGuestById = useMemo(
    () => new Map((guestsQuery.data?.guests || []).map((guest) => [guest._id, guest])),
    [guestsQuery.data],
  );

  const invalidatePlanInputs = () => {
    queryClient.invalidateQueries({ queryKey: ['tables', eventId] });
    queryClient.invalidateQueries({ queryKey: ['rules', eventId] });
    queryClient.invalidateQueries({ queryKey: ['plan', eventId] });
    queryClient.invalidateQueries({ queryKey: ['guests', eventId] });
  };

  const createTableMutation = useMutation({
    mutationFn: (values) => createTable(eventId, values),
    onSuccess: (table) => {
      invalidatePlanInputs();
      toast.success(`${table.name} added.`);
    },
  });

  const updateTableMutation = useMutation({
    mutationFn: ({ tableId, values }) => updateTable(tableId, values),
    onSuccess: (table) => {
      invalidatePlanInputs();
      setEditingTable(null);
      toast.success(`${table.name} updated.`);
    },
  });

  const deleteTableMutation = useMutation({
    mutationFn: (table) => deleteTable(table._id),
    onSuccess: (result, table) => {
      invalidatePlanInputs();
      if (editingTable?._id === table._id) setEditingTable(null);
      const moved = result.unseatedGuestIds?.length || 0;
      toast.success(
        moved > 0
          ? `${table.name} deleted. ${moved} guest${moved === 1 ? '' : 's'} moved to the unseated tray.`
          : `${table.name} deleted.`,
      );
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const createRuleMutation = useMutation({
    mutationFn: (values) => createRule(eventId, values),
    onSuccess: () => {
      invalidatePlanInputs();
      toast.success('Rule added. Solve again to apply it.');
    },
  });

  const deleteRuleMutation = useMutation({
    mutationFn: (rule) => deleteRule(eventId, rule._id),
    onSuccess: () => {
      invalidatePlanInputs();
      toast.success('Rule removed.');
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const handleTableSubmit = async (values) => {
    if (editingTable) {
      await updateTableMutation.mutateAsync({ tableId: editingTable._id, values });
    } else {
      await createTableMutation.mutateAsync(values);
    }
  };

  const handleDeleteTable = (table) => {
    const ok = window.confirm(
      `Delete “${table.name}”? Any guests seated there will move to the unseated tray and be unlocked.`,
    );
    if (ok) deleteTableMutation.mutate(table);
  };

  const handleDeleteRule = (rule) => {
    const ok = window.confirm('Delete this rule? Solve again to refresh the plan.');
    if (ok) deleteRuleMutation.mutate(rule);
  };

  const tables = tablesQuery.data || [];
  const rules = rulesQuery.data || [];

  return (
    <div className="page-stack">
      <div className="page-intro">
        <div>
          <h2 className="page-title">Room setup</h2>
          <p className="page-subtitle">
            Define the tables and zones, then describe who must sit apart and who should sit together.
          </p>
        </div>
        <Link href={`/events/${eventId}/board`} className="button secondary">
          <LayoutGrid size={16} aria-hidden="true" /> Go to seating board
        </Link>
      </div>

      <section className="section">
        <div className="section-head">
          <div>
            <h2>Tables</h2>
            <p>Capacity is counted in seat units. Warm tables are precious — the solver gives them to seniors and children first.</p>
          </div>
        </div>

        <div className="split-layout">
          <div className="split-side">
            <TableForm
              initial={editingTable}
              onSubmit={handleTableSubmit}
              onCancel={() => setEditingTable(null)}
            />
          </div>

          <div className="split-main">
            {tablesQuery.isLoading && <LoadingState label="Loading tables…" />}
            {tablesQuery.isError && (
              <ErrorState error={tablesQuery.error} title="Could not load tables" onRetry={() => tablesQuery.refetch()} />
            )}
            {tablesQuery.isSuccess && tables.length === 0 && (
              <EmptyState icon={LayoutGrid} title="No tables yet">
                <p>Add at least one table on the left. You can always add more later.</p>
              </EmptyState>
            )}
            {tablesQuery.isSuccess && tables.length > 0 && (
              <div className="table-list">
                {tables.map((table) => {
                  const ZoneIcon = ZONE_ICONS[table.zone] || CloudSun;
                  return (
                    <article key={table._id} className={`table-list-row zone-border-${table.zone}`}>
                      <div className="table-list-main">
                        <div className="table-list-title">
                          <h3>{table.name}</h3>
                          <span className={`zone-pill zone-pill-${table.zone}`}>
                            <ZoneIcon size={13} aria-hidden="true" /> {ZONE_LABELS[table.zone] || table.zone}
                          </span>
                          {table.accessible ? (
                            <span className="flag accessible">
                              <Accessibility size={13} aria-hidden="true" /> Accessible
                            </span>
                          ) : (
                            <span className="flag muted">Not accessible</span>
                          )}
                        </div>
                        <p className="table-list-meta">{table.capacity} seat units</p>
                      </div>
                      <div className="row-actions">
                        <button
                          type="button"
                          className="button ghost small"
                          onClick={() => {
                            setEditingTable(table);
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                        >
                          <Pencil size={14} aria-hidden="true" /> Edit
                        </button>
                        <button
                          type="button"
                          className="button danger-ghost small"
                          onClick={() => handleDeleteTable(table)}
                          disabled={deleteTableMutation.isPending && deleteTableMutation.variables?._id === table._id}
                        >
                          <Trash2 size={14} aria-hidden="true" /> Delete
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <div>
            <h2>Rules</h2>
            <p>
              <ShieldAlert size={14} aria-hidden="true" /> Apart rules are hard and never broken.{' '}
              <Heart size={14} aria-hidden="true" /> Together rules are soft preferences with a penalty.
            </p>
          </div>
        </div>

        <div className="split-layout">
          <div className="split-side">
            {guestsQuery.isLoading && <LoadingState label="Loading guests…" />}
            {guestsQuery.isError && (
              <ErrorState error={guestsQuery.error} title="Could not load guests" onRetry={() => guestsQuery.refetch()} />
            )}
            {guestsQuery.isSuccess && (
              <RuleForm guests={activeGuests} onSubmit={(values) => createRuleMutation.mutateAsync(values)} />
            )}
          </div>

          <div className="split-main">
            {rulesQuery.isLoading && <LoadingState label="Loading rules…" />}
            {rulesQuery.isError && (
              <ErrorState error={rulesQuery.error} title="Could not load rules" onRetry={() => rulesQuery.refetch()} />
            )}
            {rulesQuery.isSuccess && rules.length === 0 && (
              <EmptyState icon={Users} title="No rules yet">
                <p>Add the two uncles who must sit apart, or the cousins who should sit together.</p>
              </EmptyState>
            )}
            {rulesQuery.isSuccess && rules.length > 0 && (
              <div className="rule-list">
                {rules.map((rule) => {
                  const names = (rule.guestIds || []).map((id) => allGuestById.get(id)?.name || 'Unknown guest');
                  const isApart = rule.type === 'apart';
                  return (
                    <article key={rule._id} className={`rule-row ${isApart ? 'rule-apart' : 'rule-together'}`}>
                      <div className="rule-main">
                        <span className={`rule-type ${isApart ? 'apart' : 'together'}`}>
                          {isApart ? <ShieldAlert size={14} aria-hidden="true" /> : <Heart size={14} aria-hidden="true" />}
                          {isApart ? 'Must sit apart' : 'Should sit together'}
                        </span>
                        <p className="rule-names">{names.join(' · ')}</p>
                        <p className="rule-hint">
                          {isApart
                            ? 'Hard constraint — the solver will refuse to seat these guests at the same table.'
                            : 'Soft preference — breaking it adds a penalty and a plain-language explanation.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="button danger-ghost small"
                        onClick={() => handleDeleteRule(rule)}
                        disabled={deleteRuleMutation.isPending && deleteRuleMutation.variables?._id === rule._id}
                      >
                        <Trash2 size={14} aria-hidden="true" /> Delete
                      </button>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
