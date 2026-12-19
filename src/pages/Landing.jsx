import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import Logo from '@/components/Logo'

const FEATURES = [
  {
    num: 'I',
    title: 'Conversational intake',
    body: 'Describe your goal in plain English — no forms, no friction. The profiling engine turns it into a structured learner profile.',
    span: 'md:col-span-2',
  },
  {
    num: 'II',
    title: 'Semantic course matching',
    body: 'pgvector similarity search over a curated catalog finds the courses that actually fit your goal, synthesizing missing ones on demand.',
    span: '',
  },
  {
    num: 'III',
    title: 'Prerequisite-aware paths',
    body: 'A topological sort over the prerequisite DAG sequences courses so you never hit a wall.',
    span: '',
  },
  {
    num: 'IV',
    title: 'Explainable picks & free resources',
    body: 'Every recommendation ships with a grounded rationale tied to your profile plus curated YouTube, Reddit, and article picks.',
    span: '',
  },
  {
    num: 'V',
    title: 'Adaptive re-sequencing',
    body: 'Mark steps complete or rate them; mastery updates flow back and the remaining syllabus re-orders itself.',
    span: 'md:col-span-2',
  },
]

function RevealOnScroll({ children, className = '' }) {
  const ref = useRef(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { threshold: 0.12 }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={ref}
      className={`transition-all duration-700 ease-out ${
        visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'
      } ${className}`}
    >
      {children}
    </div>
  )
}

export default function Landing() {
  return (
    <div className="flex flex-col gap-20">
      {/* Full-viewport Hero */}
      <section className="flex min-h-[calc(100vh-5.5rem)] flex-col justify-between border-b border-border/70 pb-10 pt-8">
        <div className="my-auto grid items-center gap-8 md:grid-cols-[240px_1fr] md:gap-12">
          <div className="logo-float flex justify-center md:justify-start">
            <Logo showText={false} size={240} />
          </div>
          <div className="flex flex-col items-start gap-4">
            <h1 className="text-4xl font-semibold leading-[1.08] md:text-7xl">
              Your learning path,
              <br />
              <span className="hero-shimmer-text italic">computed</span>, not guessed.
            </h1>
            <p className="max-w-xl text-sm leading-relaxed text-muted-foreground md:text-base">
              Tell it what you want to learn. It profiles your skills, searches the
              catalog semantically, resolves prerequisites, and hands you a
              chapter-by-chapter syllabus that adapts as you progress.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-6">
          <div className="flex flex-wrap gap-3">
            <Link
              to="/chat"
              className="cta-press rounded-md bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground"
            >
              Build my learning path →
            </Link>
            <Link
              to="/dashboard"
              className="rounded-md border border-border bg-card px-6 py-3 text-sm font-medium transition-colors hover:bg-muted"
            >
              Open dashboard
            </Link>
          </div>
          <span className="font-mono-meta text-xs text-muted-foreground">
            Scroll to explore ↓
          </span>
        </div>
      </section>

      {/* Feature Monograph (scroll reveal) */}
      <RevealOnScroll>
        <section aria-label="Features">
          <div className="mb-5 flex items-baseline justify-between border-b border-border/60 pb-2">
            <h2 className="text-2xl font-semibold">What it does</h2>
            <span className="font-mono-meta text-xs uppercase tracking-wider text-muted-foreground">
              05 capabilities
            </span>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            {FEATURES.map((feature) => (
              <article
                key={feature.title}
                className={`rounded-lg border border-border/80 bg-card p-6 shadow-xs ${feature.span}`}
              >
                <span className="font-mono-meta text-xs font-semibold text-primary">
                  {feature.num}.
                </span>
                <h3 className="font-display mt-2 text-xl font-semibold">{feature.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{feature.body}</p>
              </article>
            ))}
          </div>
        </section>
      </RevealOnScroll>

      {/* How it works (scroll reveal) */}
      <RevealOnScroll className="pb-16">
        <section aria-label="How it works">
          <div className="mb-5 flex items-baseline justify-between border-b border-border/60 pb-2">
            <h2 className="text-2xl font-semibold">How it works</h2>
            <span className="font-mono-meta text-xs uppercase tracking-wider text-muted-foreground">
              04 stages
            </span>
          </div>
          <ol className="grid gap-4 md:grid-cols-4">
            {[
              ['01', 'Chat', 'Describe your goal and background'],
              ['02', 'Match', 'Semantic search + skill-gap analysis'],
              ['03', 'Learn', 'Follow chapters, mark progress'],
              ['04', 'Adapt', 'Syllabus re-sequences around mastery'],
            ].map(([step, title, body]) => (
              <li key={step} className="rounded-lg border border-border/80 bg-card p-5 shadow-xs">
                <span className="font-mono-meta text-xs font-bold text-primary">{step}</span>
                <h3 className="font-display mt-1.5 text-lg font-semibold">{title}</h3>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{body}</p>
              </li>
            ))}
          </ol>
          <div className="mt-8">
            <Link
              to="/chat"
              className="cta-press inline-block rounded-md bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground"
            >
              Get started — it takes one message
            </Link>
          </div>
        </section>
      </RevealOnScroll>
    </div>
  )
}
