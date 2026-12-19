// generate-path — learner profile/goal in -> persisted, ordered path.
//
// 1. Builds rich query from profile (goals, target_role, interests, experience) + message.
// 2. Performs vector similarity search over the 100-course catalog.
// 3. Applies similarity threshold and domain prioritization.
// 4. If similarity is low (< 0.42), invokes LLM synthesis fallback (Gemini/Grok)
//    to pick the most relevant catalog courses for the goal.
// 5. Passes seeds into prerequisite DAG (_shared/pathGraph.js) to guarantee prerequisite
//    correctness and milestone grouping.
// 6. Persists path + steps to Supabase.

import { corsHeaders } from '../_shared/cors.js'
import { embed, chat } from '../_shared/ai.js'
import { createAuthedClient } from '../_shared/supabase.js'
import {
  resolvePathOrder,
  groupIntoMilestones,
} from '../_shared/pathGraph.js'

const DEFAULT_MATCH_COUNT = 15
const MILESTONE_SIZE = 3
const SIMILARITY_THRESHOLD = 0.30

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

// Keyword-to-domain mapping for fast domain prioritization
const ROLE_DOMAIN_MAP = {
  'software development engineer': ['web-dev', 'databases', 'cloud', 'devops'],
  'software engineer': ['web-dev', 'databases', 'cloud', 'devops'],
  'software development': ['web-dev', 'databases', 'cloud', 'devops'],
  swe: ['web-dev', 'databases', 'cloud', 'devops'],
  developer: ['web-dev', 'databases'],
  programming: ['web-dev', 'databases'],
  game: ['game-dev', 'system-programming'],
  gaming: ['game-dev', 'system-programming'],
  unity: ['game-dev'],
  unreal: ['game-dev'],
  graphics: ['game-dev', 'system-programming'],
  shader: ['game-dev'],
  'data scientist': ['data-science', 'ai-engineering'],
  'machine learning': ['data-science', 'ai-engineering'],
  ai: ['ai-engineering', 'data-science'],
  nlp: ['data-science', 'ai-engineering'],
  'web developer': ['web-dev', 'databases'],
  frontend: ['web-dev', 'design'],
  backend: ['web-dev', 'databases', 'cloud'],
  fullstack: ['web-dev', 'databases', 'cloud'],
  'full-stack': ['web-dev', 'databases', 'cloud'],
  cloud: ['cloud', 'devops'],
  aws: ['cloud', 'devops'],
  devops: ['devops', 'cloud', 'system-programming'],
  sre: ['devops', 'cloud'],
  ios: ['mobile-dev'],
  android: ['mobile-dev'],
  mobile: ['mobile-dev'],
  flutter: ['mobile-dev'],
  security: ['cybersecurity', 'system-programming'],
  cyber: ['cybersecurity'],
  pentest: ['cybersecurity'],
  hacker: ['cybersecurity'],
  systems: ['system-programming', 'devops'],
  embedded: ['system-programming'],
  database: ['databases', 'backend-apis'],
  sql: ['databases'],
  blockchain: ['blockchain', 'web-dev'],
  crypto: ['blockchain', 'cybersecurity'],
  solidity: ['blockchain'],
  designer: ['design', 'web-dev'],
  ui: ['design', 'web-dev'],
  ux: ['design'],
}

function inferDomains(text = '') {
  const lower = text.toLowerCase()
  const found = new Set()
  for (const [kw, domains] of Object.entries(ROLE_DOMAIN_MAP)) {
    if (lower.includes(kw)) {
      for (const d of domains) found.add(d)
    }
  }
  return [...found]
}

const LEVELS = ['beginner', 'intermediate', 'advanced']
const RESOURCE_TYPES = ['course', 'project', 'assessment']
const ALLOWED_DOMAINS = new Set([
  'web-dev',
  'backend-dev',
  'data-science',
  'ai-engineering',
  'cloud',
  'devops',
  'cybersecurity',
  'system-programming',
  'databases',
  'mobile-dev',
  'game-dev',
  'design',
  'blockchain',
])

