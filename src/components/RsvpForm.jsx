import { useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, Plus, Trash2, UserPlus, X } from 'lucide-react';
import { rsvpNewSchema } from '../lib/schemas';
import { getErrorMessage } from '../api/client';

const EMPTY_GUEST = { name: '', ageGroup: 'adult', needs: [] };

export default function RsvpForm({ pendingHouseholds = [], onSubmit, onSuccess, onCancel }) {
  const [mode, setMode] = useState(pendingHouseholds.length > 0 ? 'pending' : 'new');
  const [submitError, setSubmitError] = useState(null);
  const [pendingId, setPendingId] = useState(pendingHouseholds[0]?._id || '');
  const [pendingSubmitting, setPendingSubmitting] = useState(false);

  const {
    register,
    handleSubmit,
    control,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(rsvpNewSchema),
    defaultValues: { householdName: '', guests: [{ ...EMPTY_GUEST }] },
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'guests' });

  const resetMessages = () => setSubmitError(null);

  const submitNew = async (values) => {
    resetMessages();
    try {
      const payload = {
        householdName: values.householdName,
        guests: values.guests.map((guest) => ({
          name: guest.name,
          ageGroup: guest.ageGroup,
          needs: Array.isArray(guest.needs) ? guest.needs : guest.needs ? [guest.needs] : [],
        })),
      };
      const result = await onSubmit(payload);
      reset({ householdName: '', guests: [{ ...EMPTY_GUEST }] });
      onSuccess?.(result, 'new');
    } catch (error) {
      setSubmitError(getErrorMessage(error));
    }
  };

  const submitPending = async (event) => {
    event.preventDefault();
    resetMessages();
    if (!pendingId) {
      setSubmitError('Choose a pending household to confirm.');
      return;
    }
    setPendingSubmitting(true);
    try {
      const result = await onSubmit({ householdId: pendingId });
      onSuccess?.(result, 'pending');
    } catch (error) {
      setSubmitError(getErrorMessage(error));
    } finally {
      setPendingSubmitting(false);
    }
  };

  return (
    <section className="rsvp-panel" aria-label="Late RSVP">
      <div className="rsvp-head">
        <div>
          <h3>
            <UserPlus size={18} aria-hidden="true" /> Late RSVP
          </h3>
          <p>The solver tries a direct placement first and only moves up to two unlocked households when necessary.</p>
        </div>
        {onCancel && (
          <button type="button" className="icon-button" onClick={onCancel} aria-label="Close late RSVP form">
            <X size={18} />
          </button>
        )}
      </div>

      <div className="segmented" role="tablist" aria-label="RSVP type">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'pending'}
          className={mode === 'pending' ? 'active' : ''}
          disabled={pendingHouseholds.length === 0}
          onClick={() => {
            setMode('pending');
            resetMessages();
          }}
        >
          Confirm a pending household
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'new'}
          className={mode === 'new' ? 'active' : ''}
          onClick={() => {
            setMode('new');
            resetMessages();
          }}
        >
          Add a brand-new household
        </button>
      </div>

      {mode === 'pending' ? (
        <form className="form-card" onSubmit={submitPending}>
          <label className="field">
            <span>Pending household</span>
            <select value={pendingId} onChange={(event) => setPendingId(event.target.value)}>
              {pendingHouseholds.map((household) => (
                <option key={household._id} value={household._id}>
                  {household.name} — {household.guestCount} guest{household.guestCount === 1 ? '' : 's'}, {household.seatUnits} seat unit{household.seatUnits === 1 ? '' : 's'}
                </option>
              ))}
            </select>
          </label>
          {pendingHouseholds.length === 0 && (
            <p className="hint">No pending households are waiting. Add the family as a new household instead.</p>
          )}
          {submitError && (
            <p className="form-error" role="alert">
              <AlertCircle size={15} aria-hidden="true" /> {submitError}
            </p>
          )}
          <div className="form-actions">
            <button type="submit" className="button primary" disabled={pendingSubmitting || pendingHouseholds.length === 0}>
              <UserPlus size={16} aria-hidden="true" /> {pendingSubmitting ? 'Placing household…' : 'Record RSVP & place'}
            </button>
            {onCancel && (
              <button type="button" className="button ghost" onClick={onCancel} disabled={pendingSubmitting}>
                Cancel
              </button>
            )}
          </div>
        </form>
      ) : (
        <form className="form-card" onSubmit={handleSubmit(submitNew)} noValidate>
          <label className="field">
            <span>Household name</span>
            <input type="text" placeholder="e.g. Malik Family" {...register('householdName')} aria-invalid={Boolean(errors.householdName)} />
            {errors.householdName && <span className="field-error">{errors.householdName.message}</span>}
          </label>

          <div className="rsvp-guests">
            <div className="rsvp-guests-head">
              <span>Guests in this household</span>
              <button type="button" className="button small secondary" onClick={() => append({ ...EMPTY_GUEST })}>
                <Plus size={14} aria-hidden="true" /> Add guest
              </button>
            </div>
            {fields.map((field, index) => (
              <div key={field.id} className="rsvp-guest-row">
                <label className="field grow">
                  <span className="sr-only">Guest name</span>
                  <input
                    type="text"
                    placeholder={`Guest ${index + 1} name`}
                    {...register(`guests.${index}.name`)}
                    aria-invalid={Boolean(errors.guests?.[index]?.name)}
                  />
                  {errors.guests?.[index]?.name && (
                    <span className="field-error">{errors.guests[index].name.message}</span>
                  )}
                </label>
                <label className="field compact">
                  <span className="sr-only">Age group</span>
                  <select {...register(`guests.${index}.ageGroup`)}>
                    <option value="adult">Adult</option>
                    <option value="child">Child</option>
                    <option value="senior">Senior</option>
                  </select>
                </label>
                <div className="rsvp-needs">
                  <label className="check-inline">
                    <input type="checkbox" value="wheelchair" {...register(`guests.${index}.needs`)} />
                    <span>Wheelchair</span>
                  </label>
                  <label className="check-inline">
                    <input type="checkbox" value="mobility" {...register(`guests.${index}.needs`)} />
                    <span>Mobility</span>
                  </label>
                </div>
                <button
                  type="button"
                  className="icon-button danger"
                  onClick={() => remove(index)}
                  disabled={fields.length === 1}
                  aria-label={`Remove guest ${index + 1}`}
                  title={fields.length === 1 ? 'A household needs at least one guest' : 'Remove guest'}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
            {errors.guests?.message && <span className="field-error">{errors.guests.message}</span>}
          </div>

          {submitError && (
            <p className="form-error" role="alert">
              <AlertCircle size={15} aria-hidden="true" /> {submitError}
            </p>
          )}

          <div className="form-actions">
            <button type="submit" className="button primary" disabled={isSubmitting}>
              <UserPlus size={16} aria-hidden="true" /> {isSubmitting ? 'Finding seats…' : 'Record RSVP & place'}
            </button>
            {onCancel && (
              <button type="button" className="button ghost" onClick={onCancel} disabled={isSubmitting}>
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
