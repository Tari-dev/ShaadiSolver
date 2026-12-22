import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, Plus, Users } from 'lucide-react';
import { ruleFormSchema } from '../lib/schemas';
import { getErrorMessage } from '../api/client';

const TYPE_COPY = {
  apart: 'Hard rule: these guests may never share a table. The solver will treat it as a constraint.',
  together: 'Soft rule: the solver tries to keep them together, but may split them with an explanation and a penalty.',
};

export default function RuleForm({ guests, onSubmit, onCancel }) {
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(ruleFormSchema),
    defaultValues: { type: 'apart', guestIds: [] },
  });

  const type = watch('type');
  const selectedIds = watch('guestIds');

  const grouped = useMemo(() => {
    const byHousehold = new Map();
    for (const guest of guests) {
      const key = guest.householdId || 'unknown';
      if (!byHousehold.has(key)) {
        byHousehold.set(key, { id: key, name: guest.householdName || 'Household', members: [] });
      }
      byHousehold.get(key).members.push(guest);
    }
    return [...byHousehold.values()];
  }, [guests]);

  useEffect(() => {
    if (type === 'together' && selectedIds?.includes('__none__')) {
      reset({ type, guestIds: [] });
    }
  }, [type, selectedIds, reset]);

  const submit = async (values) => {
    setSubmitError(null);
    try {
      await onSubmit(values);
      reset({ type: 'apart', guestIds: [] });
    } catch (error) {
      setSubmitError(getErrorMessage(error));
    }
  };

  if (!guests || guests.length === 0) {
    return (
      <div className="callout">
        <Users size={18} aria-hidden="true" />
        <p>Add at least two confirmed guests before creating a rule. Pending guests are included once they RSVP.</p>
      </div>
    );
  }

  const selectedSet = new Set(Array.isArray(selectedIds) ? selectedIds : selectedIds ? [selectedIds] : []);

  return (
    <form className="form-card" onSubmit={handleSubmit(submit)} noValidate>
      <div className="form-row">
        <label className="field">
          <span>Rule type</span>
          <select {...register('type')} aria-invalid={Boolean(errors.type)}>
            <option value="apart">Must sit apart (hard constraint)</option>
            <option value="together">Should sit together (soft preference)</option>
          </select>
          <small className="hint">{TYPE_COPY[type]}</small>
          {errors.type && <span className="field-error">{errors.type.message}</span>}
        </label>
      </div>

      <fieldset className="guest-picker">
        <legend>
          Choose at least two guests <span className="count-pill">{selectedSet.size} selected</span>
        </legend>
        {errors.guestIds && <span className="field-error">{errors.guestIds.message}</span>}
        <div className="guest-picker-grid">
          {grouped.map((household) => (
            <div key={household.id} className="picker-household">
              <p className="picker-household-name">{household.name}</p>
              {household.members.map((guest) => {
                const id = guest._id || guest.id;
                return (
                  <label key={id} className="check-row">
                    <input type="checkbox" value={id} {...register('guestIds')} />
                    <span>
                      {guest.name}
                      <small>
                        {guest.ageGroup}
                        {guest.needs?.includes('wheelchair') ? ' · wheelchair (2 seats)' : ''}
                      </small>
                    </span>
                  </label>
                );
              })}
            </div>
          ))}
        </div>
      </fieldset>

      {submitError && (
        <p className="form-error" role="alert">
          <AlertCircle size={15} aria-hidden="true" /> {submitError}
        </p>
      )}

      <div className="form-actions">
        <button type="submit" className="button primary" disabled={isSubmitting}>
          <Plus size={16} aria-hidden="true" /> {isSubmitting ? 'Adding rule…' : 'Add rule'}
        </button>
        {onCancel && (
          <button type="button" className="button ghost" onClick={onCancel} disabled={isSubmitting}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