const SYNTHESIS_SCHEMA = {
  type: 'object',
  properties: {
    is_in_scope: {
      type: 'boolean',
      description: 'True ONLY if the goal is within software engineering, computer science, data/AI, cloud/DevOps, cybersecurity, blockchain, or UI/UX tech design. False for non-tech or regulated professions (medicine, law, aviation, etc.).',
    },
    out_of_scope_reason: {
      type: 'string',
      description: 'If is_in_scope is false, a clear 1-2 sentence explanation of why this platform cannot generate a roadmap for this goal (e.g. requires an accredited MBBS/MD degree and clinical licensure).',
    },
    selected_course_titles: {
      type: 'array',
      items: { type: 'string' },
      description: 'Exact titles of existing catalog courses to include in the roadmap.',
    },
    new_courses: {
      type: 'array',
      description: 'New courses to create and add to the catalog for essential topics/technologies missing from the candidate list.',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          domain: { type: 'string' },
          difficulty: { type: 'string', enum: LEVELS },
          duration_hours: { type: 'number' },
          skills: { type: 'array', items: { type: 'string' } },
          resource_type: { type: 'string', enum: RESOURCE_TYPES },
          prerequisite_titles: {
            type: 'array',
            items: { type: 'string' },
            description: 'Exact titles from selected_course_titles or new_courses that should be completed before this course.',
          },
        },
        required: ['title', 'description', 'domain', 'difficulty', 'duration_hours', 'skills'],
      },
    },
    rationale: {
      type: 'string',
      description: 'Brief 1-2 sentence explanation of the roadmap selection.',
    },
  },
  required: ['is_in_scope', 'selected_course_titles', 'new_courses'],
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const body = await req.json().catch(() => ({}))
    const message = String(body?.message ?? '').trim()
    const matchCount = Number(body?.matchCount) || DEFAULT_MATCH_COUNT

    const authed = createAuthedClient(req)
    const admin = createAuthedClient(req, { serviceRole: true })

    const { data: profile, error: profileError } = await authed
      .from('learner_profiles')
      .select('*')
      .maybeSingle()
    if (profileError) throw profileError
    if (!profile && !message) {
      return json({ error: 'No saved profile and no goal text provided' }, 400)
    }

    // Rich semantic query incorporating goals, target role, and interests
    const queryParts = [
      message,
      profile?.target_role ? `Target Role: ${profile.target_role}` : null,
      profile?.goals ? `Goal: ${profile.goals}` : null,
      profile?.interests?.length ? `Interests: ${profile.interests.join(', ')}` : null,
      profile?.experience_level ? `Experience Level: ${profile.experience_level}` : null,
    ].filter(Boolean)

    const queryText = queryParts.join('. ')
    const queryEmbedding = await embed(queryText)
    if (!Array.isArray(queryEmbedding)) throw new Error('No embedding returned')

    // Fetch candidate matches from vector similarity
    const { data: rawMatches, error: rpcError } = await authed.rpc('match_courses', {
      query_embedding: queryEmbedding,
      match_count: matchCount,
    })
    if (rpcError) throw new Error(`Similarity search failed: ${rpcError.message}`)

    // Fetch full catalog & edges for graph resolution
    const [catalogResult, edgesResult] = await Promise.all([
      admin.from('courses').select('id, title, description, domain, difficulty, duration_hours, skills, resource_type, deliverable, pass_criteria'),
      admin.from('prerequisites').select('course_id, prerequisite_course_id'),
    ])
    if (catalogResult.error) throw catalogResult.error
    if (edgesResult.error) throw edgesResult.error

    const catalog = catalogResult.data ?? []
    const edges = edgesResult.data ?? []
    const completedCourses = profile?.completed_courses ?? []

    const relevantDomains = inferDomains(queryText)

    // Prioritize vector matches by inferred domain, then similarity
    const prioritizedMatches = [...(rawMatches ?? [])]
      .filter((m) => {
        const isDomainMatch = relevantDomains.length > 0 && relevantDomains.includes(m.domain)
        return isDomainMatch || m.similarity >= SIMILARITY_THRESHOLD
      })
      .sort((a, b) => {
        const aDomain = relevantDomains.includes(a.domain) ? 1 : 0
        const bDomain = relevantDomains.includes(b.domain) ? 1 : 0
        if (aDomain !== bDomain) return bDomain - aDomain
        return b.similarity - a.similarity
      })

    const fallbackMatches = prioritizedMatches.length >= 3 ? prioritizedMatches : (rawMatches ?? [])

    // Build a focused candidate pool for LLM curation: top vector matches + domain catalog courses
    const candidateMap = new Map()
    for (const m of fallbackMatches) {
      const full = catalog.find((c) => c.id === m.id)
      if (full) candidateMap.set(full.id, full)
    }
    if (relevantDomains.length > 0) {
      for (const c of catalog) {
        if (relevantDomains.includes(c.domain) && !candidateMap.has(c.id)) {
          candidateMap.set(c.id, c)
        }
      }
    }
    const candidates = (candidateMap.size >= 6 ? [...candidateMap.values()] : catalog).slice(0, 35)

    let seedCourseIds = []

    const catalogSummary = candidates
      .map((c) => `- "${c.title}" (${c.domain}, ${c.difficulty}, ${c.resource_type ?? 'course'}): ${c.description}`)
      .join('\n')

    const synthesisPrompt = `The learner wants to achieve:
Stated Goal / Message: "${message || profile?.goals}"
Target Role: "${profile?.target_role || 'Not specified'}"
Experience Level: "${profile?.experience_level || 'beginner'}"
Interests: "${(profile?.interests || []).join(', ')}"

Here are the candidate courses currently in our catalog:
${catalogSummary}

Build a cohesive, step-by-step learning journey of 7 to 10 courses total:
0. SCOPE CHECK FIRST: CogniClimb ONLY supports technology & software careers (software engineering, web/mobile/game dev, data science, AI/ML, cloud/DevOps, cybersecurity, databases, blockchain, UI/UX design). If the learner's goal or target role is outside tech (such as medicine/doctor/MBBS/nursing, law, aviation, trades, etc.), set "is_in_scope" to false, leave "selected_course_titles" and "new_courses" empty, and explain why in "out_of_scope_reason" (noting formal degree/licensure requirements if applicable).
1. If in scope, set "is_in_scope" to true and reuse matching courses from the candidate list above in "selected_course_titles" (use EXACT titles).
2. If essential languages, frameworks, or topics for the learner's goal/target role are missing from the catalog (for example Java, Spring Boot, Rust, etc.), generate those missing courses in "new_courses" instead of forcing unrelated catalog courses.
3. For each course in "new_courses", list any "prerequisite_titles" using exact titles from "selected_course_titles" or "new_courses" so the DAG order is accurate.
4. Keep "new_courses" focused on what is actually missing and appropriate for the learner's experience level.
5. DISAMBIGUATION: If the goal/interests mention "low-level design", "low level system design", "LLD", "object-oriented design", or "design patterns" (without C/OS/kernel/hardware), focus ONLY on OOP, SOLID principles, Design Patterns, UML, Clean Architecture, and API/schema modeling — do NOT select C, OS internals, or Computer Architecture courses.`

    let outOfScopeError = null

    try {
      const synthesisResult = await chat({
        messages: [
          {
            role: 'system',
            content: 'You are an expert tech curriculum architect. Enforce the technology/software scope guardrail strictly; if in scope, reuse relevant catalog courses and synthesize missing ones.',
          },
          { role: 'user', content: synthesisPrompt },
        ],
        responseSchema: SYNTHESIS_SCHEMA,
        temperature: 0.2,
      })

      if (synthesisResult?.is_in_scope === false) {
        outOfScopeError =
          String(synthesisResult?.out_of_scope_reason ?? '').trim() ||
          'CogniClimb only generates learning paths for software engineering, data/AI, cloud, cybersecurity, and tech design roles. Goals requiring accredited degrees or professional licensure (such as medicine or law) are outside this platform.'
      } else {

      const titleToCourse = new Map(catalog.map((c) => [c.title.toLowerCase().trim(), c]))

      for (const title of synthesisResult?.selected_course_titles ?? []) {
        const match = titleToCourse.get(String(title).toLowerCase().trim())
        if (match && !seedCourseIds.includes(match.id)) {
          seedCourseIds.push(match.id)
        }
      }

      // Persist any newly synthesized courses into the catalog with embeddings
      const rawNewCourses = Array.isArray(synthesisResult?.new_courses)
        ? synthesisResult.new_courses.slice(0, 8)
        : []

      const createdPairs = []
      for (const nc of rawNewCourses) {
        const title = String(nc?.title ?? '').trim()
        const description = String(nc?.description ?? '').trim()
        if (!title || !description) continue

        const existing = titleToCourse.get(title.toLowerCase())
        if (existing) {
          if (!seedCourseIds.includes(existing.id)) seedCourseIds.push(existing.id)
          createdPairs.push({ spec: nc, course: existing })
          continue
        }

        const rawDomain = String(nc?.domain ?? 'web-dev').trim().toLowerCase()
        const domain = ALLOWED_DOMAINS.has(rawDomain) ? rawDomain : 'web-dev'
        const difficulty = LEVELS.includes(nc?.difficulty) ? nc.difficulty : 'beginner'
        const resourceType = RESOURCE_TYPES.includes(nc?.resource_type) ? nc.resource_type : 'course'
        const durationHours = Number(nc?.duration_hours) > 0 ? Number(nc.duration_hours) : 15
        const skills = Array.isArray(nc?.skills)
          ? nc.skills.map((s) => String(s).trim().toLowerCase()).filter(Boolean).slice(0, 8)
          : []

        let courseEmbedding = null
        try {
          const blob = [title, domain, difficulty, description, skills.join(', ')].filter(Boolean).join('\n')
          const vec = await embed(blob)
          if (Array.isArray(vec)) courseEmbedding = vec
        } catch (embErr) {
          console.warn(`[generate-path] Embedding failed for new course "${title}":`, embErr?.message)
        }

        const { data: inserted, error: insertErr } = await admin
          .from('courses')
          .insert({
            title,
            description,
            domain,
            difficulty,
            duration_hours: durationHours,
            skills,
            resource_type: resourceType,
            embedding: courseEmbedding,
          })
          .select('id, title, description, domain, difficulty, duration_hours, skills, resource_type, deliverable, pass_criteria')
          .single()

        if (insertErr) {
          console.error(`[generate-path] Failed to insert synthesized course "${title}":`, insertErr.message)
          continue
        }

        catalog.push(inserted)
        titleToCourse.set(title.toLowerCase(), inserted)
        if (!seedCourseIds.includes(inserted.id)) seedCourseIds.push(inserted.id)
        createdPairs.push({ spec: nc, course: inserted })
      }

      // Persist prerequisite edges for newly created courses
      const newEdges = []
      for (const { spec, course } of createdPairs) {
        const prereqTitles = Array.isArray(spec?.prerequisite_titles) ? spec.prerequisite_titles : []
        for (const pt of prereqTitles) {
          const pre = titleToCourse.get(String(pt).toLowerCase().trim())
          if (pre && pre.id !== course.id) {
            newEdges.push({ course_id: course.id, prerequisite_course_id: pre.id })
          }
        }
      }

      if (newEdges.length > 0) {
        const { error: edgeErr } = await admin
          .from('prerequisites')
          .upsert(newEdges, { onConflict: 'course_id,prerequisite_course_id', ignoreDuplicates: true })
        if (edgeErr) {
          console.error('[generate-path] Failed to insert synthesized prerequisite edges:', edgeErr.message)
        } else {
          edges.push(...newEdges)
        }
      }
      }
    } catch (synthErr) {
      console.error('[generate-path] AI curation failed, falling back to top vector matches:', synthErr)
    }

    if (outOfScopeError) {
      return json({ error: outOfScopeError }, 400)
    }

    // True fallback only if LLM curation failed or returned no valid catalog titles
    if (seedCourseIds.length === 0) {
      seedCourseIds = fallbackMatches.slice(0, 8).map((m) => m.id)
    }

    // Cap seed courses and guard against transitive prerequisite bloat
    seedCourseIds = seedCourseIds.slice(0, 10)
    let resolved = resolvePathOrder(catalog, seedCourseIds, edges, completedCourses)
    if (resolved.length > 14 && seedCourseIds.length > 7) {
      resolved = resolvePathOrder(catalog, seedCourseIds.slice(0, 7), edges, completedCourses)
    }

    // Milestone grouping (preserve prerequisite order)
    const orderedEntries = groupIntoMilestones(resolved, MILESTONE_SIZE, edges)

    const path = orderedEntries.map((entry, index) => ({
      course_id: entry.course.id,
      title: entry.course.title,
      description: entry.course.description,
      difficulty: entry.course.difficulty,
      duration_hours: entry.course.duration_hours,
      skills: entry.course.skills,
      resource_type: entry.course.resource_type ?? 'course',
      deliverable: entry.course.deliverable ?? null,
      pass_criteria: entry.course.pass_criteria ?? null,
      source: entry.source,
      order_index: index + 1,
      milestone_group: entry.milestone_group,
    }))

    // Persist learning_paths row + pending steps
    const {
      data: { user },
    } = await authed.auth.getUser()
    if (!user) throw new Error('Not authenticated')

    const pathTitle =
      String(profile?.target_role || profile?.goals || message || 'Learning Path')
        .trim()
        .slice(0, 120)

    const { data: pathRow, error: pathInsertError } = await authed
      .from('learning_paths')
      .insert({ user_id: user.id, title: pathTitle })
      .select('id, title')
      .single()
    if (pathInsertError) throw pathInsertError

    const { error: stepsError } = await authed.from('path_steps').insert(
      path.map((step) => ({
        path_id: pathRow.id,
        course_id: step.course_id,
        order_index: step.order_index,
        milestone_group: step.milestone_group,
        status: 'pending',
      }))
    )
    if (stepsError) throw stepsError

    // Enforce max 5 paths per user: evict oldest / least-recently-used paths beyond 5
    const { data: userPaths } = await authed
      .from('learning_paths')
      .select('id, generated_at')
      .eq('user_id', user.id)
      .order('generated_at', { ascending: false })

    if (Array.isArray(userPaths) && userPaths.length > 5) {
      const idsToDelete = userPaths.slice(5).map((p) => p.id)
      await authed.from('learning_paths').delete().in('id', idsToDelete)
    }

    return json({
      pathId: pathRow.id,
      title: pathRow.title,
      path,
      generated_at: new Date().toISOString(),
    })
  } catch (err) {
    console.error('generate-path failed:', err)
    return json({ error: err?.message ?? 'Path generation failed' }, 500)
  }
})