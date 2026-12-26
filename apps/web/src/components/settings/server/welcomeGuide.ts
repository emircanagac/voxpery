import type { ServerOnboardingGuide } from '../../../api'

export type GuideContent = Omit<ServerOnboardingGuide, 'server_id' | 'updated_at'>

/** A guide as the server stores it: trimmed, without empty tasks. */
export function guideContent(guide: GuideContent): GuideContent {
  return {
    enabled: guide.enabled,
    title: guide.title.trim(),
    body: guide.body.trim(),
    recommended_channel_ids: guide.recommended_channel_ids,
    starter_tasks: guide.starter_tasks.map((task) => task.trim()).filter(Boolean),
  }
}

export function isGuideEmpty(guide: GuideContent) {
  return !guide.title && !guide.body && guide.starter_tasks.length === 0 && guide.recommended_channel_ids.length === 0
}
