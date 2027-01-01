
import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import rateLimit from 'express-rate-limit';

import {
  User,
  Transaction,
  Prize,
  Spin,
  Announcement
} from './models/index.js';

import { auth, adminOnly } from './middleware/auth.js';
import { notifyAdmin, sendTelegram } from './services/telegram.js';

const app = express();
const port = process.env.PORT || 5000;

const SPIN_PRICE = 10000;
const VIETNAM_TZ = 'Asia/Ho_Chi_Minh';

// ======================================================
// MIDDLEWARE
// ======================================================

app.use(cors({
  origin: process.env.CLIENT_URL
    ? process.env.CLIENT_URL.split(',').map(v => v.trim())
    : true
}));

app.use(express.json({ limit: '1mb' }));

app.use('/api/auth', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 50,
  standardHeaders: 'draft-8',
  legacyHeaders: false
}));

// ======================================================
// HELPERS
// ======================================================

const money = n => Math.round(Number(n));

const ref = prefix =>
  `${prefix}${Date.now()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

const tierFor = n =>
  n >= 50000000 ? 'Nhà phân phối'
    : n >= 10000000 ? 'Đại lý'
      : n >= 1000000 ? 'Cộng tác viên'
        : 'Thành viên';

const escapeHtml = value =>
  String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);

function vietnamDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: VIETNAM_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);

  const get = type => parts.find(p => p.type === type).value;

  return `${get('year')}-${get('month')}-${get('day')}`;
}

function nextVietnamMidnight(date = new Date()) {
  const [year, month, day] = vietnamDateKey(date)
    .split('-')
    .map(Number);

  return new Date(
    Date.UTC(year, month - 1, day + 1) - 7 * 60 * 60 * 1000
  );
}

function validFreeSpins(user, now = new Date()) {
  return user?.freeSpinExpiresAt &&
    new Date(user.freeSpinExpiresAt) > now
    ? Math.min(1, Math.max(0, Number(user.freeSpins || 0)))
    : 0;
}

const publicUser = u => ({
  id: u._id,
  username: u.username,
  role: u.role,
  apiKey: u.apiKey,
  fullName: u.fullName,
  phone: u.phone,
  address: u.address,
  telegramLinked: Boolean(u.telegramChatId),
  balance: u.balance,
  lifetimeDeposits: u.lifetimeDeposits,
  tier: u.tierOverride || tierFor(u.lifetimeDeposits),
  freeSpins: validFreeSpins(u),
  paidSpins: Number(u.paidSpins || 0),
  totalSpins: validFreeSpins(u) + Number(u.paidSpins || 0),
  createdAt: u.createdAt
});

// ======================================================
// SPIN CREDIT HELPERS
// ======================================================

async function ensureSpinCredits(userId) {
  const now = new Date();

  await User.findOneAndUpdate(
    {
      _id: userId,
      spinCreditsInitialized: { $ne: true }
    },
    {
      $set: {
        freeSpins: 1,
        freeSpinExpiresAt: nextVietnamMidnight(now),
        lastCheckinDate: vietnamDateKey(now),
        paidSpins: 0,
        spinCreditsInitialized: true
      }
    }
  );

  return User.findById(userId);
}

async function consumeSpinCredit(userId) {
  const now = new Date();

  const freeUser = await User.findOneAndUpdate(
    {
      _id: userId,
      freeSpins: { $gt: 0 },
      freeSpinExpiresAt: { $gt: now }
    },
    {
      $inc: { freeSpins: -1 }
    },
    { new: true }
  );

  if (freeUser) return 'free';

  const paidUser = await User.findOneAndUpdate(
    {
      _id: userId,
      paidSpins: { $gt: 0 }
    },
    {
      $inc: { paidSpins: -1 }
    },
    { new: true }
  );

  if (paidUser) return 'paid';

  return null;
}

async function refundSpinCredit(userId, type) {
  if (type === 'free') {
    await User.updateOne(
      { _id: userId },
      { $inc: { freeSpins: 1 } }
    );
  }

  if (type === 'paid') {
    await User.updateOne(
      { _id: userId },
      { $inc: { paidSpins: 1 } }
    );
  }
}

// ======================================================
// HEALTH CHECK
// ======================================================

app.get('/api/health', (_, res) => {
  res.json({
    success: true,
    service: 'LuckySpinVip API',
    status: 'running'
  });
});

// ======================================================
// AUTH: REGISTER
// ======================================================

app.post('/api/auth/register', async (req, res) => {
  try {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');

    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username) || password.length < 8) {
      return res.status(400).json({
        message: 'Tên tài khoản 3-32 ký tự; mật khẩu tối thiểu 8 ký tự.'
      });
    }

    if (await User.exists({ username })) {
      return res.status(409).json({
        message: 'Tên tài khoản đã tồn tại.'
      });
    }

    const now = new Date();

    const user = await User.create({
      username,
      passwordHash: await bcrypt.hash(password, 12),
      apiKey: `LSV-${crypto.randomBytes(18).toString('hex').toUpperCase()}`,
      freeSpins: 1,
      freeSpinExpiresAt: nextVietnamMidnight(now),
      lastCheckinDate: vietnamDateKey(now),
      paidSpins: 0,
      spinCreditsInitialized: true
    });

    await notifyAdmin(
      `👤 Thành viên mới: <b>${escapeHtml(username)}</b>`
    );

    const token = jwt.sign(
      { id: user._id },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.status(201).json({
      token,
      user: publicUser(user)
    });
  } catch (err) {
    console.error('Register error:', err);

    if (err.code === 11000) {
      return res.status(409).json({
        message: 'Tên tài khoản đã tồn tại.'
      });
    }

    res.status(500).json({
      message: 'Không thể đăng ký tài khoản.'
    });
  }
});

// ======================================================
// AUTH: LOGIN
// ======================================================

app.post('/api/auth/login', async (req, res) => {
  try {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');

    const user = await User.findOne({ username });

    if (!user || !await bcrypt.compare(password, user.passwordHash)) {
      return res.status(401).json({
        message: 'Tên đăng nhập hoặc mật khẩu không đúng.'
      });
    }

    await ensureSpinCredits(user._id);

    const refreshedUser = await User.findById(user._id);

    const token = jwt.sign(
      { id: refreshedUser._id },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      token,
      user: publicUser(refreshedUser)
    });
  } catch (err) {
    console.error('Login error:', err);

    res.status(500).json({
      message: 'Không thể đăng nhập.'
    });
  }
});

// ======================================================
// MEMBER PROFILE
// ======================================================

app.get('/api/me', auth, async (req, res) => {
  try {
    const user = await ensureSpinCredits(req.user._id);

    res.json({
      user: publicUser(user)
    });
  } catch (err) {
    console.error('Get profile error:', err);

    res.status(500).json({
      message: 'Không thể tải thông tin tài khoản.'
    });
  }
});

app.patch('/api/me/profile', auth, async (req, res) => {
  try {
    const fields = ['fullName', 'phone', 'address'];

    for (const field of fields) {
      if (req.body[field] !== undefined) {
        req.user[field] = String(req.body[field]).slice(0, 250);
      }
    }

    await req.user.save();

    res.json({
      user: publicUser(req.user)
    });
  } catch (err) {
    console.error('Profile update error:', err);

    res.status(500).json({
      message: 'Không thể cập nhật hồ sơ.'
    });
  }
});

app.post('/api/me/regenerate-key', auth, async (req, res) => {
  try {
    req.user.apiKey =
      `LSV-${crypto.randomBytes(18).toString('hex').toUpperCase()}`;

    await req.user.save();

    res.json({
      apiKey: req.user.apiKey
    });
  } catch (err) {
    console.error('Regenerate API key error:', err);

    res.status(500).json({
      message: 'Không thể tạo lại API Key.'
    });
  }
});

// ======================================================
// SPIN CREDITS: STATUS
// ======================================================

app.get('/api/me/spins', auth, async (req, res) => {
  try {
    const user = await ensureSpinCredits(req.user._id);
    const now = new Date();
    const freeSpins = validFreeSpins(user, now);
    const paidSpins = Number(user.paidSpins || 0);

    res.json({
      freeSpins,
      paidSpins,
      totalSpins: freeSpins + paidSpins,
      checkedInToday: user.lastCheckinDate === vietnamDateKey(now),
      freeSpinExpiresAt: user.freeSpinExpiresAt,
      spinPrice: SPIN_PRICE
    });
  } catch (err) {
    console.error('Spin status error:', err);

    res.status(500).json({
      message: 'Không thể tải số lượt quay.'
    });
  }
});

// ======================================================
// DAILY CHECK-IN
// ======================================================

app.post('/api/me/checkin', auth, async (req, res) => {
  try {
    const now = new Date();
    const today = vietnamDateKey(now);

    await ensureSpinCredits(req.user._id);

    const user = await User.findOneAndUpdate(
      {
        _id: req.user._id,
        lastCheckinDate: { $ne: today }
      },
      {
        $set: {
          freeSpins: 1,
          freeSpinExpiresAt: nextVietnamMidnight(now),
          lastCheckinDate: today,
          spinCreditsInitialized: true
        }
      },
      { new: true }
    );

    if (!user) {
      const current = await User.findById(req.user._id);

      return res.status(409).json({
        message: 'Bạn đã điểm danh hôm nay rồi.',
        checkedInToday: true,
        freeSpins: validFreeSpins(current),
        paidSpins: Number(current?.paidSpins || 0)
      });
    }

    res.json({
      success: true,
      message: 'Điểm danh thành công! Bạn nhận được 1 lượt quay miễn phí.',
      freeSpins: 1,
      paidSpins: Number(user.paidSpins || 0),
      checkedInToday: true,
      freeSpinExpiresAt: user.freeSpinExpiresAt
    });
  } catch (err) {
    console.error('Check-in error:', err);

    res.status(500).json({
      message: 'Không thể điểm danh. Vui lòng thử lại.'
    });
  }
});

// ======================================================
// PURCHASE SPIN
// ======================================================

app.post('/api/me/spins/purchase', auth, async (req, res) => {
  try {
    await ensureSpinCredits(req.user._id);

    const updatedUser = await User.findOneAndUpdate(
      {
        _id: req.user._id,
        balance: { $gte: SPIN_PRICE }
      },
      {
        $inc: {
          balance: -SPIN_PRICE,
          paidSpins: 1
        }
      },
      { new: true }
    );

    if (!updatedUser) {
      return res.status(400).json({
        message: 'Số dư ví không đủ. Vui lòng nạp thêm tiền.'
      });
    }

    try {
      await Transaction.create({
        user: updatedUser._id,
        type: 'spin_purchase',
        amount: SPIN_PRICE,
        status: 'success',
        reference: ref('LSVP'),
        note: 'Mua 1 lượt quay',
        processedAt: new Date()
      });
    } catch (transactionError) {
      await User.updateOne(
        { _id: updatedUser._id },
        {
          $inc: {
            balance: SPIN_PRICE,
            paidSpins: -1
          }
        }
      );

      throw transactionError;
    }

    res.json({
      success: true,
      message: 'Mua thành công 1 lượt quay với giá 10.000 VNĐ.',
      balance: updatedUser.balance,
      freeSpins: validFreeSpins(updatedUser),
      paidSpins: updatedUser.paidSpins,
      totalSpins:
        validFreeSpins(updatedUser) +
        Number(updatedUser.paidSpins || 0)
    });
  } catch (err) {
    console.error('Purchase spin error:', err);

    res.status(500).json({
      message: 'Không thể mua lượt quay.'
    });
  }
});

// ======================================================
// TELEGRAM: GENERATE LINK CODE
// ======================================================

app.post('/api/me/telegram/link-code', auth, async (req, res) => {
  try {
    if (req.user.telegramChatId) {
      return res.json({
        success: true,
        telegramLinked: true,
        message: 'Tài khoản Telegram đã được liên kết.'
      });
    }

    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const randomBytes = crypto.randomBytes(8);

    let shortCode = '';

    for (let i = 0; i < 8; i++) {
      shortCode += alphabet[randomBytes[i] % alphabet.length];
    }

    const code = `TG-${shortCode}`;

    const codeHash = crypto
      .createHash('sha256')
      .update(code)
      .digest('hex');

    req.user.telegramLinkCodeHash = codeHash;
    req.user.telegramLinkCodeExpiresAt =
      new Date(Date.now() + 10 * 60 * 1000);

    await req.user.save();

    res.json({
      success: true,
      telegramLinked: false,
      code,
      expiresIn: 600
    });
  } catch (err) {
    console.error('Telegram link-code error:', err);

    res.status(500).json({
      message: 'Không thể tạo mã liên kết Telegram.'
    });
  }
});

// ======================================================
// TELEGRAM WEBHOOK
// ======================================================

app.post('/api/telegram/webhook', async (req, res) => {
  try {
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET;

    if (
      !secret ||
      req.get('X-Telegram-Bot-Api-Secret-Token') !== secret
    ) {
      return res.sendStatus(401);
    }

    const message = req.body?.message;
    const chatId = message?.chat?.id;
    const text = String(message?.text || '').trim().toUpperCase();

    if (!chatId || !text) {
      return res.sendStatus(200);
    }

    if (/^\/START(?:@\w+)?$/.test(text)) {
      await sendTelegram(
        chatId,
        '👋 Chào mừng bạn đến với LuckySpinVip!\n\n' +
        'Để liên kết tài khoản:\n' +
        '1. Đăng nhập website LuckySpinVip.\n' +
        '2. Vào mục tài khoản và chọn Kết nối Telegram.\n' +
        '3. Sao chép mã TG-XXXXXXXX.\n' +
        '4. Gửi mã đó vào cuộc trò chuyện này.'
      );

      return res.sendStatus(200);
    }

    const match = text.match(/^TG-([A-HJ-NP-Z2-9]{8})$/);

    if (!match) {
      await sendTelegram(
        chatId,
        '❌ Mã không đúng định dạng.\n\n' +
        'Vui lòng gửi mã TG-XXXXXXXX được tạo trên website LuckySpinVip.'
      );

      return res.sendStatus(200);
    }

    const alreadyLinked = await User.findOne({
      telegramChatId: String(chatId)
    });

    if (alreadyLinked) {
      await sendTelegram(
        chatId,
        'Tài khoản Telegram này đã được liên kết với một tài khoản LuckySpinVip.'
      );

      return res.sendStatus(200);
    }

    const codeHash = crypto
      .createHash('sha256')
      .update(text)
      .digest('hex');

    const user = await User.findOneAndUpdate(
      {
        telegramLinkCodeHash: codeHash,
        telegramLinkCodeExpiresAt: { $gt: new Date() },
        $or: [
          { telegramChatId: '' },
          { telegramChatId: null },
          { telegramChatId: { $exists: false } }
        ]
      },
      {
        $set: {
          telegramChatId: String(chatId)
        },
        $unset: {
          telegramLinkCodeHash: 1,
          telegramLinkCodeExpiresAt: 1
        }
      },
      { new: true }
    );

    if (!user) {
      await sendTelegram(
        chatId,
        '❌ Mã không hợp lệ hoặc đã hết hạn.\n\n' +
        'Vui lòng quay lại website và tạo mã liên kết mới.'
      );

      return res.sendStatus(200);
    }

    await sendTelegram(
      chatId,
      `✅ <b>Liên kết Telegram thành công!</b>\n\n` +
      `Tài khoản: <b>${escapeHtml(user.username)}</b>\n\n` +
      'Bạn sẽ nhận thông báo từ LuckySpinVip qua Telegram này.'
    );

    return res.sendStatus(200);
  } catch (err) {
    console.error('Telegram webhook error:', err);
    return res.sendStatus(500);
  }
});

// ======================================================
// WALLET
// ======================================================

app.get('/api/wallet', auth, async (req, res) => {
  try {
    const transactions = await Transaction.find({
      user: req.user._id
    })
      .sort({ createdAt: -1 })
      .limit(100);

    res.json({
      balance: req.user.balance,
      lifetimeDeposits: req.user.lifetimeDeposits,
      transactions
    });
  } catch (err) {
    console.error('Wallet error:', err);

    res.status(500).json({
      message: 'Không thể tải ví tiền.'
    });
  }
});

// ======================================================
// CREATE DEPOSIT
// ======================================================

app.post('/api/wallet/deposits', auth, async (req, res) => {
  try {
    const amount = money(req.body.amount);

    if (
      !Number.isSafeInteger(amount) ||
      amount < 50000 ||
      amount > 500000000
    ) {
      return res.status(400).json({
        message: 'Số tiền nạp tối thiểu 50.000 VNĐ.'
      });
    }

    if (!process.env.BANK_ACCOUNT) {
      return res.status(500).json({
        message: 'Chưa cấu hình tài khoản ngân hàng.'
      });
    }

    const transaction = await Transaction.create({
      user: req.user._id,
      type: 'deposit',
      amount,
      status: 'pending',
      reference: ref('LSVD'),
      expiresAt: new Date(Date.now() + 120000),
      bankInfo: {
        bankId: process.env.BANK_ID || 'MB',
        account: process.env.BANK_ACCOUNT,
        accountName: process.env.BANK_ACCOUNT_NAME
      }
    });

    await notifyAdmin(
      `💳 Yêu cầu nạp tiền ${escapeHtml(req.user.username)}: ` +
      `${amount.toLocaleString('vi-VN')} VNĐ (chờ xác nhận)`
    );

    const qr =
      `https://img.vietqr.io/image/${encodeURIComponent(process.env.BANK_ID || 'MB')}` +
      `-${encodeURIComponent(process.env.BANK_ACCOUNT)}` +
      `-compact2.png?amount=${amount}` +
      `&addInfo=${encodeURIComponent(transaction.reference)}` +
      `&accountName=${encodeURIComponent(process.env.BANK_ACCOUNT_NAME || '')}`;

    res.status(201).json({
      transaction,
      qr
    });
  } catch (err) {
    console.error('Deposit error:', err);

    res.status(500).json({
      message: 'Không thể tạo yêu cầu nạp tiền.'
    });
  }
});

