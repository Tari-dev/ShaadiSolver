'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Accessibility,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  LayoutGrid,
  Lock,
  Plus,
  Settings2,
  Trash2,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import { createGuest, deleteGuest, importGuests, listGuests } from '../api/guests';
import { listTables } from '../api/tables';
import { getErrorMessage } from '../api/client';
import { guestFormSchema } from '../lib/schemas';
import { AGE_LABELS, needsLabel } from '../lib/format';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews';
import { useToast } from '../components/Toast';

const NEW_HOUSEHOLD = '__new__';

const SAMPLE_CSV = `household,name,ageGroup,needs,rsvpStatus
Khan,Uncle Tariq,adult,,confirmed
Khan,Ayesha,adult,,confirmed
Malik,Senior Malik,senior,mobility,confirmed
Malik,Zoya Malik,child,,confirmed
Wheelchair Family,Ali,adult,wheelchair,confirmed
Raza,Bilal,adult,,pending`;

function AddGuestForm({ households, onSubmit }) {
  const [submitError, setSubmitError] = useState(null);
  const hasHouseholds = households.length > 0;
  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(guestFormSchema),
    defaultValues: {
      householdChoice: hasHouseholds ? households[0]._id : NEW_HOUSEHOLD,
      householdName: '',
      name: '',
      ageGroup: 'adult',
      needs: [],
      rsvpStatus: 'confirmed',
    },
  });

  const householdChoice = watch('householdChoice');
  const isNewHousehold = householdChoice === NEW_HOUSEHOLD;

  const submit = async (values) => {
    setSubmitError(null);
    const payload =
      values.householdChoice === NEW_HOUSEHOLD
        ? {
            householdName: values.householdName,
            rsvpStatus: values.rsvpStatus || 'confirmed',
            name: values.name,
            ageGroup: values.ageGroup,
            needs: values.needs,
          }
        : {
            householdId: values.householdChoice,
            name: values.name,
            ageGroup: values.ageGroup,
            needs: values.needs,
          };
    try {
      await onSubmit(payload);
      reset({
        householdChoice: values.householdChoice,
        householdName: values.householdChoice === NEW_HOUSEHOLD ? values.householdName : '',
        name: '',
        ageGroup: 'adult',
        needs: [],
        rsvpStatus: values.rsvpStatus || 'confirmed',
      });
    } catch (error) {
      setSubmitError(getErrorMessage(error));
    }
  };

  return (
    <form className="form-card" onSubmit={handleSubmit(submit)} noValidate>
      <div className="form-card-head">
        <h3>
          <UserPlus size={17} aria-hidden="true" /> Add a guest
        </h3>
      </div>
      <label className="field">
        <span>Household</span>
        <select {...register('householdChoice')} aria-invalid={Boolean(errors.householdChoice)}>
          {hasHouseholds &&
            households.map((household) => (
              <option key={household._id} value={household._id}>
                {household.name} ({household.rsvpStatus})
              </option>
            ))}
          <option value={NEW_HOUSEHOLD}>+ New household…</option>
        </select>
        {errors.householdChoice && <span className="field-error">{errors.householdChoice.message}</span>}
        <small className="hint">Households are kept together by the solver, and a family usually sits as one unit.</small>
      </label>

      {isNewHousehold && (
        <div className="form-row two">
          <label className="field">
            <span>New household name</span>
            <input
              type="text"
              placeholder="e.g. Malik Family"
              {...register('householdName')}
              aria-invalid={Boolean(errors.householdName)}
            />
            {errors.householdName && <span className="field-error">{errors.householdName.message}</span>}
          </label>
          <label className="field">
            <span>RSVP status</span>
            <select {...register('rsvpStatus')}>
              <option value="confirmed">Confirmed</option>
              <option value="pending">Pending — seat later</option>
              <option value="declined">Declined — do not seat</option>
            </select>
            <small className="hint">Pending households are skipped until you record their late RSVP.</small>
          </label>
        </div>
      )}

      <div className="form-row two">
        <label className="field">
          <span>Guest name</span>
          <input type="text" placeholder="e.g. Ayesha Khan" {...register('name')} aria-invalid={Boolean(errors.name)} />
          {errors.name && <span className="field-error">{errors.name.message}</span>}
        </label>
        <label className="field">
          <span>Age group</span>
          <select {...register('ageGroup')} aria-invalid={Boolean(errors.ageGroup)}>
            <option value="adult">Adult</option>
            <option value="child">Child — prefers warm tables</option>
            <option value="senior">Senior — strong preference for warm tables</option>
          </select>
          {errors.ageGroup && <span className="field-error">{errors.ageGroup.message}</span>}
        </label>
      </div>

      <fieldset className="needs-fieldset">
        <legend>Needs</legend>
        <div className="needs-options">
          <label className="check-row">
            <input type="checkbox" value="wheelchair" {...register('needs')} />
            <span>
              <Accessibility size={14} aria-hidden="true" /> Wheelchair user
              <small>Reserves 2 seat units and requires an accessible table.</small>
            </span>
          </label>
          <label className="check-row">
            <input type="checkbox" value="mobility" {...register('needs')} />
            <span>
              Mobility needs
              <small>Recorded for the planner; does not change seat units.</small>
            </span>
          </label>
        </div>
        {errors.needs && <span className="field-error">{errors.needs.message}</span>}
      </fieldset>

      {submitError && (
        <p className="form-error" role="alert">
          <AlertCircle size={15} aria-hidden="true" /> {submitError}
        </p>
      )}
      <div className="form-actions">
        <button type="submit" className="button primary" disabled={isSubmitting}>
          <Plus size={16} aria-hidden="true" /> {isSubmitting ? 'Adding guest…' : 'Add guest'}
        </button>
      </div>
    </form>
  );
}

