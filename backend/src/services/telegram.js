import fetch from 'node-fetch';

export async function sendTelegram(chatId, text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !chatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' })
    });
  } catch (err) {
    console.error('Telegram send failed:', err.message);
  }
}

export async function notifyAdmin(text) {
  await sendTelegram(process.env.TELEGRAM_ADMIN_CHAT_ID, `🔔 <b>LuckySpinVip</b>\n${text}`);
}