// ======================================================
// CREATE WITHDRAWAL
// ======================================================

app.post('/api/wallet/withdrawals', auth, async (req, res) => {
  try {
    const amount = money(req.body.amount);
    const bankName = String(req.body.bankName || '').trim();
    const account = String(req.body.account || '').trim();
    const accountName = String(req.body.accountName || '').trim();

    if (!Number.isSafeInteger(amount) || amount < 50000) {
      return res.status(400).json({
        message: 'Số tiền rút tối thiểu 50.000 VNĐ.'
      });
    }

    if (!bankName || !account || !accountName) {
      return res.status(400).json({
        message: 'Vui lòng nhập đầy đủ thông tin ngân hàng.'
      });
    }

    const updatedUser = await User.findOneAndUpdate(
      {
        _id: req.user._id,
        balance: { $gte: amount }
      },
      {
        $inc: { balance: -amount }
      },
      { new: true }
    );

    if (!updatedUser) {
      return res.status(400).json({
        message: 'Số dư không đủ.'
      });
    }

    let transaction;

    try {
      transaction = await Transaction.create({
        user: updatedUser._id,
        type: 'withdrawal',
        amount,
        status: 'pending',
        reference: ref('LSVW'),
        bankInfo: {
          bankName,
          account,
          accountName
        }
      });
    } catch (err) {
      await User.updateOne(
        { _id: updatedUser._id },
        { $inc: { balance: amount } }
      );

      throw err;
    }

    await notifyAdmin(
      `🏦 Yêu cầu rút tiền ${escapeHtml(req.user.username)}: ` +
      `${amount.toLocaleString('vi-VN')} VNĐ`
    );

    res.status(201).json({
      transaction,
      balance: updatedUser.balance
    });
  } catch (err) {
    console.error('Withdrawal error:', err);

    res.status(500).json({
      message: 'Không thể tạo yêu cầu rút tiền.'
    });
  }
});

