import { formatScore } from '../lib/format';

export default function ScoreBadge({ score = 0, violations = [], compact = false }) {
  const count = violations.length;
  const totalPenalty = violations.reduce((sum, item) => sum + (item.penalty || 0), 0);
  const tone = count === 0 ? 'good' : count <= 4 ? 'warn' : 'bad';
  const label = count === 0 ? 'All soft rules satisfied' : `${count} soft rule${count === 1 ? '' : 's'} unmet`;
  const title =
    count === 0
      ? 'No soft preferences are violated.'
      : violations.map((item) => `• ${item.message} (-${formatScore(item.penalty)})`).join('\n');

  return (
    <div className={`score-badge score-${tone} ${compact ? 'compact' : ''}`} title={title}>
      <span className="score-value">
        <span className="score-label">Score</span> {formatScore(score)}
      </span>
      <span className="score-sep" aria-hidden="true" />
      <span className="score-note">
        {label}
        {count > 0 ? ` · penalty ${formatScore(totalPenalty)}` : ''}
      </span>
    </div>
  );
}
