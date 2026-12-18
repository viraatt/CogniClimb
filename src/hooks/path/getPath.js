import { supabase } from '@/lib/supabaseClient'

/**
 * getPath — fetches the user's latest learning path with its ordered steps
 * (and each step's course details) via RLS-scoped queries.
 * Returns null when the user has no saved path yet.
 */
export async function getPath() {
  const { data, error } = await supabase
    .from('learning_paths')
    .select(
      `id, generated_at,
       path_steps (
         id, course_id, order_index, milestone_group, status, rating, rationale_text,
         courses ( * )
       )`
    )
    .order('generated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) throw new Error(error.message || 'Failed to load learning path')
  if (!data) return null

  const steps = (data.path_steps ?? [])
    .slice()
    .sort((a, b) => a.order_index - b.order_index)

  const courseIds = [...new Set(steps.map((s) => s.course_id).filter(Boolean))]
  const prereqMap = {}

  if (courseIds.length > 0) {
    const { data: prereqs, error: prereqError } = await supabase
      .from('prerequisites')
      .select('course_id, prerequisite_course_id')
      .in('course_id', courseIds)

    if (!prereqError && prereqs) {
      for (const row of prereqs) {
        if (!prereqMap[row.course_id]) prereqMap[row.course_id] = []
        prereqMap[row.course_id].push(row.prerequisite_course_id)
      }
    }
  }

  return { id: data.id, generatedAt: data.generated_at, steps, prereqMap }
}