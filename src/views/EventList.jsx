'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  ArrowRight,
  CalendarDays,
  LayoutGrid,
  Plus,
  Settings2,
  Sparkles,
  Users,
} from 'lucide-react';
import { createEvent, listEvents } from '../api/events';
import { getErrorMessage } from '../api/client';
import { eventSchema } from '../lib/schemas';
import { formatDate } from '../lib/format';
import { HOW_IT_WORKS } from '../components/Layout';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews';
import { useToast } from '../components/Toast';

export default function EventList() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const toast = useToast();
  const eventsQuery = useQuery({ queryKey: ['events'], queryFn: listEvents });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(eventSchema),
    defaultValues: { name: '', date: '' },
  });

  const createMutation = useMutation({
    mutationFn: createEvent,
    onSuccess: (event) => {
      queryClient.invalidateQueries({ queryKey: ['events'] });
      toast.success(`“${event.name}” is ready. Add tables and guests next.`);
      reset();
      router.push(`/events/${event._id}/setup`);
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const onSubmit = (values) => createMutation.mutate(values);
  const events = eventsQuery.data || [];

  return (
    <div className="container">
      <section className="hero">
        <div className="hero-copy">
          <span className="eyebrow">
            <Sparkles size={14} aria-hidden="true" /> Wedding seating, explained
          </span>
          <h1>
            Seat every guest thoughtfully.
            <br />
            <span className="hero-accent">Know exactly why.</span>
          </h1>
          <p>
            A seating planner for big weddings. Put 400 guests around the room automatically, see a plain-language
            reason for every compromise, drag guests yourself, and place a late RSVP with as few moves as possible.
          </p>
          <div className="hero-points">
            <span>Hard rules are never broken</span>
            <span>Wheelchair users reserve two seats</span>
            <span>Every soft rule has a reason</span>
          </div>
        </div>

        <form className="form-card hero-form" onSubmit={handleSubmit(onSubmit)} noValidate>
          <h2>Start a new event</h2>
          <p className="form-intro">Name the wedding and pick the date. You can add tables, guests and rules next.</p>
          <label className="field">
            <span>Event name</span>
            <input
              type="text"
              placeholder="e.g. Tariq & Zara Shaadi"
              {...register('name')}
              aria-invalid={Boolean(errors.name)}
            />
            {errors.name && <span className="field-error">{errors.name.message}</span>}
          </label>
          <label className="field">
            <span>Event date</span>
            <input type="date" {...register('date')} aria-invalid={Boolean(errors.date)} />
            {errors.date && <span className="field-error">{errors.date.message}</span>}
          </label>
          <button type="submit" className="button primary wide" disabled={createMutation.isPending}>
            <Plus size={17} aria-hidden="true" />
            {createMutation.isPending ? 'Creating event…' : 'Create event'}
          </button>
        </form>
      </section>

      <section className="section">
        <div className="section-head">
          <div>
            <h2>Your events</h2>
            <p>Open an event to set up the room, manage guests or solve the seating.</p>
          </div>
        </div>

        {eventsQuery.isLoading && <LoadingState label="Loading events…" />}
        {eventsQuery.isError && (
          <ErrorState error={eventsQuery.error} title="Could not load events" onRetry={() => eventsQuery.refetch()} />
        )}
        {eventsQuery.isSuccess && events.length === 0 && (
          <EmptyState icon={CalendarDays} title="No events yet">
            <p>Create your first event above, then add tables and guests to see the solver at work.</p>
          </EmptyState>
        )}
        {eventsQuery.isSuccess && events.length > 0 && (
          <div className="event-grid">
            {events.map((event) => (
              <article key={event._id} className="event-card">
                <div className="event-card-top">
                  <span className="event-card-icon" aria-hidden="true">
                    <CalendarDays size={20} />
                  </span>
                  <div>
                    <h3>{event.name}</h3>
                    <p className="event-date">{formatDate(event.date)}</p>
                  </div>
                </div>
                <div className="event-card-actions">
                  <Link href={`/events/${event._id}/board`} className="button primary small">
                    <LayoutGrid size={15} aria-hidden="true" /> Open board
                    <ArrowRight size={14} aria-hidden="true" />
                  </Link>
                  <Link href={`/events/${event._id}/setup`} className="button ghost small">
                    <Settings2 size={15} aria-hidden="true" /> Setup
                  </Link>
                  <Link href={`/events/${event._id}/guests`} className="button ghost small">
                    <Users size={15} aria-hidden="true" /> Guests
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="section how-section">
        <div className="section-head">
          <div>
            <h2>How the planner thinks</h2>
            <p>Four steps from an empty room to a defensible seating plan.</p>
          </div>
        </div>
        <div className="how-grid">
          {HOW_IT_WORKS.map((step) => {
            const Icon = step.icon;
            return (
              <article key={step.title} className="how-card">
                <span className="how-icon" aria-hidden="true">
                  <Icon size={20} />
                </span>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
