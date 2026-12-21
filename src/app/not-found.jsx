import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="container">
      <div className="state-view state-empty">
        <h3>Page not found</h3>
        <p>The page you asked for does not exist.</p>
        <Link href="/" className="button primary">
          Back to all events
        </Link>
      </div>
    </div>
  );
}
