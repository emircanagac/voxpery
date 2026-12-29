import { t } from '../i18n'

/** Marks accounts that are run by software, wherever their name is shown. */
export default function BotBadge() {
  return <span className="bot-badge" title={t('This account is a bot')}>{t('BOT')}</span>
}