// ======================================================
// PUBLIC PRIZES
// ======================================================

app.get('/api/prizes', async (_, res) => {
  try {
    const prizes = await Prize.find({
      active: true,
      $or: [
        { stock: { $lt: 0 } },
        { stock: { $gt: 0 } }
      ]
    }).sort({ createdAt: -1 });

    res.json(prizes.map(p => ({
      _id: p._id,
      name: p.name,
      description: p.description,
      imageUrl: p.imageUrl
    })));
  } catch (err) {
    console.error('Prize list error:', err);

    res.status(500).json({
      message: 'Không thể tải danh sách giải thưởng.'
    });
  }
});

// ======================================================
// SPIN
// ======================================================

app.post('/api/spins', auth, async (req, res) => {
  let reservedPrizeId = null;
  let consumedCreditType = null;
  let spinSaved = false;

  try {
    await ensureSpinCredits(req.user._id);

    const currentUser = await User.findById(req.user._id);

    if (
      validFreeSpins(currentUser) <= 0 &&
      Number(currentUser?.paidSpins || 0) <= 0
    ) {
      return res.status(402).json({
        message: 'Bạn đã hết lượt quay. Hãy điểm danh hoặc mua lượt với giá 10.000 VNĐ.'
      });
    }

    let chosen = null;

    for (let attempt = 0; attempt < 10; attempt++) {
      const prizes = await Prize.find({
        active: true,
        probability: { $gt: 0 },
        $or: [
          { stock: { $lt: 0 } },
          { stock: { $gt: 0 } }
        ]
      });

      if (!prizes.length) {
        return res.status(400).json({
          message: 'Hiện chưa có giải thưởng khả dụng hoặc giải thưởng đã hết hàng.'
        });
      }

      const totalWeight = prizes.reduce(
        (sum, prize) => sum + Number(prize.probability || 0),
        0
      );

      if (!Number.isFinite(totalWeight) || totalWeight <= 0) {
        return res.status(400).json({
          message: 'Tỷ lệ giải thưởng chưa được cấu hình hợp lệ.'
        });
      }

      let ticket =
        (crypto.randomInt(0, 1000000000) / 1000000000) * totalWeight;

      let selected = prizes[prizes.length - 1];

      for (const prize of prizes) {
        ticket -= Number(prize.probability || 0);

        if (ticket < 0) {
          selected = prize;
          break;
        }
      }

      if (Number(selected.stock) < 0) {
        chosen = selected;
        break;
      }

      const reserved = await Prize.findOneAndUpdate(
        {
          _id: selected._id,
          active: true,
          stock: { $gt: 0 }
        },
        {
          $inc: { stock: -1 }
        },
        { new: true }
      );

      if (reserved) {
        chosen = reserved;
        reservedPrizeId = reserved._id;
        break;
      }
    }

    if (!chosen) {
      return res.status(409).json({
        message: 'Giải thưởng vừa hết lượt. Vui lòng quay lại.'
      });
    }

    consumedCreditType = await consumeSpinCredit(req.user._id);

    if (!consumedCreditType) {
      if (reservedPrizeId) {
        await Prize.updateOne(
          { _id: reservedPrizeId },
          { $inc: { stock: 1 } }
        );

        reservedPrizeId = null;
      }

      return res.status(402).json({
        message: 'Bạn đã hết lượt quay. Hãy điểm danh hoặc mua lượt mới.'
      });
    }

    await Spin.create({
      user: req.user._id,
      prize: chosen._id,
      prizeName: chosen.name
    });

    spinSaved = true;
    consumedCreditType = null;
    reservedPrizeId = null;

    await notifyAdmin(
      `🎁 ${escapeHtml(req.user.username)} trúng: ` +
      `<b>${escapeHtml(chosen.name)}</b>`
    );

    if (req.user.telegramChatId) {
      await sendTelegram(
        req.user.telegramChatId,
        `🎉 Chúc mừng! Bạn trúng giải: ${escapeHtml(chosen.name)}`
      );
    }

    const updatedUser = await User.findById(req.user._id);

    res.json({
      prizeId: String(chosen._id),
      prize: chosen.name,
      description: chosen.description,
      imageUrl: chosen.imageUrl,
      freeSpins: validFreeSpins(updatedUser),
      paidSpins: Number(updatedUser?.paidSpins || 0),
      totalSpins:
        validFreeSpins(updatedUser) +
        Number(updatedUser?.paidSpins || 0)
    });
  } catch (err) {
    console.error('Spin error:', err);

    if (consumedCreditType && !spinSaved) {
      try {
        await refundSpinCredit(req.user._id, consumedCreditType);
      } catch (refundError) {
        console.error('Refund spin credit error:', refundError);
      }
    }

    if (reservedPrizeId) {
      try {
        await Prize.updateOne(
          { _id: reservedPrizeId },
          { $inc: { stock: 1 } }
        );
      } catch (restoreError) {
        console.error('Restore prize stock error:', restoreError);
      }
    }

    res.status(500).json({
      message: 'Không thể thực hiện vòng quay.'
    });
  }
});

