import { useCallback, useEffect, useState } from 'react'
import { getPaths } from '@/hooks/path/getPath'
import { deletePath } from '@/hooks/path/deletePath'
import { explainSteps } from '@/hooks/path/explainSteps'
import { findResources } from '@/hooks/path/findResources'
import { updateStepProgress } from '@/hooks/progress/updateStepProgress'
import { regeneratePath } from '@/hooks/progress/regeneratePath'
import { cn } from '@/lib/utils'

const STATUS_STYLES = {
  pending: 'bg-muted text-muted-foreground',
  in_progress: 'bg-primary/10 text-primary border border-primary/20',
  complete: 'bg-primary text-primary-foreground',
}

/**
 * PathTimeline — timeline + milestone markers + explanation cards +
 * progress controls (including unmarking & prerequisite lock) + delete & re-sequence.
 */
export default function PathTimeline({ onChanged }) {
  // undefined = still loading; [] = loaded, no saved paths.
  const [paths, setPaths] = useState(undefined)
  const [selectedPathId, setSelectedPathId] = useState(null)
  const [failed, setFailed] = useState(false)
  const [rationales, setRationales] = useState({})
  const [explainState, setExplainState] = useState('idle') // idle|loading|error
  const [resourcesByStep, setResourcesByStep] = useState({})
  const [loadingResourceStepId, setLoadingResourceStepId] = useState(null)
  const [resourceErrorStepId, setResourceErrorStepId] = useState(null)
  const [busyStepId, setBusyStepId] = useState(null)
  const [resequencing, setResequencing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const path = paths?.find((p) => p.id === selectedPathId) ?? paths?.[0] ?? null

  const load = useCallback(async () => {
    try {
      const data = await getPaths()
      setPaths(data)
    } catch {
      setFailed(true)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    getPaths()
      .then((data) => {
        if (!cancelled) setPaths(data)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const loading = !failed && paths === undefined

  function handleExplain() {
    if (!path || explainState === 'loading') return
    setExplainState('loading')
    void explainSteps(path.id)
      .then((explanations) => {
        setRationales((prev) => ({ ...prev, ...explanations }))
        setExplainState('idle')
      })
      .catch(() => setExplainState('error'))
  }

  // 10.2 — persist status/rating, support unmarking, then fold skills into mastery (10.3).
  async function handleProgress(step, patch) {
    if (busyStepId) return
    setBusyStepId(step.id)
    try {
      await updateStepProgress({
        stepId: step.id,
        skills: step.courses?.skills ?? [],
        previousStatus: step.status,
        ...patch,
      })
      // Optimistic UI refresh from DB truth.
      await load()
      onChanged?.()
    } catch {
      /* surfaced via next render's DB state */
    } finally {
      setBusyStepId(null)
    }
  }

  // 10.3 — regenerate so remaining steps re-sequence around new mastery.
  async function handleResequence() {
    if (resequencing) return
    setResequencing(true)
    try {
      await regeneratePath()
      await load()
      onChanged?.()
    } catch {
      /* keep prior view on failure */
    } finally {
      setResequencing(false)
    }
  }

  async function handleFindResources(step) {
    if (!path || loadingResourceStepId) return
    setLoadingResourceStepId(step.id)
    setResourceErrorStepId(null)
    try {
      const items = await findResources(path.id, step.id)
      setResourcesByStep((prev) => ({ ...prev, [step.id]: items }))
    } catch {
      setResourceErrorStepId(step.id)
    } finally {
      setLoadingResourceStepId(null)
    }
  }

  // Delete path
  async function handleDelete() {
    if (!path?.id || deleting) return
    setDeleting(true)
    try {
      await deletePath(path.id)
      setPaths((prev) => (prev ?? []).filter((p) => p.id !== path.id))
      setSelectedPathId(null)
      setConfirmDelete(false)
      onChanged?.()
    } catch (err) {
      console.error('Delete failed:', err)
    } finally {
      setDeleting(false)
    }
  }

  if (loading) {
    return (
      <section className="rounded-lg border bg-background p-4 text-left text-sm text-muted-foreground">
        Loading your learning path…
      </section>
    )
  }

  if (failed) {
    return (
      <section className="rounded-lg border bg-destructive/10 p-4 text-left text-sm text-destructive">
        Could not load your learning path.
      </section>
    )
  }

  if (!path || path.steps.length === 0) {
    return (
      <section className="rounded-lg border bg-background p-6 text-center text-sm text-muted-foreground">
        <p className="font-medium text-foreground">No learning path active</p>
        <p className="mt-1">Describe what you want to learn above to generate your customized prerequisite roadmap.</p>
      </section>
    )
  }

  const stepByCourseId = new Map(path.steps.map((s) => [s.course_id, s]))

  // Group steps by milestone for the marker headers.
  const milestones = []
  for (const step of path.steps) {
    const last = milestones[milestones.length - 1]
    if (last && last.group === step.milestone_group) last.steps.push(step)
    else milestones.push({ group: step.milestone_group ?? 1, steps: [step] })
  }

  const activeTitle =
    path.title || path.steps?.[0]?.courses?.title || 'Your learning path'

  return (
    <section
      aria-label="Your learning path"
      className="rounded-lg border border-border/80 bg-card p-5 text-left shadow-xs"
    >
      <div className="mb-5 flex flex-col gap-3 border-b border-border/60 pb-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">
              {activeTitle}
            </h2>
            <p className="font-mono-meta text-xs text-muted-foreground mt-0.5">
              Prerequisite DAG roadmap · {path.steps.length} sequential courses
            </p>
          </div>
          {paths.length > 1 && (
            <select
              aria-label="Switch learning path"
              value={path.id}
              onChange={(e) => {
                setSelectedPathId(e.target.value)
                setConfirmDelete(false)
              }}
              className="max-w-56 truncate rounded-md border bg-background px-2.5 py-1.5 text-xs font-medium"
            >
              {paths.map((p, idx) => {
                const fallbackName =
                  p.steps?.[0]?.courses?.title ||
                  p.steps?.[0]?.courses?.domain ||
                  `Path ${paths.length - idx}`
                return (
                  <option key={p.id} value={p.id}>
                    {p.title || fallbackName} ({p.steps.length})
                  </option>
                )
              })}
            </select>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExplain}
            disabled={explainState === 'loading'}
            className="shrink-0 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-50"
          >
            {explainState === 'loading' ? 'Explaining…' : 'Why these picks?'}
          </button>

          <button
            type="button"
            onClick={handleResequence}
            disabled={resequencing}
            title="Regenerate the remaining path from your updated mastery"
            className="shrink-0 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-50"
          >
            {resequencing ? 'Re-sequencing…' : 'Re-sequence path'}
          </button>

          {confirmDelete ? (
            <div className="flex items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1 text-xs">
              <span className="text-destructive font-medium">Delete path?</span>
              <button
                type="button"
                disabled={deleting}
                onClick={handleDelete}
                className="rounded bg-destructive px-2 py-0.5 font-bold text-destructive-foreground hover:opacity-90 disabled:opacity-50"
              >
                {deleting ? 'Deleting…' : 'Yes'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="rounded border border-muted-foreground/30 px-2 py-0.5 text-muted-foreground hover:bg-background"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="shrink-0 rounded-md border border-destructive/30 px-3 py-1.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive/10"
            >
              Delete path
            </button>
          )}
        </div>
      </div>

      {explainState === 'error' && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          Could not generate explanations. Please try again.
        </p>
      )}

      <ol className="flex flex-col gap-6">
        {milestones.map((milestone, mIndex) => (
          <li key={milestone.group}>
            {/* Milestone marker (8.3) — Warm Print chapter header */}
            <div className="mb-3 flex items-center gap-2.5 border-b border-border/60 pb-2">
              <span className="font-mono-meta inline-flex size-6 items-center justify-center rounded-sm bg-primary text-xs font-semibold text-primary-foreground">
                {String(mIndex + 1).padStart(2, '0')}
              </span>
              <span className="font-display text-base font-semibold tracking-tight text-foreground">
                Chapter {mIndex + 1}
              </span>
            </div>

            <ol className="ml-3 flex flex-col gap-3 border-l pl-5">
              {milestone.steps.map((step) => {
                const prereqIds = path.prereqMap?.[step.course_id] ?? []
                const unmetPrereqs = prereqIds
                  .map((id) => stepByCourseId.get(id))
                  .filter(
                    (prereqStep) =>
                      prereqStep &&
                      prereqStep.order_index < step.order_index &&
                      prereqStep.status !== 'complete'
                  )
                // Prerequisite-DAG Unlock Rule (cycle-safe: only earlier steps can block):
                // Step is unlocked if it is already complete or all earlier in-path prerequisites are complete.
                const isUnlocked = step.status === 'complete' || unmetPrereqs.length === 0
                const stepResources = resourcesByStep[step.id] ?? step.resources ?? null

                return (
                  <li key={step.id} className="relative">
                    {/* Timeline node dot. */}
                    <span
                      aria-hidden="true"
                      className={cn(
                        'absolute -left-[27px] top-3 size-2.5 rounded-full transition-colors',
                        step.status === 'complete'
                          ? 'bg-primary ring-4 ring-primary/20'
                          : isUnlocked
                          ? 'bg-primary/50'
                          : 'bg-muted-foreground/30'
                      )}
                    />
                    <div
                      className={cn(
                        'rounded-lg p-3.5 transition-all',
                        step.status === 'complete'
                          ? 'bg-primary/5 border border-primary/20'
                          : isUnlocked
                          ? 'bg-muted/50 border border-border/50'
                          : 'bg-muted/20 border border-border/30 opacity-75'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-medium">
                            {step.order_index}. {step.courses?.title ?? 'Course'}
                          </h3>
                          {step.courses?.resource_type === 'project' ? (
                            <span className="inline-flex items-center gap-1 rounded bg-indigo-500/10 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-400 border border-indigo-500/20">
                              🔨 Project
                            </span>
                          ) : step.courses?.resource_type === 'assessment' ? (
                            <span className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400 border border-amber-500/20">
                              📝 Assessment
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground border border-border/40">
                              📚 Course
                            </span>
                          )}
                          {!isUnlocked && (
                            <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                              🔒 Locked
                            </span>
                          )}
                        </div>
                        <span
                          className={cn(
                            'shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium',
                            STATUS_STYLES[step.status] ?? STATUS_STYLES.pending
                          )}
                        >
                          {step.status === 'complete'
                            ? '✓ Complete'
                            : step.status?.replace('_', ' ') ?? 'pending'}
                        </span>
                      </div>

                      {step.courses?.description && (
                        <p className="mt-1 text-sm text-muted-foreground">
                          {step.courses.description}
                        </p>
                      )}

                      {step.courses?.deliverable && (
                        <p className="mt-1.5 rounded bg-muted/40 px-2 py-1 text-xs text-muted-foreground border border-border/30">
                          <span className="font-medium text-foreground">Deliverable: </span>
                          {step.courses.deliverable}
                        </p>
                      )}

                      {step.courses?.pass_criteria && (
                        <p className="mt-1.5 rounded bg-muted/40 px-2 py-1 text-xs text-muted-foreground border border-border/30">
                          <span className="font-medium text-foreground">Pass Criteria: </span>
                          {step.courses.pass_criteria}
                        </p>
                      )}

                      <div className="mt-2 flex flex-wrap gap-2 text-xs text-muted-foreground">
                        {step.courses?.difficulty && (
                          <span className="capitalize rounded bg-background px-1.5 py-0.5 border border-border/40">
                            {step.courses.difficulty}
                          </span>
                        )}
                        {step.courses?.duration_hours != null && (
                          <span className="rounded bg-background px-1.5 py-0.5 border border-border/40">
                            {step.courses.duration_hours}h
                          </span>
                        )}
                        {(step.courses?.skills ?? []).slice(0, 4).map((skill) => (
                          <span key={skill} className="rounded bg-background px-1.5 py-0.5 border border-border/40">
                            {skill}
                          </span>
                        ))}
                      </div>

                      {/* Grounded explanation card (9.2). */}
                      {(rationales[step.id] || step.rationale_text) && (
                        <p className="mt-3 rounded-md border-l-2 border-primary/40 bg-background/80 p-2.5 text-xs text-muted-foreground">
                          <span className="font-semibold text-foreground">Why this: </span>
                          {rationales[step.id] ?? step.rationale_text}
                        </p>
                      )}

                      {/* Free resources list / trigger */}
                      {Array.isArray(stepResources) && stepResources.length > 0 ? (
                        <div className="mt-3 rounded-md border border-border/50 bg-background/80 p-2.5 text-xs">
                          <p className="font-semibold text-foreground mb-1.5">Recommended free resources</p>
                          <ul className="flex flex-col gap-1.5">
                            {stepResources.map((res, rIdx) => (
                              <li key={rIdx} className="flex items-center justify-between gap-2 text-muted-foreground">
                                <span className="text-foreground">
                                  • {res.name || res.title}
                                </span>
                                <span className="shrink-0 text-[11px] text-muted-foreground">
                                  {[res.type, res.platform || res.source].filter(Boolean).join(' · ')}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : (
                        <div className="mt-2.5 flex items-center gap-2">
                          <button
                            type="button"
                            disabled={loadingResourceStepId === step.id}
                            onClick={() => handleFindResources(step)}
                            className="rounded border bg-background px-2.5 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors disabled:opacity-50"
                          >
                            {loadingResourceStepId === step.id
                              ? 'Searching free resources…'
                              : 'Find free resources'}
                          </button>
                          {resourceErrorStepId === step.id && (
                            <span className="text-[11px] text-destructive">
                              Could not load resources. Try again.
                            </span>
                          )}
                        </div>
                      )}

                      {/* Progress controls (10.2) + Lock notice & Unmark action */}
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border/40 pt-2.5 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          {!isUnlocked ? (
                            <span className="text-[11px] text-amber-500/90 font-medium">
                              Complete {unmetPrereqs.map((p) => `#${p.order_index} (${p.courses?.title ?? 'Prerequisite'})`).join(', ')} to unlock
                            </span>
                          ) : (
                            <>
                              {step.status !== 'in_progress' && step.status !== 'complete' && (
                                <button
                                  type="button"
                                  disabled={busyStepId === step.id}
                                  onClick={() => handleProgress(step, { status: 'in_progress' })}
                                  className="rounded border bg-background px-2.5 py-1 font-medium hover:bg-muted transition-colors disabled:opacity-50"
                                >
                                  Start
                                </button>
                              )}

                              {step.status === 'in_progress' && (
                                <button
                                  type="button"
                                  disabled={busyStepId === step.id}
                                  onClick={() => handleProgress(step, { status: 'pending' })}
                                  className="rounded border bg-background px-2.5 py-1 text-muted-foreground hover:bg-muted transition-colors disabled:opacity-50"
                                >
                                  Reset to pending
                                </button>
                              )}

                              {step.status !== 'complete' ? (
                                <button
                                  type="button"
                                  disabled={busyStepId === step.id}
                                  onClick={() =>
                                    handleProgress(step, {
                                      status: 'complete',
                                      rating: step.rating ?? null,
                                    })
                                  }
                                  className="rounded bg-primary px-3 py-1 font-medium text-primary-foreground hover:opacity-90 transition-opacity disabled:opacity-50"
                                >
                                  Mark complete
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busyStepId === step.id}
                                  onClick={() =>
                                    handleProgress(step, {
                                      status: 'pending',
                                      previousStatus: 'complete',
                                    })
                                  }
                                  className="rounded border border-destructive/30 px-2.5 py-1 font-medium text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50"
                                  title="Unmark course as complete and adjust mastery"
                                >
                                  Unmark / Incomplete
                                </button>
                              )}
                            </>
                          )}
                        </div>

                        {/* Star Rating */}
                        <div className="flex items-center gap-1">
                          <span className="text-muted-foreground text-[11px] mr-1">Rating:</span>
                          {[1, 2, 3, 4, 5].map((star) => (
                            <button
                              key={star}
                              type="button"
                              aria-label={`Rate ${star} of 5`}
                              disabled={busyStepId === step.id || !isUnlocked}
                              onClick={() => handleProgress(step, { rating: star })}
                              className={cn(
                                'text-sm transition-transform hover:scale-110',
                                (step.rating ?? 0) >= star
                                  ? 'text-amber-400'
                                  : 'text-muted-foreground/30 hover:text-muted-foreground',
                                (!isUnlocked || busyStepId === step.id) && 'opacity-40 pointer-events-none'
                              )}
                            >
                              ★
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ol>
          </li>
        ))}
      </ol>
    </section>
  )
}