import { redirect } from 'next/navigation';

export default async function EventIndexPage({ params }) {
  const { eventId } = await params;
  redirect(`/events/${eventId}/board`);
}
