// C:\Users\Siddharathan\Desktop\salon-booking-full-stack\backend\controllers\userController.js
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import validator from 'validator';
import userModel from '../models/userModel.js';
import doctorModel from '../models/doctorModel.js';
import appointmentModel from '../models/appointmentModel.js';
import { v2 as cloudinary } from 'cloudinary';
import stripe from 'stripe';
import { generateAvailableSlots, isSlotAvailable } from '../utils/slotUtils.js';
import SlotSettings from '../models/SlotSettings.js';
import BlockedDate from '../models/BlockedDate.js';
import RecurringHoliday from '../models/RecurringHoliday.js';
import SpecialWorkingDay from '../models/SpecialWorkingDay.js';
import AdminNotification from '../models/AdminNotification.js';
import shopModel from '../models/shopModel.js';
import UtrRecord from '../models/UtrRecord.js';
import { emitToShop, emitToUser } from '../config/socket.js';
import { normalizeIndianPhone } from '../utils/phoneUtils.js';

// ── Stripe (test mode — replace STRIPE_SECRET_KEY with live key when ready) ──
const stripeInstance = new stripe(process.env.STRIPE_SECRET_KEY);

// ── Razorpay — uncomment + install package when you have real keys ────────────
// import Razorpay from 'razorpay';
// const razorpayInstance = new Razorpay({
//   key_id:     process.env.RAZORPAY_KEY_ID,
//   key_secret: process.env.RAZORPAY_KEY_SECRET,
// });

// ─── Helper: format slotDate + slotTime for human-readable display ────────────
const formatDisplayDate = (slotDate, slotTime) => {
  const [y, m, d] = slotDate.split('-').map(Number);
  const dateStr = new Date(y, m - 1, d).toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const [h, min] = slotTime.split(':').map(Number);
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 || 12;
  const timeStr = `${hour12}:${String(min).padStart(2, '0')} ${period}`;
  return { dateStr, timeStr };
};

// ─────────────────────────────────────────────────────────────────────────────
// AUTH
// ─────────────────────────────────────────────────────────────────────────────

const registerUser = async (req, res) => {
  try {
    const { name, email, password, phone, shopId } = req.body;
    // phone + password are always required; email is optional
    if (!name || !phone || !password)
      return res.json({ success: false, message: 'Name, mobile number and password are required' });
    const normalizedPhone = normalizeIndianPhone(phone);
    if (!normalizedPhone)
      return res.json({ success: false, message: 'Please enter a valid 10-digit mobile number' });
    if (password.length < 8)
      return res.json({ success: false, message: 'Password must be at least 8 characters' });
    if (email && !validator.isEmail(email))
      return res.json({ success: false, message: 'Please enter a valid email' });

    const tenantId = shopId || 'SHOP001';
    if (email && await userModel.findOne({ email, shopId: tenantId }))
      return res.json({ success: false, message: 'User already exists with this email' });
    if (await userModel.findOne({ phone: normalizedPhone, shopId: tenantId }))
      return res.json({ success: false, message: 'Mobile number already registered at this salon' });

    const hashedPassword = await bcrypt.hash(password, await bcrypt.genSalt(10));
    const userDoc = { name, email: email || '', password: hashedPassword, phone: normalizedPhone, shopId: tenantId };
    const user = await new userModel(userDoc).save();
    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET);
    res.json({ success: true, token });
  } catch (error) {
    console.log(error);
    res.json({ success: false, message: error.message });
  }
};