// ======================================================
// SPIN HISTORY
// ======================================================

app.get('/api/history/spins', auth, async (req, res) => {
  try {
    const history = await Spin.find({
      user: req.user._id
    })
      .sort({ createdAt: -1 })
      .limit(100);

    res.json(history);
  } catch (err) {
    console.error('Spin history error:', err);

    res.status(500).json({
      message: 'Không thể tải lịch sử vòng quay.'
    });
  }
});

// ======================================================
// PUBLIC ANNOUNCEMENT
// ======================================================

app.get('/api/announcement', async (_, res) => {
  try {
    const announcement = await Announcement.findOne();

    res.json({
      announcement: announcement && announcement.active
        ? announcement
        : null
    });
  } catch (err) {
    console.error('Announcement error:', err);

    res.status(500).json({
      message: 'Không thể tải thông báo.'
    });
  }
});

// ======================================================
// ADMIN MIDDLEWARE
// ======================================================

app.use('/api/admin', auth, adminOnly);

// ======================================================
// ADMIN ANNOUNCEMENT
// ======================================================

app.get('/api/admin/announcement', async (_, res) => {
  try {
    let announcement = await Announcement.findOne();

    if (!announcement) {
      announcement = await Announcement.create({
        title: 'THÔNG BÁO QUAN TRỌNG',
        content: '',
        active: false
      });
    }

    res.json(announcement);
  } catch (err) {
    console.error('Get admin announcement error:', err);

    res.status(500).json({
      message: 'Không thể tải thông báo.'
    });
  }
});

