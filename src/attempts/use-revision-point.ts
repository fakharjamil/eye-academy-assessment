import { useEffect, useRef, useState } from 'react'
import { getFirebaseAuth } from '#/lib/firebase'
import { makeRevisionPoint, type RevisionPoint } from '#/server/revision'
import type { Turn } from '#/voice/use-viva-session'
import { transcriptForServer } from '#/voice/transcript-for-server'
import { saveAttempt } from './attempts'

/**
 * After the viva ends, asks the server for one cited revision point (once per viva), then saves it to
 * the attempt as soon as the attempt id is known.
 */
export function useRevisionPoint(ended: boolean, attemptId: string | null, turns: Turn[]) {
  const [point, setPoint] = useState<RevisionPoint | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requested = useRef(false)
  const savedFor = useRef<string | null>(null)
  const latestTurns = useRef(turns)
  latestTurns.current = turns

  useEffect(() => {
    if (!ended) {
      requested.current = false
      savedFor.current = null
      setPoint(null)
      setError(null)
      return
    }
    const user = getFirebaseAuth().currentUser
    if (!user || requested.current) return
    requested.current = true
    setLoading(true)
    ;(async () => {
      try {
        const result = await makeRevisionPoint({
          data: { idToken: await user.getIdToken(), turns: transcriptForServer(latestTurns.current) },
        })
        setPoint(result)
      } catch (err) {
        console.error('makeRevisionPoint failed', err)
        setError('The revision point could not be created.')
      } finally {
        setLoading(false)
      }
    })()
  }, [ended])

  useEffect(() => {
    const user = getFirebaseAuth().currentUser
    if (!point || !attemptId || !user || savedFor.current === attemptId) return
    savedFor.current = attemptId
    saveAttempt(user.uid, attemptId, { revision: point }).catch((err) => {
      console.error('saving the revision point failed', err)
      setError('The revision point is shown here but could not be saved to your attempt.')
    })
  }, [point, attemptId])

  return { point, loading, error }
}
