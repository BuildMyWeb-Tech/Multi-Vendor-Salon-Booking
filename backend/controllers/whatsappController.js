import WhatsAppAccount from '../models/WhatsAppAccount.js';
import WhatsAppSession from '../models/WhatsAppSession.js';
let _triggerSync = null;
// Called by server.js after supervisor starts
export function setSupervisorTrigger(fn) { _triggerSync = fn; }
import broadcastModel from '../models/broadcastModel.js';
import MessageOutbox from '../models/MessageOutbox.js';
import userModel from '../models/userModel.js';
import appointmentModel from '../models/appointmentModel.js';
import { v2 as cloudinary } from 'cloudinary';
import { normalizeIndianPhone, phoneToWhatsAppJid } from '../utils/phoneUtils.js';

const STALE_THRESHOLD_MS = 2 * 60 * 1000; // 2 minutes

// ── GET /api/salon-admin/whatsapp/status ─────────────────────────────────────
export const getWhatsAppStatus = async (req, res) => {
  try {
    const { shopId } = req.salonAdmin;
    let account = await WhatsAppAccount.findOne({ shopId }).lean();
    if (!account) {
      account = { shopId, connectionState: 'DISCONNECTED', status: 'disconnected', qrDataUri: null };
    }

    // Check if worker is alive via heartbeat
    const isWorkerAlive = account.lastHeartbeatAt
      ? Date.now() - new Date(account.lastHeartbeatAt).getTime() < STALE_THRESHOLD_MS
      : false;

    res.json({
      success: true,
      connectionState: account.connectionState,
      status: account.status,
      qrDataUri: account.connectionState === 'QR_REQUIRED' ? account.qrDataUri : null,
      qrGeneratedAt: account.qrGeneratedAt,
      lastConnectedAt: account.lastConnectedAt,
      lastDisconnectedAt: account.lastDisconnectedAt,
      lastHeartbeatAt: account.lastHeartbeatAt,
      lastError: account.lastError,
      isWorkerAlive,
      reconnectAttempts: account.reconnectAttempts || 0,
    });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
};

// ── POST /api/salon-admin/whatsapp/connect ───────────────────────────────────
// If stuck in RECONNECTING, clears the stale session so Baileys generates a
// fresh QR instead of trying to restore expired credentials endlessly.
export const connectWhatsApp = async (req, res) => {
  try {
    const { shopId } = req.salonAdmin;

    const existing = await WhatsAppAccount.findOne({ shopId }).lean();
    const stuckReconnecting = existing?.connectionState === 'RECONNECTING';

    if (stuckReconnecting) {
      // Clear expired session so the worker starts fresh with a new QR
      await WhatsAppSession.deleteOne({ shopId });
      await WhatsAppAccount.findOneAndUpdate(
        { shopId },
        {
          $set: {
            connectionState: 'DISCONNECTED',
            status: 'disconnected',
            qrDataUri: null,
            qrGeneratedAt: null,
            lastError: null,
            reconnectAttempts: 0,
            connectRequestedAt: new Date(),
            disconnectRequestedAt: null,
          },
        },
        { upsert: true, new: true }
      );
    } else {
      await WhatsAppAccount.findOneAndUpdate(
        { shopId },
        {
          $set: {
            connectRequestedAt: new Date(),
            lastError: null,
            disconnectRequestedAt: null,
          },
        },
        { upsert: true, new: true }
      );
    }

    // Trigger immediate supervisor sync so the worker starts without waiting 60s
    if (_triggerSync) _triggerSync().catch(() => {});
    res.json({ success: true, message: 'Connection requested. QR code will appear within a few seconds.' });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
};

// ── POST /api/salon-admin/whatsapp/disconnect ────────────────────────────────
export const disconnectWhatsApp = async (req, res) => {
  try {
    const { shopId } = req.salonAdmin;
    const account = await WhatsAppAccount.findOne({ shopId }).lean();

    // If the worker is alive, let it handle the disconnect gracefully
    const isWorkerAlive = account?.lastHeartbeatAt
      ? Date.now() - new Date(account.lastHeartbeatAt).getTime() < STALE_THRESHOLD_MS
      : false;

    if (isWorkerAlive) {
      await WhatsAppAccount.findOneAndUpdate(
        { shopId },
        { $set: { disconnectRequestedAt: new Date() } },
        { upsert: true }
      );
    } else {
      // Worker is dead — force-reset the state so the UI can reconnect
      await WhatsAppAccount.findOneAndUpdate(
        { shopId },
        {
          $set: {
            connectionState: 'DISCONNECTED',
            status: 'disconnected',
            qrDataUri: null,
            qrGeneratedAt: null,
            lastError: null,
            disconnectRequestedAt: new Date(),
            lastDisconnectedAt: new Date(),
          },
        },
        { upsert: true }
      );
    }

    res.json({ success: true, message: isWorkerAlive ? 'Disconnect request sent.' : 'Connection reset.' });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
};

// ── POST /api/salon-admin/whatsapp/force-reset ───────────────────────────────
// Clears the saved session and resets state to DISCONNECTED.
// Use when stuck in RECONNECTING and normal disconnect doesn't help.
export const forceResetWhatsApp = async (req, res) => {
  try {
    const { shopId } = req.salonAdmin;
    // Delete the encrypted session so the next connect gets a fresh QR
    await WhatsAppSession.deleteOne({ shopId });
    await WhatsAppAccount.findOneAndUpdate(
      { shopId },
      {
        $set: {
          connectionState: 'DISCONNECTED',
          status: 'disconnected',
          qrDataUri: null,
          qrGeneratedAt: null,
          lastError: null,
          disconnectRequestedAt: new Date(),
          lastDisconnectedAt: new Date(),
          reconnectAttempts: 0,
          workerInstanceId: null,
        },
      },
      { upsert: true }
    );
    res.json({ success: true, message: 'Session cleared. Click Connect WhatsApp to get a fresh QR code.' });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
};

// ── POST /api/salon-admin/whatsapp/send-bill ─────────────────────────────────
// Sends bill summary to customer WhatsApp after bill generation.
export const sendBillWhatsApp = async (req, res) => {
  try {
    const { shopId } = req.salonAdmin;

    const account = await WhatsAppAccount.findOne({ shopId }).lean();
    if (account?.connectionState !== 'CONNECTED') {
      return res.json({ success: false, message: 'WhatsApp not connected.' });
    }

    const { phone, customerName, billNumber, services, total, paymentMethod, shopName } = req.body;
    if (!phone) return res.json({ success: false, message: 'Phone number required.' });

    const { normalizeIndianPhone } = await import('../utils/phoneUtils.js');
    const normalized = normalizeIndianPhone(phone);
    if (!normalized) return res.json({ success: false, message: 'Invalid phone number.' });

    const serviceList = (services || []).map((s) => `• ${s.name} — ₹${s.price}`).join('\n');
    const message =
      `🧾 *Bill from ${shopName || 'Salon'}*\n\n` +
      `Hi ${customerName || 'Customer'},\n\n` +
      `Your bill has been generated:\n\n` +
      `${serviceList}\n\n` +
      `*Total: ₹${total}*\n` +
      `Payment: ${paymentMethod || 'Cash'}\n` +
      `Bill No: ${billNumber}\n\n` +
      `Thank you for visiting! 🙏`;

    await MessageOutbox.create({
      shopId,
      recipient: normalized,
      messageType: 'text',
      payload: { text: message },
      status: 'pending',
      maxAttempts: 3,
    });

    res.json({ success: true, message: 'Bill sent to customer WhatsApp.' });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
};

// ── POST /api/salon-admin/broadcast/qr ──────────────────────────────────────
// Create a QR broadcast — queues messages to the outbox for the worker to send
export const createQrBroadcast = async (req, res) => {
  try {
    const { shopId } = req.salonAdmin;

    // Check WhatsApp is connected
    const account = await WhatsAppAccount.findOne({ shopId }).lean();
    const isConnected = account?.connectionState === 'CONNECTED';

    if (!isConnected) {
      return res.json({ success: false, message: 'WhatsApp is not connected. Please connect first.' });
    }

    const { message, recipients: recipientsJson, sendIntervalMs = 1500 } = req.body;

    let recipients = [];
    try {
      recipients = JSON.parse(recipientsJson || '[]');
    } catch {
      return res.json({ success: false, message: 'Invalid recipients format.' });
    }

    if (!recipients.length) return res.json({ success: false, message: 'Select at least one recipient.' });
    if (!message && !req.file) return res.json({ success: false, message: 'Provide a message or media.' });

    // Upload media if present
    let mediaUrl = '';
    let mediaType = '';
    if (req.file) {
      const b64 = req.file.buffer.toString('base64');
      const dataUri = `data:${req.file.mimetype};base64,${b64}`;
      const resourceType = req.file.mimetype.startsWith('video/') ? 'video' : 'image';
      const result = await cloudinary.uploader.upload(dataUri, {
        folder: 'broadcast_media',
        resource_type: resourceType,
      });
      mediaUrl = result.secure_url;
      mediaType = resourceType;
    }

    // Normalize phone numbers — skip any that can't be normalized
    const recipientDocs = recipients
      .map((r) => {
        const normalized = normalizeIndianPhone(r.phone);
        return normalized ? { name: r.name || '', phone: normalized, status: 'queued' } : null;
      })
      .filter(Boolean);

    if (!recipientDocs.length) return res.json({ success: false, message: 'No valid phone numbers in recipient list.' });

    const broadcast = await broadcastModel.create({
      shopId,
      message,
      mediaUrl,
      mediaType,
      sendMode: 'qr',
      status: 'in_progress',
      totalCount: recipientDocs.length,
      sentCount: 0,
      failedCount: 0,
      pendingCount: recipientDocs.length,
      recipients: recipientDocs,
      sendIntervalMs: Math.max(700, Math.min(5000, parseInt(sendIntervalMs) || 800)),
    });

    // Determine actual mimetype for media
    const actualMimetype = req.file ? req.file.mimetype : '';

    // Queue outbox jobs — store normalized phone; worker converts to JID
    const now = new Date();
    const outboxJobs = recipientDocs.map((r, i) => ({
      shopId,
      recipient: r.phone, // stored as +91XXXXXXXXXX

      messageType: mediaUrl ? mediaType : 'text',
      payload: mediaUrl
        ? { url: mediaUrl, mimetype: actualMimetype || (mediaType === 'video' ? 'video/mp4' : 'image/jpeg'), caption: message }
        : { text: message },
      status: 'pending',
      scheduledAt: new Date(now.getTime() + i * 100), // slight stagger
      broadcastId: broadcast._id,
      broadcastRecipientIndex: i,
      maxAttempts: 3,
    }));

    await MessageOutbox.insertMany(outboxJobs);

    res.json({ success: true, broadcast });
  } catch (error) {
    console.error('createQrBroadcast error:', error);
    res.json({ success: false, message: error.message });
  }
};

// ── GET /api/salon-admin/broadcast/qr/status/:id ────────────────────────────
// Real-time status of a QR broadcast (pending/sent/failed counts)
export const getQrBroadcastStatus = async (req, res) => {
  try {
    const { shopId } = req.salonAdmin;
    const broadcast = await broadcastModel.findOne({ _id: req.params.id, shopId }).lean();
    if (!broadcast) return res.json({ success: false, message: 'Broadcast not found.' });

    // Compute live counts from recipients
    const recipients = broadcast.recipients || [];
    const sentCount = recipients.filter((r) => ['sent', 'delivered', 'read'].includes(r.status)).length;
    const failedCount = recipients.filter((r) => r.status === 'failed').length;
    const pendingCount = recipients.filter((r) => ['pending', 'queued'].includes(r.status)).length;

    // Update status if all done
    let status = broadcast.status;
    if (status === 'in_progress' && pendingCount === 0) {
      status = 'completed';
      await broadcastModel.findByIdAndUpdate(broadcast._id, {
        $set: { status: 'completed', sentCount, failedCount, pendingCount: 0 },
      });
    }

    res.json({
      success: true,
      broadcastId: broadcast._id,
      status,
      totalCount: broadcast.totalCount,
      sentCount,
      failedCount,
      pendingCount,
      deliveredCount: recipients.filter((r) => ['delivered', 'read'].includes(r.status)).length,
      readCount: recipients.filter((r) => r.status === 'read').length,
    });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
};

// ── POST /api/salon-admin/broadcast/qr/:id/cancel ───────────────────────────
export const cancelQrBroadcast = async (req, res) => {
  try {
    const { shopId } = req.salonAdmin;
    const broadcast = await broadcastModel.findOne({ _id: req.params.id, shopId });
    if (!broadcast) return res.json({ success: false, message: 'Broadcast not found.' });
    if (!['in_progress', 'queued'].includes(broadcast.status)) {
      return res.json({ success: false, message: 'Broadcast cannot be cancelled in its current state.' });
    }
    broadcast.status = 'cancelled';
    await broadcast.save();
    // Cancel pending outbox jobs
    await MessageOutbox.updateMany(
      { broadcastId: broadcast._id, status: 'pending' },
      { $set: { status: 'cancelled' } }
    );
    res.json({ success: true });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
};