app.put('/api/admin/announcement', async (req, res) => {
  try {
    const title = String(req.body.title || '').trim();
    const content = String(req.body.content || '');

    if (typeof req.body.active !== 'boolean') {
      return res.status(400).json({
        message: 'Trạng thái thông báo không hợp lệ.'
      });
    }

    const active = req.body.active;

    if (!title) {
      return res.status(400).json({
        message: 'Vui lòng nhập tiêu đề thông báo.'
      });
    }

    if (title.length > 150 || content.length > 5000) {
      return res.status(400).json({
        message: 'Tiêu đề hoặc nội dung quá dài.'
      });
    }

    let announcement = await Announcement.findOne();

    if (!announcement) {
      announcement = new Announcement();
    }

    announcement.title = title;
    announcement.content = content;
    announcement.active = active;

    await announcement.save();

    res.json({
      success: true,
      message: 'Đã lưu thông báo.',
      announcement
    });
  } catch (err) {
    console.error('Save announcement error:', err);

    res.status(500).json({
      message: 'Không thể lưu thông báo.'
    });
  }
});

// ======================================================
// ADMIN SUMMARY
// ======================================================

app.get('/api/admin/summary', async (_, res) => {
  try {
    const [users, deposits, withdrawals, spins] = await Promise.all([
      User.countDocuments({ role: 'member' }),

      Transaction.aggregate([
        {
          $match: {
            type: 'deposit',
            status: 'success'
          }
        },
        {
          $group: {
            _id: null,
            total: { $sum: '$amount' }
          }
        }
      ]),

      Transaction.countDocuments({
        type: 'withdrawal',
        status: 'pending'
      }),

      Spin.countDocuments()
    ]);

    res.json({
      users,
      deposits: deposits[0]?.total || 0,
      pendingWithdrawals: withdrawals,
      spins
    });
  } catch (err) {
    console.error('Admin summary error:', err);

    res.status(500).json({
      message: 'Không thể tải thống kê.'
    });
  }
});

