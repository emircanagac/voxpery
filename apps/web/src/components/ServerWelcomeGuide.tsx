import { t } from '../i18n'
import { useId, useState } from 'react'
import { Hash, Mic, X } from 'lucide-react'
import type { Channel, ServerOnboardingGuide } from '../api'

const PROJECT_TASK = 'explore the open-source project on github'
const PERM_CONNECT_VOICE = 1 << 10

function channelTask(channel: Channel, tasks: string[]): string | undefined {
    const matchingLabels = channel.channel_type === 'voice'
        ? [`join the ${channel.name} voice channel`]
        : [`send your first message in #${channel.name}`, 'introduce yourself']
    return tasks.find((task) => matchingLabels.some((label) => label.toLowerCase() === task.trim().toLowerCase()))
}

interface ServerWelcomeGuideProps {
    guide: ServerOnboardingGuide
    channels: Channel[]
    serverName: string
    onSelectChannel: (channelId: string) => void
    onJoinVoice: (channelId: string) => void
    onDismiss: () => void
    /** One line until it is opened, as on phones. */
    folded?: boolean
}

export default function ServerWelcomeGuide({
    guide,
    channels,
    serverName,
    onSelectChannel,
    onJoinVoice,
    onDismiss,
    folded = false,
}: ServerWelcomeGuideProps) {
    const [opened, setOpened] = useState(false)
    const actionsId = useId()
    const showAll = !folded || opened
    const recommendedChannels = guide.recommended_channel_ids
        .map((channelId) => channels.find((channel) => channel.id === channelId))
        .filter((channel): channel is Channel => !!channel)
    const title = guide.title.trim() || t('Welcome to {{name}}', { name: serverName })
    const body = guide.body.trim()
    const channelTasks = new Map(recommendedChannels.map((channel) => [channel.id, channelTask(channel, guide.starter_tasks)]))
    const actionTasks = new Set([...channelTasks.values()].filter((task): task is string => !!task))
    const starterTasks = guide.starter_tasks.filter((task) => !actionTasks.has(task) && task.trim().toLowerCase() !== PROJECT_TASK)

    return (
        <section className={`server-welcome-guide${!folded ? '' : opened ? ' server-welcome-guide--opened' : ' server-welcome-guide--folded'}`}>
            <button
                type="button"
                className="server-welcome-guide__dismiss"
                aria-label={t('Dismiss welcome guide')}
                onClick={onDismiss}
            >
                <X size={16} />
            </button>
            <div className="server-welcome-guide__copy">
                <h2>{title}</h2>
                {body && showAll && <p>{body}</p>}
            </div>
            {folded && (
                <button
                    type="button"
                    className="server-welcome-guide__toggle"
                    aria-expanded={opened}
                    aria-controls={actionsId}
                    onClick={() => setOpened(!opened)}
                >
                    {opened ? t('Hide guide') : t('See guide')}
                </button>
            )}
            <div className="server-welcome-guide__actions" id={actionsId} hidden={!showAll}>
            {recommendedChannels.length > 0 && (
                <div className="server-welcome-guide__channels">
                    {recommendedChannels.map((channel) => {
                        const canJoinVoice = channel.channel_type !== 'voice'
                            || ((channel.my_permissions ?? 0) & PERM_CONNECT_VOICE) === PERM_CONNECT_VOICE
                        return (
                        <button
                            key={channel.id}
                            type="button"
                            className="server-welcome-guide__channel"
                            aria-label={channel.channel_type === 'voice' ? t('Join voice channel {{name}}', { name: channel.name }) : t('Open channel {{name}}', { name: channel.name })}
                            disabled={!canJoinVoice}
                            title={!canJoinVoice ? t('You don\'t have permission to connect to this voice channel.') : undefined}
                            onClick={() => channel.channel_type === 'voice' ? onJoinVoice(channel.id) : onSelectChannel(channel.id)}
                        >
                            {channel.channel_type === 'voice' ? <Mic size={14} /> : <Hash size={14} />}
                            <span>{channelTasks.get(channel.id)?.trim().toLowerCase() === 'introduce yourself'
                                ? t('Introduce yourself in {{name}}', { name: channel.name })
                                : channel.channel_type === 'voice'
                                    ? t('Join {{name}}', { name: channel.name })
                                    : channelTasks.get(channel.id) ? t('Message {{name}}', { name: channel.name }) : t('Open {{name}}', { name: channel.name })}</span>
                        </button>
                        )
                    })}
                </div>
            )}
            {starterTasks.length > 0 && (
                <div className="server-welcome-guide__tasks">
                    {starterTasks.map((task) => (
                        <div key={task} className="server-welcome-guide__task">
                            <span>{task}</span>
                        </div>
                    ))}
                </div>
            )}
            </div>
        </section>
    )
}
