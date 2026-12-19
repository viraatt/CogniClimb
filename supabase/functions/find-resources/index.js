// find-resources — searches for verified free learning materials for a step
// using Gemini Google Search grounding, and caches them in path_steps.resources.

import { corsHeaders } from '../_shared/cors.js'
import { searchResources } from '../_shared/ai.js'
import { createAuthedClient } from '../_shared/supabase.js'

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const body = await req.json().catch(() => ({}))
    const pathId = String(body?.pathId ?? '').trim()
    const stepId = String(body?.stepId ?? '').trim()
    if (!pathId || !stepId) {
      return json({ error: 'pathId and stepId are required' }, 400)
    }

    const authed = createAuthedClient(req)
    const {
      data: { user },
      error: authError,
    } = await authed.auth.getUser()
    if (authError || !user) {
      return json({ error: 'Not authenticated. Please sign in.' }, 401)
    }

    const { data: step, error: stepError } = await authed
      .from('path_steps')
      .select(
        `id, resources,
         courses ( title, domain, difficulty, skills )`
      )
      .eq('id', stepId)
      .eq('path_id', pathId)
      .maybeSingle()

    if (stepError) throw stepError
    if (!step) return json({ error: 'Step not found' }, 404)

    // Return cached text recommendations if already fetched in current format
    if (Array.isArray(step.resources) && step.resources.length > 0 && step.resources[0]?.name) {
      return json({ resources: step.resources, cached: true })
    }

    const c = step.courses ?? {}
    const skills = (c.skills ?? []).slice(0, 4).join(', ')
    const searchPrompt = `Recommend the best free articles, blogs, YouTube videos/channels, and Reddit-recommended resources for learning: "${c.title}" (${c.difficulty ?? 'beginner'} level${skills ? `, topics: ${skills}` : ''}).
Include specific names and platforms (YouTube, Reddit subreddits/threads, Refactoring Guru, GeeksforGeeks, freeCodeCamp, MDN, official docs, etc.). Return names and platforms only — no URLs.`

    const resources = await searchResources(searchPrompt)

    if (resources.length > 0) {
      const { error: updateErr } = await authed
        .from('path_steps')
        .update({ resources })
        .eq('id', step.id)
      if (updateErr) throw updateErr
    }

    return json({ resources, cached: false })
  } catch (err) {
    console.error('find-resources failed:', err)
    return json({ error: err?.message ?? 'Failed to find resources' }, 500)
  }
})