// ======================================================
// ADMIN USERS
// ======================================================

app.get('/api/admin/users', async (req, res) => {
  try {
    const q = String(req.query.q || '');

    const users = await User.find({
      username: {
        $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        $options: 'i'
      }
    })
      .sort({ createdAt: -1 })
      .limit(200);

    res.json(users.map(publicUser));
  } catch (err) {
    console.error('Admin users error:', err);

    res.status(500).json({
      message: 'Không thể tải danh sách thành viên.'
    });
  }
});

app.get('/api/admin/users/:id', async (req, res) => {
  try {
    const user = await User.findById(req.params.id);

    if (!user) {
      return res.status(404).json({
        message: 'Không tìm thấy thành viên.'
      });
    }

    const [transactions, spins] = await Promise.all([
      Transaction.find({ user: user._id }).sort({ createdAt: -1 }),
      Spin.find({ user: user._id }).sort({ createdAt: -1 })
    ]);

    res.json({
      user: publicUser(user),
      transactions,
      spins
    });
  } catch (err) {
    console.error('Admin user detail error:', err);

    res.status(500).json({
      message: 'Không thể tải thông tin thành viên.'
    });
  }
});

app.patch('/api/admin/users/:id', async (req, res) => {
  try {
    const user = await User.findById(req.params.id);

    if (!user) {
      return res.status(404).json({
        message: 'Không tìm thấy thành viên.'
      });
    }

    if (req.body.tier !== undefined) {
      user.tierOverride = String(req.body.tier);
    }

    if (req.body.fullName !== undefined) {
      user.fullName = String(req.body.fullName);
    }

    if (req.body.phone !== undefined) {
      user.phone = String(req.body.phone);
    }

    if (req.body.address !== undefined) {
      user.address = String(req.body.address);
    }

    await user.save();

    await notifyAdmin(
      `🛠 Admin cập nhật hồ sơ/cấp bậc: ${escapeHtml(user.username)}`
    );

    res.json({
      user: publicUser(user)
    });
  } catch (err) {
    console.error('Admin update user error:', err);

    res.status(500).json({
      message: 'Không thể cập nhật thành viên.'
    });
  }
});

