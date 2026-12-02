import React from 'react';

/**
 * A quiet, collapsible account of what the local agent actually did. It is
 * closed by default so it never competes with the writing it is describing.
 */
export default function AgentTrace({
  steps = [],
  note = '',
  summary = 'How the companion checked this',
  testId = 'agent-trace-toggle'
}) {
  const items = (steps || []).filter((step) => step && step.label);
  if (!items.length && !note) return null;
  return (
    <details className="agent-trace">
      <summary className="agent-trace-toggle" data-testid={testId}>
        {summary}
      </summary>
      <div className="agent-trace-body" data-testid="agent-trace-body">
        {items.length ? (
          <ol className="agent-trace-steps">
            {items.map((step, index) => (
              <li key={`${step.label}-${index}`}>
                <span className="agent-trace-dot" aria-hidden="true" />
                <span className="agent-trace-text">
                  <strong>{step.label}</strong>
                  {step.detail ? <span>{step.detail}</span> : null}
                </span>
              </li>
            ))}
          </ol>
        ) : null}
        {note ? <p className="agent-trace-note">{note}</p> : null}
      </div>
    </details>
  );
}
