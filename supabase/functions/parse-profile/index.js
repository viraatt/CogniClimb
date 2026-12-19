// parse-profile — Chat -> structured learner profile (Phase 4.1) + persist (4.2).
//
// 1. Calls Gemini (via _shared/ai.js) to parse the intake into structured JSON.
// 2. Maps completed_course TITLES to course UUIDs (catalog lookup).
// 3. Upserts into learner_profiles scoped to the caller's auth.uid() (RLS).

import { corsHeaders } from '../_shared/cors.js'
import { chat } from '../_shared/ai.js'
import { createAuthedClient } from '../_shared/supabase.js'

const LEVELS = ['beginner', 'intermediate', 'advanced']

const PROFILE_SCHEMA = {
  type: 'object',
  properties: {
    is_in_scope: {
      type: 'boolean',
      description: 'True ONLY if the goal is within technology/software careers (software engineering, web/mobile/game dev, data science, AI/ML, cloud/DevOps, cybersecurity, databases, blockchain, UI/UX design). False for non-tech or regulated professions (medicine/MBBS, law, aviation, etc.).',
    },
    out_of_scope_reason: {
      type: 'string',
      description: 'If is_in_scope is false, a concise 1-2 sentence explanation of why this platform cannot generate a roadmap for this goal.',
    },
    needs_clarification: {
      type: 'boolean',
      description: 'True ONLY if the goal is genuinely ambiguous between two distinct tech tracks (e.g. "low level system design" could mean OOP/Design Patterns vs C/OS; "architect" could mean Cloud vs Software; "learn coding" has no direction). False if the goal is clear enough to build a path.',
    },
    clarifying_question: {
      type: 'string',
      description: 'If needs_clarification is true, one short question offering 2 concrete options to confirm the track before generating.',
    },
    goals: { type: 'string' },
    experience_level: { type: 'string', enum: LEVELS },
    interests: { type: 'array', items: { type: 'string' } },
    completed_courses: { type: 'array', items: { type: 'string' } },
    target_role: { type: 'string' },
  },
  required: ['is_in_scope', 'goals', 'experience_level', 'interests', 'completed_courses'],
}

const SYSTEM_PROMPT = `You extract a learner profile from free-text intake. Return ONLY a JSON object with these keys:
- is_in_scope: boolean — true ONLY for technology/software careers (software engineering, web/mobile/game dev, data/AI, cloud/DevOps, cybersecurity, databases, blockchain, UI/UX design). Set to false for non-tech or regulated professions (e.g. medicine/doctor/MBBS, law, aviation, etc.).
- out_of_scope_reason: string — if is_in_scope is false, explain why (e.g. formal medical degree/licensure required); otherwise empty string.
- needs_clarification: boolean — set to false whenever the learner's goal is clear enough to build a path. Set to true ONLY when the input is genuinely ambiguous between distinct tech tracks (e.g. "low level system design" without specifying OOP/Design Patterns vs C/OS/hardware, or "learn coding" with no direction).
- clarifying_question: string — if needs_clarification is true, ask ONE concise question with 2 concrete options; otherwise empty string.
- goals: string — the learner's primary learning objective
- experience_level: one of "beginner", "intermediate", "advanced"
- interests: array of topic/skill strings the learner mentioned or implied
- completed_courses: array of course/skill names the learner said they already know
- target_role: string — the job role they want, or empty string if unknown
Disambiguation: In software engineering, "low level system design" / "low-level design" / "LLD" means Object-Oriented Design, SOLID principles, Design Patterns, and class/API modeling (target_role: "Software Engineer"), NOT C/OS/kernel/hardware systems programming unless they explicitly mention C, OS, kernel, embedded, or hardware.
Do not invent facts. If something is not mentioned, use a sensible default (beginner, empty array).`

function validateProfile(value) {
  if (!value || typeof value !== 'object') {
    throw new Error('Profile parse returned a non-object')
  }
  if (typeof value.goals !== 'string') throw new Error('Missing goals')
  if (!LEVELS.includes(value.experience_level)) {
    throw new Error(`Invalid experience_level: ${value.experience_level}`)
  }
  if (!Array.isArray(value.interests)) throw new Error('interests must be an array')
  if (!Array.isArray(value.completed_courses)) {
    throw new Error('completed_courses must be an array')
  }
  if (typeof value.target_role !== 'string') value.target_role = ''
  return value
}

