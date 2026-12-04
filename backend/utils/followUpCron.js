// backend/utils/followUpCron.js
// Sends a WhatsApp follow-up 30 days after a completed appointment.
// Uses a `followUpSent` flag on the appointment to prevent duplicate sends.
import cron from 'node-cron';
import appointmentModel from '../models/appointmentModel.js';
import shopModel from '../models/shopModel.js';
import WhatsAppAccount from '../models/WhatsAppAccount.js';
import MessageOutbox from '../models/MessageOutbox.js';
import { normalizeIndianPhone } from './phoneUtils.js';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

const buildFollowUpMessage = (shopName, customerName) => {
  const name = customerName || 'Valued Customer';
  return [
    `Hi ${name}! 👋`,
    ``,
    `It's been 30 days since your last visit at *${shopName}*. We miss you! 💇`,
    ``,
    `Book your next appointment and treat yourself — your hair will thank you! ✨`,
    ``,
    `Thank you for being our valued customer. 🙏`,
  ].join('\n');
};

export const startFollowUpCron = () => {
  // Runs once daily at 10:00 AM IST
  cron.schedule('0 10 * * *', async () => {
    try {
      console.log('[FollowUpCron] Running 30-day WhatsApp follow-up job…');

      const thirtyDaysAgo = new Date(Date.now() - THIRTY_DAYS_MS);
      const thirtyOneDaysAgo = new Date(Date.now() - (THIRTY_DAYS_MS + 24 * 60 * 60 * 1000));

      // Find completed appointments in the 30-day window that haven't had a follow-up sent
      const appointments = await appointmentModel.find({
        isCompleted: true,
        cancelled: false,
        followUpSent: { $ne: true },
        slotDateTime: { $gte: thirtyOneDaysAgo, $lte: thirtyDaysAgo },
      }).lean();

      if (!appointments.length) {
        console.log('[FollowUpCron] No qualifying appointments found.');
        return;
      }

      console.log(`[FollowUpCron] Found ${appointments.length} appointments for follow-up.`);

      // Group by shopId to fetch WA connection once per shop
      const shopIds = [...new Set(appointments.map((a) => a.shopId))];
      const [accounts, shops] = await Promise.all([
        WhatsAppAccount.find({ shopId: { $in: shopIds }, connectionState: 'CONNECTED' }).lean(),
        shopModel.find({ shopId: { $in: shopIds } }).select('shopId shopName').lean(),
      ]);

      const connectedShops = new Set(accounts.map((a) => a.shopId));
      const shopNameMap = Object.fromEntries(shops.map((s) => [s.shopId, s.shopName]));

      let sent = 0, skipped = 0;
      for (const appt of appointments) {
        const { _id, shopId, userData } = appt;
        const phone = normalizeIndianPhone(userData?.phone || '');

        // Mark sent regardless — prevents retries on non-WA shops
        await appointmentModel.findByIdAndUpdate(_id, { followUpSent: true });

        if (!phone || !connectedShops.has(shopId)) {
          skipped++;
          continue;
        }

        const shopName = shopNameMap[shopId] || shopId;
        const customerName = userData?.name || '';

        await MessageOutbox.create({
          shopId,
          recipient: phone,
          messageType: 'text',
          payload: { text: buildFollowUpMessage(shopName, customerName) },
          status: 'pending',
          scheduledAt: new Date(),
          maxAttempts: 2,
        });
        sent++;
      }

      console.log(`[FollowUpCron] Done. Queued: ${sent}, Skipped (no WA): ${skipped}`);
    } catch (err) {
      console.error('[FollowUpCron] Error:', err.message);
    }
  }, { timezone: 'Asia/Kolkata' });

  console.log('✅ 30-day follow-up WhatsApp cron started (runs daily at 10:00 AM IST)');
};