function CsvImportPanel({ eventId, onImported }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [csv, setCsv] = useState('');
  const [report, setReport] = useState(null);
  const [localError, setLocalError] = useState(null);
  const fileInputRef = useRef(null);

  const importMutation = useMutation({
    mutationFn: (text) => importGuests(eventId, text),
    onSuccess: (result) => {
      setReport(result);
      setCsv('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      queryClient.invalidateQueries({ queryKey: ['guests', eventId] });
      queryClient.invalidateQueries({ queryKey: ['plan', eventId] });
      queryClient.invalidateQueries({ queryKey: ['rules', eventId] });
      onImported?.(result);
      toast.success(
        `Imported ${result.imported} guest${result.imported === 1 ? '' : 's'}${
          result.skipped > 0 ? `; ${result.skipped} row${result.skipped === 1 ? '' : 's'} skipped` : ''
        }.`,
      );
    },
    onError: (error) => {
      setReport(null);
      toast.error(getErrorMessage(error));
    },
  });

  const handleFile = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setCsv(text);
      setLocalError(null);
    } catch {
      setLocalError('Could not read that file. Try pasting the CSV text instead.');
    }
  };

  const handleImport = () => {
    setLocalError(null);
    setReport(null);
    if (!csv.trim()) {
      setLocalError('Paste CSV text or choose a CSV file to import.');
      return;
    }
    importMutation.mutate(csv);
  };

  return (
    <section className="section csv-section">
      <div className="section-head">
        <div>
          <h2>
            <FileSpreadsheet size={20} aria-hidden="true" /> Import guests from CSV
          </h2>
          <p>
            Valid rows are imported even if others fail. Each skipped row is reported with its line number. Columns are
            case-insensitive: <code>household, name, ageGroup, needs, rsvpStatus</code>.
          </p>
        </div>
      </div>

      <div className="csv-layout">
        <div className="form-card">
          <div className="csv-toolbar">
            <label className="button secondary small file-button">
              <Upload size={15} aria-hidden="true" /> Choose CSV file
              <input ref={fileInputRef} type="file" accept=".csv,text/csv,text/plain" onChange={handleFile} />
            </label>
            <button type="button" className="button ghost small" onClick={() => setCsv(SAMPLE_CSV)}>
              Fill with example
            </button>
          </div>
          <label className="field">
            <span>CSV text</span>
            <textarea
              rows={9}
              spellCheck="false"
              placeholder={SAMPLE_CSV}
              value={csv}
              onChange={(event) => setCsv(event.target.value)}
              className="csv-textarea"
            />
          </label>
          <p className="hint">
            <code>ageGroup</code>: child, adult, senior. <code>needs</code>: wheelchair and/or mobility, separated by{' '}
            <code>;</code>. <code>rsvpStatus</code>: confirmed (default), pending or declined. Existing households are
            matched by name, ignoring case.
          </p>
          {localError && (
            <p className="form-error" role="alert">
              <AlertCircle size={15} aria-hidden="true" /> {localError}
            </p>
          )}
          <div className="form-actions">
            <button type="button" className="button primary" onClick={handleImport} disabled={importMutation.isPending}>
              <Upload size={16} aria-hidden="true" /> {importMutation.isPending ? 'Importing…' : 'Import CSV'}
            </button>
          </div>
        </div>

        <div className="csv-report">
          {!report && !importMutation.isPending && (
            <div className="callout">
              <FileSpreadsheet size={18} aria-hidden="true" />
              <p>
                No import yet. Your report will show imported guests, skipped rows and every row-level error here.
              </p>
            </div>
          )}
          {report && (
            <div className="form-card report-card">
              <h3>
                <CheckCircle2 size={17} aria-hidden="true" /> Import report
              </h3>
              <div className="report-stats">
                <div>
                  <strong>{report.imported}</strong>
                  <span>imported</span>
                </div>
                <div>
                  <strong>{report.skipped}</strong>
                  <span>skipped</span>
                </div>
                <div>
                  <strong>{report.householdsCreated}</strong>
                  <span>new household{report.householdsCreated === 1 ? '' : 's'}</span>
                </div>
              </div>
              {report.errors.length > 0 ? (
                <div className="report-errors">
                  <h4>
                    <AlertTriangle size={15} aria-hidden="true" /> Rows that were skipped
                  </h4>
                  <div className="table-scroll">
                    <table className="report-table">
                      <thead>
                        <tr>
                          <th>Row</th>
                          <th>Guest</th>
                          <th>Reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.errors.map((error) => (
                          <tr key={`${error.row}-${error.name || error.message}`}>
                            <td>{error.row}</td>
                            <td>
                              {error.name || '—'}
                              {error.household ? <small> ({error.household})</small> : null}
                            </td>
                            <td>{error.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <p className="report-clean">
                  <CheckCircle2 size={15} aria-hidden="true" /> Every row was valid.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export default function Guests() {
  const { eventId } = useParams();
  const queryClient = useQueryClient();
  const toast = useToast();

  const guestsQuery = useQuery({ queryKey: ['guests', eventId], queryFn: () => listGuests(eventId) });
  const tablesQuery = useQuery({ queryKey: ['tables', eventId], queryFn: () => listTables(eventId) });

  const createGuestMutation = useMutation({
    mutationFn: (payload) => createGuest(eventId, payload),
    onSuccess: (guest) => {
      queryClient.invalidateQueries({ queryKey: ['guests', eventId] });
      queryClient.invalidateQueries({ queryKey: ['plan', eventId] });
      toast.success(`${guest.name} added to the guest list.`);
    },
  });

  const deleteGuestMutation = useMutation({
    mutationFn: (guest) => deleteGuest(guest._id),
    onSuccess: (_result, guest) => {
      queryClient.invalidateQueries({ queryKey: ['guests', eventId] });
      queryClient.invalidateQueries({ queryKey: ['plan', eventId] });
      queryClient.invalidateQueries({ queryKey: ['rules', eventId] });
      toast.success(`${guest.name} removed from the guest list.`);
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const data = guestsQuery.data;
  const households = useMemo(
    () => [...(data?.households || [])].sort((a, b) => a.name.localeCompare(b.name)),
    [data],
  );
  const tableNameById = useMemo(
    () => new Map((tablesQuery.data || []).map((table) => [table._id, table.name])),
    [tablesQuery.data],
  );

  const groups = useMemo(() => {
    if (!data) return [];
    const byHousehold = new Map();
    for (const household of households) {
      byHousehold.set(household._id, { household, guests: [] });
    }
    for (const guest of data.guests) {
      const group = byHousehold.get(String(guest.householdId));
      if (group) group.guests.push(guest);
    }
    return [...byHousehold.values()]
      .map((group) => ({
        ...group,
        guests: [...group.guests].sort((a, b) => a.name.localeCompare(b.name)),
        seatUnits: group.guests.reduce((total, guest) => total + (guest.seatUnits || 1), 0),
      }))
      .filter((group) => group.guests.length > 0);
  }, [data, households]);

  const stats = useMemo(() => {
    const guests = data?.guests || [];
    const statusById = new Map(households.map((household) => [household._id, household.rsvpStatus]));
    return {
      total: guests.length,
      confirmed: guests.filter((guest) => statusById.get(String(guest.householdId)) === 'confirmed').length,
      pending: guests.filter((guest) => statusById.get(String(guest.householdId)) === 'pending').length,
      declined: guests.filter((guest) => statusById.get(String(guest.householdId)) === 'declined').length,
      households: households.length,
    };
  }, [data, households]);

  const handleDeleteGuest = (guest) => {
    const ok = window.confirm(
      `Remove ${guest.name}? They will be removed from any rules that mention them and unseated if seated.`,
    );
    if (ok) deleteGuestMutation.mutate(guest);
  };

  return (
    <div className="page-stack">
      <div className="page-intro">
        <div>
          <h2 className="page-title">Guests</h2>
          <p className="page-subtitle">
            Add guests one at a time or import a CSV. Households keep families together; RSVP status decides who the
            solver seats.
          </p>
        </div>
        <div className="intro-actions">
          <Link href={`/events/${eventId}/setup`} className="button ghost">
            <Settings2 size={16} aria-hidden="true" /> Room setup
          </Link>
          <Link href={`/events/${eventId}/board`} className="button secondary">
            <LayoutGrid size={16} aria-hidden="true" /> Seating board
          </Link>
        </div>
      </div>

      {guestsQuery.isLoading && <LoadingState label="Loading guests…" />}
      {guestsQuery.isError && (
        <ErrorState error={guestsQuery.error} title="Could not load guests" onRetry={() => guestsQuery.refetch()} />
      )}

      {guestsQuery.isSuccess && (
        <>
          <div className="stat-strip">
            <div className="stat-tile">
              <span className="stat-label">Guests</span>
              <strong>{stats.total}</strong>
            </div>
            <div className="stat-tile">
              <span className="stat-label">Households</span>
              <strong>{stats.households}</strong>
            </div>
            <div className="stat-tile">
              <span className="stat-label">Confirmed</span>
              <strong>{stats.confirmed}</strong>
            </div>
            <div className="stat-tile">
              <span className="stat-label">Pending</span>
              <strong>{stats.pending}</strong>
            </div>
            <div className="stat-tile">
              <span className="stat-label">Declined</span>
              <strong>{stats.declined}</strong>
            </div>
          </div>

          <div className="split-layout">
            <div className="split-side">
              <AddGuestForm
                households={households}
                onSubmit={(payload) => createGuestMutation.mutateAsync(payload)}
              />
            </div>

            <div className="split-main">
              <section className="section flush">
                <div className="section-head">
                  <div>
                    <h2>
                      <Users size={20} aria-hidden="true" /> Guest list
                    </h2>
                    <p>Grouped by household. Pending households wait for a late RSVP before they are seated.</p>
                  </div>
                </div>

                {groups.length === 0 && (
                  <EmptyState icon={Users} title="No guests yet">
                    <p>Add a guest with the form or import a CSV file below. Then head to the seating board to solve.</p>
                  </EmptyState>
                )}

                <div className="household-list">
                  {groups.map(({ household, guests, seatUnits }) => {
                    const confirmed = household.rsvpStatus === 'confirmed';
                    return (
                      <article key={household._id} className="household-card">
                        <header className="household-head">
                          <div>
                            <h3>{household.name}</h3>
                            <p>
                              {guests.length} guest{guests.length === 1 ? '' : 's'} · {seatUnits} seat unit
                              {seatUnits === 1 ? '' : 's'}
                            </p>
                          </div>
                          <span className={`rsvp-badge rsvp-${household.rsvpStatus}`}>{household.rsvpStatus}</span>
                        </header>
                        <div className="household-members">
                          {guests.map((guest) => {
                            const seated = guest.tableId && confirmed;
                            return (
                              <div key={guest._id} className="guest-row">
                                <div className="guest-row-main">
                                  <div className="guest-row-name">
                                    <strong>{guest.name}</strong>
                                    <span className={`age-pill age-pill-${guest.ageGroup}`}>
                                      {AGE_LABELS[guest.ageGroup] || guest.ageGroup}
                                    </span>
                                    {guest.seatUnits === 2 && (
                                      <span className="need-pill">
                                        <Accessibility size={12} aria-hidden="true" /> 2 seat units
                                      </span>
                                    )}
                                    {needsLabel(guest.needs || []) && (
                                      <span className="need-pill subtle">{needsLabel(guest.needs || [])}</span>
                                    )}
                                    {guest.locked && (
                                      <span className="need-pill locked">
                                        <Lock size={11} aria-hidden="true" /> Locked
                                      </span>
                                    )}
                                  </div>
                                  <div className="guest-row-seat">
                                    {!confirmed ? (
                                      <span className="seat-tag pending">Not seated — {household.rsvpStatus}</span>
                                    ) : seated ? (
                                      <span className="seat-tag seated">
                                        {tableNameById.get(String(guest.tableId)) || 'Seated'}
                                      </span>
                                    ) : (
                                      <span className="seat-tag unseated">Unseated</span>
                                    )}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  className="icon-button danger"
                                  onClick={() => handleDeleteGuest(guest)}
                                  disabled={
                                    deleteGuestMutation.isPending && deleteGuestMutation.variables?._id === guest._id
                                  }
                                  aria-label={`Remove ${guest.name}`}
                                  title="Remove guest"
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            </div>
          </div>

          <CsvImportPanel eventId={eventId} />
        </>
      )}
    </div>
  );
}
