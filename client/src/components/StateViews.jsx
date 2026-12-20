import { AlertTriangle, Inbox, Loader2, RefreshCw } from 'lucide-react';
import { getErrorMessage } from '../api/client';

export function LoadingState({ label = 'Loading…' }) {
  return (
    <div className="state-view" role="status">
      <Loader2 className="spin" size={26} aria-hidden="true" />
      <p>{label}</p>
    </div>
  );
}

export function ErrorState({ error, title = 'Something went wrong', onRetry }) {
  return (
    <div className="state-view state-error" role="alert">
      <AlertTriangle size={26} aria-hidden="true" />
      <h3>{title}</h3>
      <p>{getErrorMessage(error)}</p>
      {onRetry && (
        <button type="button" className="button secondary" onClick={onRetry}>
          <RefreshCw size={15} /> Try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, children, action }) {
  return (
    <div className="state-view state-empty">
      <Icon size={28} aria-hidden="true" />
      <h3>{title}</h3>
      {children && <div className="state-copy">{children}</div>}
      {action && <div className="state-action">{action}</div>}
    </div>
  );
}