// ======================================================
// ADMIN ADJUST BALANCE
// ======================================================

app.post('/api/admin/users/:id/adjust-balance', async (req, res) => {
  try {
    const amount = money(req.body.amount);
    const direction = req.body.direction;

    if (
      !Number.isSafeInteger(amount) ||
      amount <= 0 ||
      !['credit', 'debit'].includes(direction)
    ) {
      return res.status(400).json({
        message: 'Dữ liệu điều chỉnh không hợp lệ.'
      });
    }

    const user = await User.findById(req.params.id);

    if (!user) {
      return res.status(404).json({
        message: 'Không tìm thấy thành viên.'
      });
    }

    if (direction === 'debit' && user.balance < amount) {
      return res.status(400).json({
        message: 'Số dư thành viên không đủ.'
      });
    }

    user.balance += direction === 'credit' ? amount : -amount;
    await user.save();

    await Transaction.create({
      user: user._id,
      type: direction === 'credit' ? 'admin_credit' : 'admin_debit',
      amount,
      status: 'success',
      reference: ref('LSVA'),
      note: String(req.body.note || 'Điều chỉnh bởi Admin'),
      processedAt: new Date()
    });

    await notifyAdmin(
      `⚙️ Admin ${direction === 'credit' ? 'cộng' : 'trừ'} ` +
      `${amount.toLocaleString('vi-VN')} VNĐ cho ${escapeHtml(user.username)}`
    );

    if (user.telegramChatId) {
      await sendTelegram(
        user.telegramChatId,
        direction === 'credit'
          ? `💰 LuckySpinVip đã cộng ${amount.toLocaleString('vi-VN')} VNĐ vào số dư của bạn.`
          : `📌 LuckySpinVip đã trừ ${amount.toLocaleString('vi-VN')} VNĐ khỏi số dư của bạn.`
      );
    }

    res.json({
      user: publicUser(user)
    });
  } catch (err) {
    console.error('Adjust balance error:', err);

    res.status(500).json({
      message: 'Không thể điều chỉnh số dư.'
    });
  }
});

// ======================================================
// ADMIN TRANSACTIONS
// ======================================================

app.get('/api/admin/transactions', async (_, res) => {
  try {
    const transactions = await Transaction.find()
      .populate('user', 'username')
      .sort({ createdAt: -1 })
      .limit(500);

    res.json(transactions);
  } catch (err) {
    console.error('Admin transactions error:', err);

    res.status(500).json({
      message: 'Không thể tải giao dịch.'
    });
  }
});

app.patch('/api/admin/transactions/:id', async (req, res) => {
  try {
    const tx = await Transaction.findById(req.params.id);

    if (!tx) {
      return res.status(404).json({
        message: 'Không tìm thấy giao dịch.'
      });
    }

    const newStatus = req.body.status;

    if (!['success', 'rejected', 'processing'].includes(newStatus)) {
      return res.status(400).json({
        message: 'Trạng thái không hợp lệ.'
      });
    }

    // Chặn xử lý lại giao dịch đã hoàn tất hoặc đã bị từ chối.
    if (!['pending', 'processing'].includes(tx.status)) {
      return res.status(409).json({
        message: 'Giao dịch đã được hoàn tất hoặc từ chối trước đó.'
      });
    }

    const user = await User.findById(tx.user);

    if (!user) {
      return res.status(404).json({
        message: 'Không tìm thấy thành viên của giao dịch.'
      });
    }

    // Cộng tiền nạp khi giao dịch chuyển sang thành công.
    if (tx.type === 'deposit' && newStatus === 'success') {
      user.balance += tx.amount;
      user.lifetimeDeposits += tx.amount;
      await user.save();
    }

    // Hoàn tiền rút khi yêu cầu rút bị từ chối.
    if (tx.type === 'withdrawal' && newStatus === 'rejected') {
      user.balance += tx.amount;
      await user.save();
    }

    tx.status = newStatus;

    if (newStatus === 'success' || newStatus === 'rejected') {
      tx.processedAt = new Date();
    }

    await tx.save();

    if (user.telegramChatId) {
      await sendTelegram(
        user.telegramChatId,
        `Thông báo giao dịch ${escapeHtml(tx.reference)}: ${newStatus}`
      );
    }

    await notifyAdmin(
      `📋 Giao dịch ${escapeHtml(tx.reference)}: ${newStatus}`
    );

    res.json({
      success: true,
      transaction: tx
    });
  } catch (err) {
    console.error('Update transaction error:', err);

    res.status(500).json({
      message: 'Không thể cập nhật giao dịch.'
    });
  }
});

