// backend/models/appointmentModel.js
import mongoose from 'mongoose';

const appointmentSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'user',
      required: false,
    },

    doctorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'doctor',
      required: true,
    },

    slotDate: {
      type: String,
      required: true,
    },

    slotTime: {
      type: String,
      required: true,
    },

    slotDateTime: {
      type: Date,
      required: true,
      index: true,
    },

    amount: {
      type: Number,
      required: true,
    },

    // ✅ NEW: Track partial payment
    paidAmount: {
      type: Number,
      default: 0,
    },

    remainingAmount: {
      type: Number,
      default: 0,
    },

    // ✅ NEW: Payment percentage used
    paymentPercentage: {
      type: Number,
      default: 100,
    },

    // Backward compatibility - combined service names
    service: {
      type: String,
      default: 'Hair Styling',
    },

    // Array of services with individual prices
    services: [
      {
        name: {
          type: String,
          required: true,
        },
        price: {
          type: Number,
          required: true,
        },
      },
    ],

    payment: {
      type: Boolean,
      default: false,
    },

    paymentMethod: {
      type: String,
      enum: ['razorpay', 'stripe', 'cash', 'upi', null],
      default: null,
    },

    paymentScreenshot: { type: String, default: '' },
    utrNumber: { type: String, default: '' },
    upiIdUsed: { type: String, default: '' },
    paymentSubmittedAt: { type: Date, default: null },
    paymentVerified: { type: Boolean, default: false },
    ocrData: { type: mongoose.Schema.Types.Mixed, default: null },

    cancelled: {
      type: Boolean,
      default: false,
    },

    cancelledBy: {
      type: String,
      enum: ['user', 'admin', 'system', null],
      default: null,
    },

    isCompleted: {
      type: Boolean,
      default: false,
    },

    rescheduled: {
      type: Boolean,
      default: false,
    },

    // ✅ Prevents duplicate 24-hour reminder notifications from cron
    reminderSent: { type: Boolean, default: false },

    // ✅ Prevents duplicate 30-day WhatsApp follow-up messages
    followUpSent: { type: Boolean, default: false },

    // ✅ 4-digit OTP for appointment completion verification by admin
    completionOtp: { type: String, default: null },

    // ✅ Human-readable cancellation reason shown to the user
    cancellationReason: { type: String, default: null },

    userData: {
      name: String,
      phone: String,
      email: String,
      image: String,
    },

    docData: {
      name: String,
      image: String,
      speciality: String,
      price: Number,
    },

    // Multi-tenant
    shopId: { type: String, default: 'SHOP001' },

    // Walk-in / offline booking flag
    isOffline: { type: Boolean, default: false },

    // Combo package info (walk-in or any booking using a package)
    packages: [
      {
        name:            { type: String },
        discountPercent: { type: Number },
        discountAmount:  { type: Number },
        finalAmount:     { type: Number },
        originalAmount:  { type: Number },
        includedServices: [{ name: { type: String }, price: { type: Number } }],
      },
    ],
  },
  { timestamps: true }
);

// Prevent double booking — only for non-cancelled appointments so freed slots can be re-booked
appointmentSchema.index(
  { doctorId: 1, slotDateTime: 1 },
  { unique: true, partialFilterExpression: { cancelled: false } }
);

// Per-salon list queries (dashboard, admin appointment list)
appointmentSchema.index({ shopId: 1, slotDate: 1 });
// Per-salon user history
appointmentSchema.index({ shopId: 1, userId: 1 });
// Per-salon stylist schedule
appointmentSchema.index({ shopId: 1, doctorId: 1 });
// Sort by booking time within a salon
appointmentSchema.index({ shopId: 1, createdAt: -1 });
// Legacy indexes kept
appointmentSchema.index({ userId: 1, isCompleted: 1 });
appointmentSchema.index({ doctorId: 1, isCompleted: 1 });

export default mongoose.model('appointment', appointmentSchema);
