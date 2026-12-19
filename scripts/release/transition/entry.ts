import { DiscordGateway, PublicMetrics, default as current } from '../../../src/server/worker.js';
import type { SiteMetric } from '../../../src/shared/site-metrics.js';
import { duringUpgrade } from './gate.js';
import { transitionHandlers } from './runtime.js';

import { recordSiteMetric } from '../../../src/server/http/arrivals.js';
type Delivery = {
  countVisit: typeof import('../../../src/server/models/campaign.js').countVisit;
  receiveDiscord: typeof import('../../../src/server/http/webhooks/discord.js').receiveDiscord;
  messengerRegistration: typeof import('../../../src/server/models/users.js').messengerRegistration;
  shouldSendBotRateLimitNotice: typeof import('../../../src/server/use-cases/messaging/intake.js').shouldSendBotRateLimitNotice;
};

export function transition(previous: typeof current, legacy: Delivery, sha: string) {
  class TransitionGateway extends DiscordGateway {
    constructor(...args: ConstructorParameters<typeof DiscordGateway>) {
      super(...args);
      const active = this.delivery;
      this.delivery = {
        ownsGatewaySession: (env, id, owner) =>
          duringUpgrade(
            env.DB,
            async () => id === owner,
            () => active.ownsGatewaySession(env, id, owner),
          ),
        receiveDiscord: (env, ...rest) =>
          duringUpgrade(
            env.DB,
            () => legacy.receiveDiscord(env, ...rest),
            () => active.receiveDiscord(env, ...rest),
          ),
        messengerRegistration: (env, sender) =>
          duringUpgrade(
            env.DB,
            () => legacy.messengerRegistration(env, sender),
            () => active.messengerRegistration(env, sender),
          ),
        shouldSendBotRateLimitNotice: (env, ...rest) =>
          duringUpgrade(
            env.DB,
            () => legacy.shouldSendBotRateLimitNotice(env, ...rest),
            () => active.shouldSendBotRateLimitNotice(env, ...rest),
          ),
      };
    }
  }
  class TransitionMetrics extends PublicMetrics {
    override record(ip: string | null, metric: SiteMetric) {
      return duringUpgrade(
        this.env.DB,
        () => recordSiteMetric(this.env, ip, metric, legacy.countVisit),
        () => super.record(ip, metric),
      );
    }
  }
  return {
    handlers: transitionHandlers(previous, current, sha),
    gateway: TransitionGateway,
    metrics: TransitionMetrics,
  };
}
