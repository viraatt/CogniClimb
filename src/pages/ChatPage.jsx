import { useState } from 'react'
import IntakeChat from '@/components/intake/IntakeChat'
import PathTimeline from '@/components/path/PathTimeline'

/**
 * ChatPage — asymmetric 2-column syllabus workspace:
 * sticky intake/profile rail on the left, prerequisite-DAG syllabus on the right.
 */
export default function ChatPage() {
  const [refreshKey, setRefreshKey] = useState(0)

  return (
    <div className="reveal-stagger grid gap-8 pb-16 lg:grid-cols-[400px_1fr] lg:items-start">
      <div className="lg:sticky lg:top-20">
        <IntakeChat onProfileUpdated={() => setRefreshKey((k) => k + 1)} />
      </div>
      <PathTimeline key={refreshKey} />
    </div>
  )
}
