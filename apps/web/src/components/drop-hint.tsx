/** Overlay shown while files are dragged over a composer; also announced to screen readers. */
export function DropHint({ active, label }: { active: boolean; label: string }) {
  return (
    <>
      {active ? (
        <div data-testid="drop-hint" aria-hidden="true" className="drop-hint">
          {label}
        </div>
      ) : null}
      <span className="sr-only" role="status" aria-live="polite">
        {active ? label : ''}
      </span>
    </>
  )
}