const loginUser = async (req, res) => {
  try {
    const { email, phone, password, shopId } = req.body;
    const tenantId = shopId || 'SHOP001';

    // Support login by mobile number OR email — mobile takes priority
    let user = null;
    if (phone) {
      const normalizedPhone = normalizeIndianPhone(phone);
      if (normalizedPhone) {
        user = await userModel.findOne({ phone: normalizedPhone, shopId: tenantId });
      }
    }
    if (!user && email) {
      user = await userModel.findOne({ email, shopId: tenantId });
    }

    if (!user) return res.json({ success: false, message: 'User does not exist' });
    if (!user.password) return res.json({ success: false, message: 'Please use your original sign-in method' });
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) return res.json({ success: false, message: 'Invalid credentials' });
    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET);
    res.json({ success: true, token });
  } catch (error) {
    console.log(error);
    res.json({ success: false, message: error.message });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// PROFILE
// ─────────────────────────────────────────────────────────────────────────────

const getProfile = async (req, res) => {
  try {
    const { userId } = req.body;
    const userData = await userModel.findById(userId).select('-password');
    res.json({ success: true, userData });
  } catch (error) {
    console.log(error);
    res.json({ success: false, message: error.message });
  }
};

const updateProfile = async (req, res) => {
  try {
    const { userId, name, phone, address, dob, gender } = req.body;
    const imageFile = req.file;

    // Only name and phone are truly required; gender/dob/address are optional
    if (!name || !phone)
      return res.json({ success: false, message: 'Name and phone are required' });
    const normalizedPhone = normalizeIndianPhone(phone);
    if (!normalizedPhone)
      return res.json({ success: false, message: 'Please enter a valid 10-digit mobile number' });

    const updateData = {
      name,
      phone: normalizedPhone,
      address: address ? JSON.parse(address) : { line1: '', line2: '' },
      dob: dob || '',
      gender: gender || 'Not Selected',
    };

    await userModel.findByIdAndUpdate(userId, updateData);

    if (imageFile && imageFile.path) {
      const { secure_url } = await cloudinary.uploader.upload(imageFile.path, {
        resource_type: 'image',
      });
      await userModel.findByIdAndUpdate(userId, { image: secure_url });
    }

    res.json({ success: true, message: 'Profile Updated' });
  } catch (error) {
    console.log(error);
    res.json({ success: false, message: error.message });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// SERVICES  –  GET /api/user/services
// ─────────────────────────────────────────────────────────────────────────────

export const getServices = async (req, res) => {
  try {
    const { default: ServiceCategory } = await import('../models/ServiceCategory.js');
    const { shopId, shopSlug } = req.query;

    let filter = { isActive: true };

    if (shopId) {
      filter.shopId = shopId;
    } else if (shopSlug) {
      // resolve slug → shopId
      const { default: shopModel } = await import('../models/shopModel.js');
      const shop = await shopModel.findOne({ slug: shopSlug, status: 'active' }).select('shopId').lean();
      if (shop) filter.shopId = shop.shopId;
    }

    const services = await ServiceCategory.find(filter).sort({ order: 1, name: 1 });
    res.json({ success: true, services });
  } catch (error) {
    console.error('getServices error:', error);
    res.json({ success: true, services: [] });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// AVAILABLE DATES  –  GET /api/user/available-dates/:docId
// ─────────────────────────────────────────────────────────────────────────────

export const getAvailableDates = async (req, res) => {
  try {
    const { docId } = req.params;
    const doctor = await doctorModel.findById(docId).select('available leaveDates shopId');
    if (!doctor) return res.json({ success: false, message: 'Stylist not found' });
    if (!doctor.available) return res.json({ success: false, message: 'Stylist is not available' });

    const shopId = doctor.shopId || 'SHOP001';
    let settings = await SlotSettings.findOne({ shopId });

    // Auto-seed default settings if none exist for this salon
    if (!settings) {
      settings = await SlotSettings.create({
        shopId,
        slotStartTime: '09:00',
        slotEndTime: '18:00',
        slotDuration: 30,
        breakTime: false,
        daysOpen: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
        maxAdvanceBookingDays: 30,
        minBookingTimeBeforeSlot: 1,
        advancePaymentRequired: false,
        advancePaymentPercentage: 100,
      });
      console.log('✅ Auto-seeded SlotSettings for shopId:', shopId);
    }

    const blockedDates = await BlockedDate.find({ shopId });
    const recurringHols = await RecurringHoliday.find({ shopId });
    const specialDays = await SpecialWorkingDay.find({ shopId });

    const toStr = (d) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    const blockedSet = new Set(blockedDates.map((b) => toStr(new Date(b.date))));
    const specialSet = new Set(specialDays.map((s) => toStr(new Date(s.date))));
    const leaveSet = new Set(doctor.leaveDates || []);

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const maxDays = settings.maxAdvanceBookingDays || 30;
    const result = [];

    for (let i = 0; i <= maxDays; i++) {
      const d = new Date(today);
      d.setDate(today.getDate() + i);
      const str = toStr(d);
      const day = d.toLocaleDateString('en-US', { weekday: 'long' });

      if (leaveSet.has(str)) continue;
      if (blockedSet.has(str)) continue;

      const isSpecial = specialSet.has(str);
      let isHoliday = false;
      for (const h of recurringHols) {
        if (h.type === 'weekly' && h.value === day) {
          isHoliday = true;
          break;
        }
        if (h.type === 'monthly' && h.value === String(d.getDate())) {
          isHoliday = true;
          break;
        }
      }
      if (isHoliday && !isSpecial) continue;
      if (!settings.daysOpen.includes(day) && !isSpecial) continue;

      result.push(str);
    }

    res.json({ success: true, dates: result });
  } catch (error) {
    console.error('❌ getAvailableDates:', error);
    res.json({ success: false, message: error.message });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// AVAILABLE SLOTS  –  GET /api/user/available-slots?date=&docId=
// ─────────────────────────────────────────────────────────────────────────────

export const getAvailableSlots = async (req, res) => {
  try {
    const { date, docId } = req.query;
    if (!date || !docId)
      return res.json({ success: false, message: 'Date and stylist ID are required' });

    const doctor = await doctorModel.findById(docId).select('available leaveDates shopId');
    if (!doctor) return res.json({ success: false, message: 'Stylist not found' });
    if (!doctor.available) return res.json({ success: false, message: 'Stylist is not available' });
    if ((doctor.leaveDates || []).includes(date))
      return res.json({ success: true, slots: [], message: 'Stylist is on leave on this date' });

    const shopId = doctor.shopId || 'SHOP001';
    let settings = await SlotSettings.findOne({ shopId });
    if (!settings) {
      settings = await SlotSettings.create({
        shopId,
        slotStartTime: '09:00',
        slotEndTime: '18:00',
        slotDuration: 30,
        breakTime: false,
        daysOpen: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
        maxAdvanceBookingDays: 30,
        minBookingTimeBeforeSlot: 1,
        advancePaymentRequired: false,
        advancePaymentPercentage: 100,
      });
    }

    const { slots: allSlots, error } = await generateAvailableSlots(date, settings, docId);
    if (error && allSlots.length === 0) return res.json({ success: false, message: error });

    // Single query for all booked slots on this date — avoids N sequential DB calls
    const booked = await appointmentModel.find({
      $or: [
        { doctorId: docId, slotDate: date, cancelled: false },
        { docId:    docId, slotDate: date, cancelled: false },
      ],
    }).select('slotTime').lean();
    const bookedTimes = new Set(booked.map((a) => a.slotTime));
    const free = allSlots.filter((slot) => !bookedTimes.has(slot.startTime));

    res.json({ success: true, slots: free });
  } catch (error) {
    console.error('❌ getAvailableSlots:', error);
    res.json({ success: false, message: error.message });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// BOOK APPOINTMENT  –  POST /api/user/book-appointment
// ✅ Sends booking confirmation to: User + Admin
// ─────────────────────────────────────────────────────────────────────────────

export const bookAppointment = async (req, res) => {
  try {
    // req.userId is set by authUser BEFORE multer resets req.body
    const userId = req.userId || req.body.userId;
    const {
      docId,
      slotDate,
      slotTime,
      services,
      totalAmount,
      paidAmount,
      remainingAmount,
      paymentMethod,
      utrNumber,
      comboPackage: comboPackageRaw,
    } = req.body;

    // comboPackage may arrive as a JSON string (FormData) or object (JSON body)
    let comboPackage = null;
    if (comboPackageRaw) {
      try {
        comboPackage = typeof comboPackageRaw === 'string' ? JSON.parse(comboPackageRaw) : comboPackageRaw;
      } catch { comboPackage = null; }
    }

    // services may arrive as a JSON string (FormData) or array (JSON body)
    let parsedServices = [];
    if (Array.isArray(services)) {
      parsedServices = services;
    } else if (typeof services === 'string') {
      try { parsedServices = JSON.parse(services); } catch { parsedServices = []; }
    }

    console.log('📋 Booking attempt:', { userId, docId, slotDate, slotTime });

    if (!userId)
      return res.json({ success: false, message: 'User not authenticated. Please login again.' });
    if (!docId || !slotDate || !slotTime)
      return res.json({ success: false, message: 'Missing required booking details.' });

    const userData = await userModel.findById(userId).select('-password');
    if (!userData)
      return res.json({ success: false, message: 'User account not found. Please login again.' });

    const docData = await doctorModel.findById(docId).select('-password');
    if (!docData) return res.json({ success: false, message: 'Stylist not found.' });
    if (!docData.available)
      return res.json({ success: false, message: 'Stylist is not currently available.' });

    if ((docData.leaveDates || []).includes(slotDate))
      return res.json({
        success: false,
        message: 'The stylist is on leave on the selected date. Please choose another date.',
      });

    const slotFree = await isSlotAvailable(docId, slotDate, slotTime);
    if (!slotFree)
      return res.json({
        success: false,
        message: 'This slot was just taken. Please select another time.',
      });

    const finalAmount = Number(totalAmount) || docData.price || 0;
    const finalPaid = Number(paidAmount) || 0;
    const finalRemaining = Number(remainingAmount) || 0;

    // ── UPI payment verification pipeline ────────────────────────────────────────
    let paymentScreenshotUrl = '';
    let paymentVerified = false;

    let shopUpiId = '';
    if (paymentMethod === 'upi') {
      // Guard: payment integration must be enabled for this salon
      const shopForPayment = await shopModel.findOne({ shopId: docData.shopId }).select('paymentIntegrationEnabled upiId').lean();
      if (!shopForPayment?.paymentIntegrationEnabled) {
        return res.json({ success: false, message: 'Online payment is not enabled for this salon.' });
      }
      shopUpiId = shopForPayment?.upiId || '';

      // Screenshot required
      if (!req.file) {
        return res.json({ success: false, message: 'Payment screenshot is required to confirm UPI booking.' });
      }

      // Upload screenshot to Cloudinary
      const b64 = req.file.buffer.toString('base64');
      const dataUri = `data:${req.file.mimetype};base64,${b64}`;
      const uploadResult = await cloudinary.uploader.upload(dataUri, {
        folder: 'payment_screenshots',
        resource_type: 'image',
      });
      paymentScreenshotUrl = uploadResult.secure_url;

      paymentVerified = true;
    }

    const [sYear, sMonth, sDay] = slotDate.split('-').map(Number);
    const [sHour, sMinute] = slotTime.split(':').map(Number);
    const slotDateTime = new Date(sYear, sMonth - 1, sDay, sHour, sMinute, 0, 0);

    const newAppointment = await new appointmentModel({
      userId,
      doctorId: docId,
      docId,
      userData: {
        name: userData.name || '',
        email: userData.email || '',
        phone: userData.phone || '',
        image: userData.image || '',
      },
      docData: {
        name: docData.name,
        image: docData.image,
        specialty: docData.specialty,
        price: docData.price,
      },
      slotDate,
      slotTime,
      slotDateTime,
      services: parsedServices,
      packages: comboPackage ? [comboPackage] : [],
      amount: finalAmount,
      paidAmount: finalPaid,
      remainingAmount: finalRemaining,
      payment: paymentMethod === 'upi' ? true : finalPaid > 0,
      paymentMethod: paymentMethod || 'cash',
      paymentScreenshot: paymentScreenshotUrl,
      utrNumber: utrNumber ? utrNumber.trim().toUpperCase() : '',
      upiIdUsed: shopUpiId,
      paymentSubmittedAt: paymentMethod === 'upi' ? new Date() : null,
      paymentVerified,
      shopId: docData.shopId || 'SHOP001',
      date: Date.now(),
      // 4-digit OTP for admin to verify completion
      completionOtp: String(Math.floor(1000 + Math.random() * 9000)),
    }).save();

    // Mark slot booked in doctor's map
    const slots_booked =
      docData.slots_booked instanceof Map
        ? docData.slots_booked
        : new Map(Object.entries(docData.slots_booked || {}));
    const prev = slots_booked.get(slotDate) || [];
    prev.push(slotTime);
    slots_booked.set(slotDate, prev);
    await doctorModel.findByIdAndUpdate(docId, { slots_booked }, { runValidators: false });

    // Format for notifications
    const { dateStr, timeStr } = formatDisplayDate(slotDate, slotTime);

    // Resolve shop slug for deep-link
    const shopDoc = await shopModel.findOne({ shopId: docData.shopId }).lean();
    const shopSlug = shopDoc?.slug || '';
    const myApptLink = shopSlug ? `/${shopSlug}/my-appointments` : '/my-appointments';

    // ✅ Notify USER — booking confirmation (shopId ensures salon isolation)
    const userNotifBook = {
      title: 'Booking Confirmed!',
      message: `Your appointment with ${docData.name} is confirmed for ${dateStr} at ${timeStr}. We look forward to seeing you!`,
      type: 'info',
      read: false,
      link: myApptLink,
      createdAt: new Date(),
      shopId: docData.shopId || null,
    };
    await userModel.findByIdAndUpdate(userId, { $push: { notifications: userNotifBook } });
    emitToUser(userId.toString(), userNotifBook);

    // ✅ Notify ADMIN — new booking alert (shop-aware)
    const adminNotifBook = await AdminNotification.create({
      title: 'New Booking',
      message: `${userData.name} booked an appointment with ${docData.name} on ${dateStr} at ${timeStr}.`,
      type: 'booking_confirmed',
      appointmentId: newAppointment._id,
      shopId: docData.shopId || 'SHOP001',
    });
    emitToShop(docData.shopId || 'SHOP001', { ...adminNotifBook.toObject() });

    console.log('✅ Appointment booked:', newAppointment._id.toString());
    res.json({ success: true, message: 'Appointment Booked Successfully', completionOtp: newAppointment.completionOtp });
  } catch (error) {
    console.error('❌ bookAppointment error:', error.message);
    // E11000 = duplicate key — slot was booked by someone else between the check and save
    if (error.code === 11000) {
      return res.json({ success: false, message: 'This slot was just taken. Please go back and select another time.' });
    }
    res.json({ success: false, message: error.message });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// CANCEL APPOINTMENT  –  POST /api/user/cancel-appointment
// ✅ Sends cancellation notice to: User + Admin
// ─────────────────────────────────────────────────────────────────────────────

export const cancelAppointment = async (req, res) => {
  try {
    const { userId, appointmentId } = req.body;
    if (!appointmentId) return res.json({ success: false, message: 'Appointment ID required' });

    const appointment = await appointmentModel.findById(appointmentId);
    if (!appointment) return res.json({ success: false, message: 'Appointment not found' });

    if (appointment.userId.toString() !== userId.toString())
      return res.json({ success: false, message: 'Unauthorized action' });
    if (appointment.cancelled)
      return res.json({ success: false, message: 'Appointment already cancelled' });
    if (appointment.isCompleted)
      return res.json({ success: false, message: 'Cannot cancel completed appointment' });

    if (appointment.slotDateTime) {
      const hoursDiff = (new Date(appointment.slotDateTime) - new Date()) / 3600000;
      if (hoursDiff < 3)
        return res.json({
          success: false,
          message: 'Appointments can only be cancelled at least 3 hours before the scheduled time',
        });
    }

    appointment.cancelled = true;
    appointment.cancelledBy = 'user';
    appointment.cancellationReason = 'Cancelled by customer.';
    await appointment.save();

    // Release slot
    const doctorId = appointment.doctorId || appointment.docId;
    const doctor = await doctorModel.findById(doctorId);
    if (doctor) {
      const slots_booked =
        doctor.slots_booked instanceof Map
          ? doctor.slots_booked
          : new Map(Object.entries(doctor.slots_booked || {}));

      let t = appointment.slotTime || '';
      const m12 = t.match(/(\d+):(\d+)\s*(AM|PM)/i);
      if (m12) {
        let h = parseInt(m12[1]);
        if (m12[3].toUpperCase() === 'PM' && h !== 12) h += 12;
        if (m12[3].toUpperCase() === 'AM' && h === 12) h = 0;
        t = `${String(h).padStart(2, '0')}:${m12[2]}`;
      }
      const existing = slots_booked.get(appointment.slotDate) || [];
      slots_booked.set(
        appointment.slotDate,
        existing.filter((x) => x !== t)
      );
      await doctorModel.findByIdAndUpdate(doctorId, { slots_booked }, { runValidators: false });
    }

    const { dateStr, timeStr } = formatDisplayDate(appointment.slotDate, appointment.slotTime);
    const stylistName = appointment.docData?.name || 'your stylist';
    const userName = appointment.userData?.name || 'A customer';

    // Resolve shop slug for deep-link
    const cancelShopDoc = await shopModel.findOne({ shopId: appointment.shopId }).lean();
    const cancelShopSlug = cancelShopDoc?.slug || '';
    const cancelApptLink = cancelShopSlug ? `/${cancelShopSlug}/my-appointments` : '/my-appointments';

    // ✅ Notify USER — cancellation confirmation (shopId ensures salon isolation)
    await userModel.findByIdAndUpdate(userId, {
      $push: {
        notifications: {
          title: '❌ Appointment Cancelled',
          message: `Your appointment with ${stylistName} on ${dateStr} at ${timeStr} has been cancelled. You can rebook anytime.`,
          type: 'cancellation',
          read: false,
          link: cancelApptLink,
          createdAt: new Date(),
          shopId: appointment.shopId || null,
        },
      },
    });

    // ✅ Notify ADMIN — cancellation alert (shop-specific)
    const adminNotifCancel = await AdminNotification.create({
      title: 'Booking Cancelled by User',
      message: `${userName} cancelled their appointment with ${stylistName} on ${dateStr} at ${timeStr}.`,
      type: 'booking_cancelled',
      appointmentId: appointment._id,
      shopId: appointment.shopId || 'SHOP001',
    });
    emitToShop(appointment.shopId || 'SHOP001', { ...adminNotifCancel.toObject() });

    res.json({ success: true, message: 'Appointment cancelled successfully' });
  } catch (error) {
    console.error('❌ cancelAppointment error:', error);
    res.json({ success: false, message: error.message });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// LIST USER APPOINTMENTS
// ─────────────────────────────────────────────────────────────────────────────

const listAppointment = async (req, res) => {
  try {
    const { userId } = req.body;
    // shopId scoping: only return appointments for the salon the user is currently inside
    const shopId = req.query.shopId || null;
    const filter = shopId ? { userId, shopId } : { userId };
    const appointments = await appointmentModel.find(filter).sort({ createdAt: -1 });
    res.json({ success: true, appointments });
  } catch (error) {
    console.log(error);
    res.json({ success: false, message: error.message });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// STRIPE PAYMENT (test mode)
// ─────────────────────────────────────────────────────────────────────────────

const paymentStripe = async (req, res) => {
  try {
    const { appointmentId } = req.body;
    const { origin } = req.headers;

    const appt = await appointmentModel.findById(appointmentId);
    if (!appt || appt.cancelled)
      return res.json({ success: false, message: 'Appointment not found or cancelled' });

    const currency = (process.env.CURRENCY || 'INR').toLowerCase();

    const session = await stripeInstance.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: [
        {
          price_data: {
            currency,
            product_data: { name: `Salon Appointment — ${appt.slotDate} at ${appt.slotTime}` },
            unit_amount: Math.round(appt.amount * 100),
          },
          quantity: 1,
        },
      ],
      mode: 'payment',
      success_url: `${origin}/verify?success=true&appointmentId=${appt._id}`,
      cancel_url: `${origin}/verify?success=false&appointmentId=${appt._id}`,
    });

    res.json({ success: true, session_url: session.url });
  } catch (error) {
    console.log('Stripe error:', error.message);
    res.json({ success: false, message: error.message });
  }
};

const verifyStripe = async (req, res) => {
  try {
    const { appointmentId, success } = req.body;
    if (success === 'true' || success === true) {
      await appointmentModel.findByIdAndUpdate(appointmentId, { payment: true });
      return res.json({ success: true, message: 'Payment confirmed' });
    }
    res.json({ success: false, message: 'Payment cancelled' });
  } catch (error) {
    console.log(error);
    res.json({ success: false, message: error.message });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// RAZORPAY PAYMENT (test mode)
// ─────────────────────────────────────────────────────────────────────────────

const paymentRazorpay = async (req, res) => {
  try {
    const { appointmentId } = req.body;
    const appt = await appointmentModel.findById(appointmentId);
    if (!appt || appt.cancelled)
      return res.json({ success: false, message: 'Appointment not found or cancelled' });

    res.json({
      success: true,
      order: {
        id: `order_test_${Date.now()}`,
        amount: Math.round(appt.amount * 100),
        currency: process.env.CURRENCY || 'INR',
        receipt: appointmentId,
      },
    });
  } catch (error) {
    console.log(error);
    res.json({ success: false, message: error.message });
  }
};

const verifyRazorpay = async (req, res) => {
  try {
    const { appointmentId } = req.body;
    if (appointmentId) {
      await appointmentModel.findByIdAndUpdate(appointmentId, { payment: true });
    }
    res.json({ success: true, message: 'Payment verified' });
  } catch (error) {
    console.log(error);
    res.json({ success: false, message: error.message });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// USER NOTIFICATIONS
// ─────────────────────────────────────────────────────────────────────────────

export const getNotifications = async (req, res) => {
  try {
    const { userId } = req.body;
    // shopId scoping: client sends the current salon's shopId so only that salon's notifications are returned
    const shopId = req.body.shopId || req.query.shopId || null;

    const user = await userModel.findById(userId).select('notifications');
    if (!user) return res.json({ success: false, message: 'User not found' });

    let notifications = [...(user.notifications || [])];

    // Filter to this salon only when a shopId is provided
    if (shopId) {
      notifications = notifications.filter((n) => n.shopId === shopId);
    }

    notifications.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const unreadCount = notifications.filter((n) => !n.read).length;

    res.json({ success: true, notifications, unreadCount });
  } catch (error) {
    console.error('getNotifications error:', error);
    res.json({ success: false, message: error.message });
  }
};

export const markNotificationsRead = async (req, res) => {
  try {
    const { userId, notificationId, shopId } = req.body;
    const user = await userModel.findById(userId);
    if (!user) return res.json({ success: false, message: 'User not found' });

    if (notificationId) {
      const n = user.notifications.id(notificationId);
      if (n) {
        n.read = true;
        await user.save();
      }
    } else {
      // Mark all read — scope to this salon only when shopId is provided
      user.notifications.forEach((n) => {
        if (!shopId || n.shopId === shopId) n.read = true;
      });
      await user.save();
    }

    res.json({ success: true, message: 'Notifications marked as read' });
  } catch (error) {
    console.error('markNotificationsRead error:', error);
    res.json({ success: false, message: error.message });
  }
};
// ─────────────────────────────────────────────────────────────────────────────
// RESCHEDULE APPOINTMENT  –  POST /api/user/reschedule-appointment
// ✅ Sends reschedule confirmation to: User + Admin
// ─────────────────────────────────────────────────────────────────────────────

export const rescheduleAppointment = async (req, res) => {
  try {
    const { userId, appointmentId, slotDate, slotTime, oldSlotDate, oldSlotTime } = req.body;

    if (!appointmentId || !slotDate || !slotTime)
      return res.json({ success: false, message: 'Missing required fields' });

    const appointment = await appointmentModel.findById(appointmentId);
    if (!appointment)
      return res.json({ success: false, message: 'Appointment not found' });

    if (appointment.userId.toString() !== userId.toString())
      return res.json({ success: false, message: 'Unauthorized action' });

    if (appointment.isCompleted)
      return res.json({ success: false, message: 'Cannot reschedule a completed appointment' });

    // ── 3-hour rule (only for non-cancelled appointments) ──────────────────
    if (!appointment.cancelled && appointment.slotDateTime) {
      const hoursDiff = (new Date(appointment.slotDateTime) - new Date()) / 3600000;
      if (hoursDiff < 3)
        return res.json({
          success: false,
          message: 'Appointments can only be rescheduled at least 3 hours before the scheduled time',
        });
    }

    // ── Check new slot is free ─────────────────────────────────────────────
    const doctorId = appointment.doctorId || appointment.docId;
    const slotFree = await isSlotAvailable(doctorId, slotDate, slotTime);
    if (!slotFree)
      return res.json({
        success: false,
        message: 'This slot was just taken. Please select another time.',
      });

    // ── Release OLD slot from doctor's map ────────────────────────────────
    const doctor = await doctorModel.findById(doctorId);
    if (doctor) {
      const slots_booked =
        doctor.slots_booked instanceof Map
          ? doctor.slots_booked
          : new Map(Object.entries(doctor.slots_booked || {}));

      const oldDate = oldSlotDate || appointment.slotDate;
      let oldTime = oldSlotTime || appointment.slotTime || '';

      // Normalise to HH:MM (24hr) in case it was stored as 12hr
      const m12 = oldTime.match(/(\d+):(\d+)\s*(AM|PM)/i);
      if (m12) {
        let h = parseInt(m12[1]);
        if (m12[3].toUpperCase() === 'PM' && h !== 12) h += 12;
        if (m12[3].toUpperCase() === 'AM' && h === 12) h = 0;
        oldTime = `${String(h).padStart(2, '0')}:${m12[2]}`;
      }

      const existing = slots_booked.get(oldDate) || [];
      slots_booked.set(oldDate, existing.filter((x) => x !== oldTime));

      // ── Book NEW slot ────────────────────────────────────────────────────
      const newSlots = slots_booked.get(slotDate) || [];
      newSlots.push(slotTime);
      slots_booked.set(slotDate, newSlots);

      await doctorModel.findByIdAndUpdate(doctorId, { slots_booked }, { runValidators: false });
    }

    // ── Build new slotDateTime ────────────────────────────────────────────
    const [sYear, sMonth, sDay] = slotDate.split('-').map(Number);
    const [sHour, sMinute] = slotTime.split(':').map(Number);
    const slotDateTime = new Date(sYear, sMonth - 1, sDay, sHour, sMinute, 0, 0);

    // ── Update appointment record ─────────────────────────────────────────
    appointment.slotDate = slotDate;
    appointment.slotTime = slotTime;
    appointment.slotDateTime = slotDateTime;
    appointment.cancelled = false;
    appointment.cancelledBy = null;
    appointment.cancellationReason = null;
    await appointment.save();

    // ── Notifications ─────────────────────────────────────────────────────
    const { dateStr, timeStr } = formatDisplayDate(slotDate, slotTime);
    const stylistName = appointment.docData?.name || 'your stylist';
    const userName = appointment.userData?.name || 'A customer';

    // Resolve shop slug for deep-link
    const reschedShopDoc = await shopModel.findOne({ shopId: appointment.shopId }).lean();
    const reschedShopSlug = reschedShopDoc?.slug || '';
    const reschedApptLink = reschedShopSlug ? `/${reschedShopSlug}/my-appointments` : '/my-appointments';

    // Notify USER
    await userModel.findByIdAndUpdate(userId, {
      $push: {
        notifications: {
          title: '🔄 Appointment Rescheduled',
          message: `Your appointment with ${stylistName} has been rescheduled to ${dateStr} at ${timeStr}.`,
          type: 'info',
          read: false,
          link: reschedApptLink,
          createdAt: new Date(),
        },
      },
    });

    // Notify ADMIN (shop-specific)
    const adminNotifReschedule = await AdminNotification.create({
      title: 'Appointment Rescheduled',
      message: `${userName} rescheduled their appointment with ${stylistName} to ${dateStr} at ${timeStr}.`,
      type: 'booking_rescheduled',
      appointmentId: appointment._id,
      shopId: appointment.shopId || 'SHOP001',
    });
    emitToShop(appointment.shopId || 'SHOP001', { ...adminNotifReschedule.toObject() });

    res.json({ success: true, message: 'Appointment rescheduled successfully!' });
  } catch (error) {
    console.error('❌ rescheduleAppointment error:', error);
    res.json({ success: false, message: error.message });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// EXPORTS
// ─────────────────────────────────────────────────────────────────────────────
export {
  loginUser,
  registerUser,
  getProfile,
  updateProfile,
  listAppointment,
  paymentRazorpay,
  verifyRazorpay,
  paymentStripe,
  verifyStripe,
};
