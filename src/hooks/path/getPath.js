import { supabase } from '@/lib/supabaseClient'

async function attachPrereqs(paths) {
  const allCourseIds = [
    ...new Set(
      paths.flatMap((p) => (p.steps ?? []).map((s) => s.course_id).filter(Boolean))
    ),
  ]

  const globalPrereqMap = {}
  if (allCourseIds.length > 0) {
    const { data: prereqs, error: prereqError } = await supabase
      .from('prerequisites')
      .select('course_id, prerequisite_course_id')
      .in('course_id', allCourseIds)

    if (!prereqError && prereqs) {
      for (const row of prereqs) {
        if (!globalPrereqMap[row.course_id]) globalPrereqMap[row.course_id] = []
        globalPrereqMap[row.course_id].push(row.prerequisite_course_id)
      }
    }
  }

  return paths.map((p) => {
    const prereqMap = {}
    for (const step of p.steps) {
      if (globalPrereqMap[step.course_id]) {
        prereqMap[step.course_id] = globalPrereqMap[step.course_id]
      }
    }
    return { ...p, prereqMap }
  })
}

/**
 * getPaths — fetches all of the user's saved learning paths (newest first),
 * each with ordered steps, course details, cached resources, and prereqMap.
 */
export async function getPaths() {
  const { data, error } = await supabase
    .from('learning_paths')
    .select(
      `id, title, generated_at,
       path_steps (
         id, course_id, order_index, milestone_group, status, rating, rationale_text, resources,
         courses ( * )
       )`
    )
    .order('generated_at', { ascending: false })

  if (error) throw new Error(error.message || 'Failed to load learning paths')
  if (!data || data.length === 0) return []

  const normalized = data.map((row) => ({
    id: row.id,
    title: row.title || null,
    generatedAt: row.generated_at,
    steps: (row.path_steps ?? []).slice().sort((a, b) => a.order_index - b.order_index),
  }))

  return attachPrereqs(normalized)
}

/**
 * getPath — fetches the user's latest learning path with its ordered steps
 * (and each step's course details + prerequisite map) via RLS-scoped queries.
 * Returns null when the user has no saved path yet.
 */
export async function getPath() {
  const { data, error } = await supabase
    .from('learning_paths')
    .select(
      `id, title, generated_at,
       path_steps (
         id, course_id, order_index, milestone_group, status, rating, rationale_text, resources,
         courses ( * )
       )`
    )
    .order('generated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) throw new Error(error.message || 'Failed to load learning path')
  if (!data) return null

  const [withPrereqs] = await attachPrereqs([
    {
      id: data.id,
      title: data.title || null,
      generatedAt: data.generated_at,
      steps: (data.path_steps ?? []).slice().sort((a, b) => a.order_index - b.order_index),
    },
  ])

  return withPrereqs
}