/**
 * Map completed-course TITLES to course UUIDs via the seeded catalog.
 * Uses the service-role client (catalog is public, non-RLS data); unknown
 * titles are dropped rather than failing the whole profile write.
 */
async function mapCourseTitlesToIds(supabase, titles) {
  if (!Array.isArray(titles) || titles.length === 0) return []
  const { data: courses, error } = await supabase
    .from('courses')
    .select('id, title, skills')
  if (error || !courses) return []

  const normalized = titles.map((t) => String(t).toLowerCase().trim())
  const matchedIds = new Set()

  for (const course of courses) {
    const courseTitle = course.title.toLowerCase()
    const courseSkills = (course.skills || []).map((s) => String(s).toLowerCase())

    for (const token of normalized) {
      if (
        courseTitle === token ||
        courseTitle.includes(token) ||
        token.includes(courseTitle) ||
        courseSkills.includes(token)
      ) {
        matchedIds.add(course.id)
        break
      }
    }
  }

  return [...matchedIds]
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const body = await req.json().catch(() => ({}))
    const rawMessage = String(body?.message ?? '')
      .replace(/[\u0000-\u001F\u007F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()

    if (!rawMessage) return json({ error: 'Message is required' }, 400)
    if (rawMessage.length < 4) {
      return json({ error: 'Please describe your learning goal in a bit more detail.' }, 400)
    }
    if (rawMessage.length > 600) {
      return json({ error: 'Please keep your goal under 600 characters.' }, 400)
    }
    if (!/[a-zA-Z]{2,}/.test(rawMessage)) {
      return json({ error: 'Please enter a valid learning goal in plain English.' }, 400)
    }
    const message = rawMessage

    // Clients: authed (user-owned writes, RLS) + service-role (catalog lookup).
    const authed = createAuthedClient(req)
    const admin = createAuthedClient(req, { serviceRole: true })

    // 1. Verify user authentication FIRST before initiating LLM call.
    const {
      data: { user },
      error: authError,
    } = await authed.auth.getUser()
    if (authError || !user) {
      return json({ error: 'Not authenticated. Please sign in.' }, 401)
    }

    // 2. Parse profile from the intake text via Gemini.
    const parsed = await chat({
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: message },
      ],
      responseSchema: PROFILE_SCHEMA,
      temperature: 0.2,
    })
    const profile = validateProfile(parsed)

    if (parsed?.is_in_scope === false) {
      return json(
        {
          error:
            String(parsed?.out_of_scope_reason ?? '').trim() ||
            'CogniClimb only supports technology and software engineering learning paths (software dev, data/AI, cloud/DevOps, cybersecurity, and UI/UX design).',
        },
        400
      )
    }

    if (parsed?.needs_clarification === true && String(parsed?.clarifying_question ?? '').trim()) {
      return json({
        needsClarification: true,
        question: String(parsed.clarifying_question).trim(),
      })
    }

    // 3. Map completed-course titles -> ids.
    const completedCourseIds = await mapCourseTitlesToIds(
      admin,
      profile.completed_courses
    )

    // 4. Upsert the user's profile (one row per user).
    const existing = await authed
      .from('learner_profiles')
      .select('id')
      .maybeSingle()

    if (existing.error) throw existing.error

    const row = {
      user_id: user.id,
      raw_intake_text: message,
      goals: profile.goals,
      experience_level: profile.experience_level,
      interests: profile.interests,
      completed_courses: completedCourseIds,
      target_role: profile.target_role,
      updated_at: new Date().toISOString(),
    }

    const result = existing.data?.id
      ? await authed.from('learner_profiles').update(row).eq('id', existing.data.id).select()
      : await authed.from('learner_profiles').insert(row).select()

    if (result.error) throw result.error

    const saved = Array.isArray(result.data) ? result.data[0] : result.data
    return json({
      profile: {
        ...profile,
        id: saved?.id,
        raw_intake_text: message,
        completed_course_ids: completedCourseIds,
      },
    })
  } catch (err) {
    console.error('parse-profile failed:', err)
    return json({ error: err?.message ?? 'Profile parsing failed' }, 500)
  }
})