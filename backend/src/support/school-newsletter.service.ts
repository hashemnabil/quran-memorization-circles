import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class SchoolNewsletterService {
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService) {}

  isEnabled(): boolean {
    try {
      this.transport();
      this.safeLink('confirm', 'probe');
      return true;
    } catch {
      return false;
    }
  }

  private safeLink(action: 'confirm' | 'unsubscribe', token: string) {
    const value = this.config.get<string>('SCHOOL_NEWSLETTER_SITE_URL');
    if (!value) throw new ServiceUnavailableException('Newsletter site origin is not configured');
    const base = new URL(value);
    const test = this.config.get('NODE_ENV') !== 'production';
    if (base.protocol !== 'https:' && !(test && base.protocol === 'http:' && base.hostname === '127.0.0.1')) {
      throw new ServiceUnavailableException('Invalid newsletter site origin');
    }
    const url = new URL('/website/contact', base);
    url.hash = new URLSearchParams({ [action]: token }).toString();
    return url.href;
  }

  private transport() {
    const local = this.config.get<string>('SCHOOL_NEWSLETTER_TEST_DIR');
    if (this.config.get('NODE_ENV') !== 'production' && local) return { local, key: undefined, from: undefined };
    const key = this.config.get<string>('SCHOOL_NEWSLETTER_RESEND_KEY');
    const from = this.config.get<string>('SCHOOL_NEWSLETTER_FROM');
    if (!key || !from) throw new ServiceUnavailableException('Newsletter sending is not configured');
    return { local: undefined, key, from };
  }

  async send(to: string, subject: string, text: string, id: string, unsubscribe?: string) {
    const { local, key, from } = this.transport();
    if (local) {
      await mkdir(local, { recursive: true });
      await writeFile(resolve(local, id + '.json'), JSON.stringify({ to, subject, text, unsubscribe }), { flag: 'wx', mode: 0o600 })
        .catch(error => { if (error.code !== 'EEXIST') throw error; });
      return;
    }
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'Idempotency-Key': id },
      body: JSON.stringify({
        from, to: [to], subject, text,
        ...(unsubscribe && { headers: { 'List-Unsubscribe': '<' + unsubscribe + '>' } }),
      }),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error('Newsletter delivery failed');
  }

  confirmation(email: string, token: string) {
    return this.send(email, 'Confirm your school newsletter subscription', this.safeLink('confirm', token), 'confirm-' + token);
  }

  async dispatch(campaignId: string) {
    this.transport();
    const campaign = await this.prisma.schoolNewsletterCampaign.findUniqueOrThrow({ where: { id: campaignId } });
    const recipients = await this.prisma.schoolNewsletterSubscription.findMany({
      where: { confirmedAt: { not: null }, unsubscribedAt: null, deliveries: { none: { campaignId } } },
      select: { id: true }, orderBy: { id: 'asc' }, take: 20,
    });
    if (recipients.length) await this.prisma.schoolNewsletterDelivery.createMany({
      data: recipients.map(({ id }) => ({ campaignId, subscriberId: id })), skipDuplicates: true,
    });
    const deadline = new Date(Date.now() - 20 * 3600000);
    const stalled = new Date(Date.now() - 60000);
    const jobs = await this.prisma.schoolNewsletterDelivery.findMany({
      where: {
        campaignId, subscriber: { confirmedAt: { not: null }, unsubscribedAt: null },
        OR: [{ state: 'PENDING' }, { state: 'FAILED', firstAttemptAt: { gt: deadline } },
          { state: 'SENDING', firstAttemptAt: { gt: deadline }, attemptedAt: { lt: stalled } }],
      }, include: { subscriber: true }, take: 20,
    });
    let sent = 0, failed = 0;
    for (const job of jobs) {
      const identity = { campaignId, subscriberId: job.subscriberId };
      const now = new Date();
      const claimed = await this.prisma.schoolNewsletterDelivery.updateMany({
        where: { ...identity, state: job.state, attemptedAt: job.attemptedAt, subscriber: { unsubscribedAt: null } },
        data: { state: 'SENDING', attemptedAt: now, firstAttemptAt: job.firstAttemptAt ?? now },
      });
      if (!claimed.count) continue;
      try {
        const stop = this.safeLink('unsubscribe', job.subscriber.unsubscribeToken);
        await this.send(job.subscriber.email, campaign.subject, campaign.body + '\n\nUnsubscribe: ' + stop,
          'newsletter-' + campaignId + '-' + job.subscriberId, stop);
        await this.prisma.schoolNewsletterDelivery.updateMany({ where: { ...identity, attemptedAt: now }, data: { state: 'SENT' } });
        sent++;
      } catch {
        await this.prisma.schoolNewsletterDelivery.updateMany({ where: { ...identity, attemptedAt: now }, data: { state: 'FAILED' } });
        failed++;
      }
    }
    return { sent, failed };
  }
}
