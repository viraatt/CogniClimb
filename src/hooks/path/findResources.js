import { supabase } from '@/lib/supabaseClient'

/**
 * findResources — fetches (and caches) free web learning resources for a
 * specific path step via the `find-resources` Edge Function.
 */
export async function findResources(pathId, stepId) {
  const { data, error } = await supabase.functions.invoke('find-resources', {
    body: { pathId, stepId },
  })

  if (error) {
    let detail = error.message
    try {
      if (error.context && typeof error.context.json === 'function') {
        const body = await error.context.json()
        if (body?.error) detail = body.error
      }
    } catch {
      /* ignore */
    }
    throw new Error(detail || 'Failed to find free resources')
  }

  if (data?.error) throw new Error(data.error)
  return Array.isArray(data?.resources) ? data.resources : []
}
