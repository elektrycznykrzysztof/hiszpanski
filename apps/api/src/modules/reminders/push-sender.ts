import { sendNotification } from 'web-push'
import type { PushConfig } from '../../config'

export interface StoredSubscription {
  endpoint: string
  p256dh: string
  auth: string
}

export type PushOutcome = 'sent' | 'gone' | 'failed'

export interface PushSender {
  send(subscription: StoredSubscription, payload: string): Promise<PushOutcome>
}

export function createWebPushSender(config: PushConfig): PushSender {
  const vapidDetails = { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey }
  return {
    async send(subscription, payload) {
      try {
        await sendNotification(
          { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
          payload,
          { TTL: 12 * 3600, vapidDetails },
        )
        return 'sent'
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode
        return status === 404 || status === 410 ? 'gone' : 'failed'
      }
    },
  }
}
