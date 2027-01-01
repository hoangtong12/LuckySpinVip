
import mongoose from 'mongoose';

// ==========================================
// USER MODEL
// ==========================================

const userSchema = new mongoose.Schema({
  username: {
    type: String,
    unique: true,
    required: true,
    trim: true,
    minlength: 3,
    maxlength: 32
  },

  passwordHash: {
    type: String,
    required: true
  },

  role: {
    type: String,
    enum: ['member', 'admin'],
    default: 'member'
  },

  apiKey: {
    type: String,
    unique: true,
    sparse: true
  },

  fullName: {
    type: String,
    default: ''
  },

  phone: {
    type: String,
    default: ''
  },

  address: {
    type: String,
    default: ''
  },

  telegramChatId: {
    type: String,
    default: '',
    index: true
  },

  telegramLinkCodeHash: {
    type: String,
    default: ''
  },

  telegramLinkCodeExpiresAt: {
    type: Date,
    default: null
  },

  balance: {
    type: Number,
    default: 0
  },

  lifetimeDeposits: {
    type: Number,
    default: 0
  },

  tierOverride: {
    type: String,
    default: ''
  },

  // Lượt quay miễn phí
  freeSpins: {
    type: Number,
    default: 0,
    min: 0
  },

  freeSpinExpiresAt: {
    type: Date,
    default: null
  },

  // Lượt quay đã mua
  paidSpins: {
    type: Number,
    default: 0,
    min: 0
  },

  // Ngày điểm danh Việt Nam
  lastCheckinDate: {
    type: String,
    default: ''
  },

  spinCreditsInitialized: {
    type: Boolean,
    default: false
  },

  createdAt: {
    type: Date,
    default: Date.now
  }

}, {
  timestamps: true
});


// ==========================================
// TRANSACTION MODEL
// ==========================================

const transactionSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },

  type: {
    type: String,
    enum: [
      'deposit',
      'withdrawal',
      'admin_credit',
      'admin_debit',
      'spin_purchase'
    ],
    required: true
  },

  amount: {
    type: Number,
    required: true,
    min: 1
  },

  status: {
    type: String,
    enum: [
      'pending',
      'processing',
      'success',
      'rejected',
      'expired'
    ],
    default: 'pending'
  },

  reference: {
    type: String,
    unique: true,
    sparse: true
  },

  note: {
    type: String,
    default: ''
  },

  expiresAt: Date,

  bankInfo: {
    type: Object,
    default: {}
  },

  createdAt: {
    type: Date,
    default: Date.now
  },

  processedAt: Date

}, {
  timestamps: true
});


// ==========================================
// PRIZE MODEL
// ==========================================

const prizeSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true
  },

  description: {
    type: String,
    default: ''
  },

  imageUrl: {
    type: String,
    default: ''
  },

  probability: {
    type: Number,
    required: true,
    min: 0,
    max: 100
  },

  stock: {
    type: Number,
    default: -1
  },

  active: {
    type: Boolean,
    default: true
  }

}, {
  timestamps: true
});


// ==========================================
// SPIN MODEL
// ==========================================

const spinSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },

  prize: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Prize'
  },

  prizeName: String,

  createdAt: {
    type: Date,
    default: Date.now
  }

}, {
  timestamps: true
});


// ==========================================
// ANNOUNCEMENT MODEL
// ==========================================

const announcementSchema = new mongoose.Schema({
  title: {
    type: String,
    default: 'THÔNG BÁO QUAN TRỌNG',
    maxlength: 150
  },

  content: {
    type: String,
    default: '',
    maxlength: 5000
  },

  active: {
    type: Boolean,
    default: false
  }

}, {
  timestamps: true
});


// ==========================================
// EXPORT MODELS
// ==========================================

export const User =
  mongoose.models.User ||
  mongoose.model('User', userSchema);

export const Transaction =
  mongoose.models.Transaction ||
  mongoose.model('Transaction', transactionSchema);

export const Prize =
  mongoose.models.Prize ||
  mongoose.model('Prize', prizeSchema);

export const Spin =
  mongoose.models.Spin ||
  mongoose.model('Spin', spinSchema);

export const Announcement =
  mongoose.models.Announcement ||
  mongoose.model('Announcement', announcementSchema);
