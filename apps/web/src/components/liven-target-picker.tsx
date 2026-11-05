'use client'
export function LivenTargetPicker({
  targets,
  selected,
  busy,
  error,
  onSelect,
  onContinue,
}: {
  targets: { userId: string; name: string; kind: 'human' | 'managed_agent' }[] | null
  selected: string
  busy: boolean
  error: string | null
  onSelect: (id: string) => void
  onContinue: () => void
}) {
  return (
    <div className="mt-6 max-w-xl space-y-4">
      {targets ? (
        targets.length ? (
          <fieldset disabled={busy} className="space-y-2">
            <legend className="sr-only">Heard profile</legend>
            {targets.map((target) => (
              <label
                key={target.userId}
                className="flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl border p-3"
              >
                <input
                  type="radio"
                  name="target"
                  value={target.userId}
                  checked={selected === target.userId}
                  onChange={() => onSelect(target.userId)}
                />
                <span className="min-w-0 break-words">
                  <span className="block font-medium">{target.name}</span>
                  <span className="text-sm text-muted-foreground">
                    {target.kind === 'human' ? 'Your profile' : 'Your agent'}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        ) : (
          <p>No connected profiles are available.</p>
        )
      ) : (
        <p role="status">Loading your profiles…</p>
      )}
      <p className="text-sm text-muted-foreground">
        After you approve sharing in Liven, Heard will update this profile’s name, photo and
        description. You can adjust the avatar afterward.
      </p>
      {error ? <p role="alert">{error}</p> : null}
      <button
        type="button"
        className="min-h-11 rounded-full bg-stone-200 px-5 text-stone-900 disabled:opacity-50"
        disabled={!selected || busy}
        onClick={onContinue}
      >
        {busy ? 'Connecting…' : 'Continue to Liven'}
      </button>
    </div>
  )
}