// ======================================================
// ADMIN PRIZES
// ======================================================

app.get('/api/admin/prizes', async (_, res) => {
  try {
    const prizes = await Prize.find()
      .sort({ createdAt: -1 });

    res.json(prizes);
  } catch (err) {
    console.error('Admin prize list error:', err);

    res.status(500).json({
      message: 'Không thể tải danh sách giải thưởng.'
    });
  }
});

app.post('/api/admin/prizes', async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const probability = Number(req.body.probability);
    const stock = Number(req.body.stock ?? -1);

    if (!name) {
      return res.status(400).json({
        message: 'Vui lòng nhập tên giải thưởng.'
      });
    }

    if (
      !Number.isFinite(probability) ||
      probability <= 0 ||
      probability > 100
    ) {
      return res.status(400).json({
        message: 'Tỷ lệ trúng phải lớn hơn 0 và không vượt quá 100%.'
      });
    }

    if (!Number.isInteger(stock) || stock < -1) {
      return res.status(400).json({
        message: 'Số lượng phải là số nguyên từ -1 trở lên.'
      });
    }

    const prize = await Prize.create({
      name,
      description: String(req.body.description || ''),
      imageUrl: String(req.body.imageUrl || ''),
      probability,
      stock,
      active: req.body.active !== false
    });

    res.status(201).json(prize);
  } catch (err) {
    console.error('Create prize error:', err);

    res.status(500).json({
      message: 'Không thể tạo giải thưởng.'
    });
  }
});

app.patch('/api/admin/prizes/:id', async (req, res) => {
  try {
    const updates = {};

    if (req.body.name !== undefined) {
      updates.name = String(req.body.name).trim();
    }

    if (req.body.description !== undefined) {
      updates.description = String(req.body.description);
    }

    if (req.body.imageUrl !== undefined) {
      updates.imageUrl = String(req.body.imageUrl);
    }

    if (req.body.probability !== undefined) {
      const probability = Number(req.body.probability);

      if (
        !Number.isFinite(probability) ||
        probability <= 0 ||
        probability > 100
      ) {
        return res.status(400).json({
          message: 'Tỷ lệ trúng phải lớn hơn 0 và không vượt quá 100%.'
        });
      }

      updates.probability = probability;
    }

    if (req.body.stock !== undefined) {
      const stock = Number(req.body.stock);

      if (!Number.isInteger(stock) || stock < -1) {
        return res.status(400).json({
          message: 'Số lượng phải là số nguyên từ -1 trở lên.'
        });
      }

      updates.stock = stock;
    }

    if (req.body.active !== undefined) {
      if (typeof req.body.active !== 'boolean') {
        return res.status(400).json({
          message: 'Trạng thái giải thưởng không hợp lệ.'
        });
      }

      updates.active = req.body.active;
    }

    const prize = await Prize.findByIdAndUpdate(
      req.params.id,
      { $set: updates },
      {
        new: true,
        runValidators: true
      }
    );

    if (!prize) {
      return res.status(404).json({
        message: 'Không tìm thấy giải thưởng.'
      });
    }

    res.json(prize);
  } catch (err) {
    console.error('Update prize error:', err);

    res.status(500).json({
      message: 'Không thể cập nhật giải thưởng.'
    });
  }
});

app.delete('/api/admin/prizes/:id', async (req, res) => {
  try {
    const prize = await Prize.findByIdAndDelete(req.params.id);

    if (!prize) {
      return res.status(404).json({
        message: 'Không tìm thấy giải thưởng.'
      });
    }

    res.json({
      success: true
    });
  } catch (err) {
    console.error('Delete prize error:', err);

    res.status(500).json({
      message: 'Không thể xóa giải thưởng.'
    });
  }
});

// ======================================================
// START SERVER
// ======================================================

async function bootstrap() {
  if (!process.env.MONGODB_URI) {
    throw new Error('Thiếu MONGODB_URI trong file .env');
  }

  if (!process.env.JWT_SECRET) {
    throw new Error('Thiếu JWT_SECRET trong file .env');
  }

  await mongoose.connect(process.env.MONGODB_URI);

  console.log('MongoDB connected');

  if (process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD) {
    const exists = await User.findOne({
      username: process.env.ADMIN_USERNAME
    });

    if (!exists) {
      await User.create({
        username: process.env.ADMIN_USERNAME,
        passwordHash: await bcrypt.hash(process.env.ADMIN_PASSWORD, 12),
        role: 'admin',
        apiKey: `LSV-ADMIN-${crypto.randomBytes(12).toString('hex').toUpperCase()}`
      });

      console.log('Admin account created');
    }
  }

  app.listen(port, () => {
    console.log(`LuckySpinVip API listening on ${port}`);
  });
}

bootstrap().catch(err => {
  console.error('Startup failed:', err);
  process.exit(1);
});
