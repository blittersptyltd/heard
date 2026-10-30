/** The small "AI" tag used beside AI persona and agent names in Messages. */
export function AiTag({ testId = 'conversation-agent' }: { testId?: string }) {
  return (
    <span
      data-testid={testId}
      className="shrink-0 rounded-full bg-violet-100 px-1.5 text-[0.7rem] font-medium text-violet-900 dark:bg-violet-900 dark:text-violet-100"
    >
      AI
    </span>
  )
}
