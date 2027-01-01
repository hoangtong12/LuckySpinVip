# LuckySpinVip

Starter full-stack project for a black-and-gold prize promotion platform.

## Included
- React/Vite frontend with registration, login, dashboard, wallet, profile, spin history and admin views.
- Express + MongoDB backend with JWT authentication, bcrypt password hashing, API keys, member tiers, wallet ledger, deposit/withdraw requests, prize management and admin actions.
- VietQR image URL generation for MB Bank account `999902999903`, account holder `DINH SY HUY HOANG`.
- Telegram notification service for admin events and member-linked notifications.
- First-admin bootstrap from environment variables.

## Important production notes
This is a functional development baseline, not a certified payment or prize-promotion system.
- VietQR generation only creates a transfer QR. It does not prove that money arrived. Deposits remain `pending` until an authorized admin verifies them or a legitimate bank/payment-provider webhook is integrated.
- Do not mark deposits paid based on a screenshot or client request.
- Prize draws are configured server-side and recorded, but before public launch, have the draw mechanics, odds, free-entry route, wallet rules, and prize promotion reviewed for compliance with applicable Vietnamese law. Do not sell paid chances to win unless the required legal basis/authorization is confirmed.
- Configure HTTPS, backups, rate limits, monitoring, secret rotation, and a production-grade payment provider before launch.
- The initial admin is created from `ADMIN_USERNAME` and `ADMIN_PASSWORD`. Change the password immediately after first login.
- API keys are currently stored in the database for this development baseline; add hashed-key storage and a verified Telegram deep-link handshake before production. Telegram tokens and JWT secrets must never be placed in frontend code or committed to Git.

## Requirements
- Node.js 20+
- MongoDB 6+

## Run backend
```bash
cd backend
copy .env.example .env
# edit .env
npm install
npm run dev
```

## Run frontend
```bash
cd frontend
copy .env.example .env
npm install
npm run dev
```
Frontend: http://localhost:5173
Backend health: http://localhost:5000/api/health

## First admin
Set `ADMIN_USERNAME` and `ADMIN_PASSWORD` in `backend/.env`. On startup, the backend creates the admin account if it does not already exist.

## Telegram setup
1. Open https://t.me/BotFather and send `/newbot`.
2. Save the token in `TELEGRAM_BOT_TOKEN` in backend `.env`.
3. Set `TELEGRAM_ADMIN_CHAT_ID` to your own Telegram chat ID (obtain it by messaging your bot and checking a trusted getUpdates/chat-id helper or your bot logs).
4. Restart the backend.
5. In the website profile, a member can save their Telegram chat ID after starting the bot and use their API key to link. The current UI accepts a Telegram Chat ID as a convenience field; this is not proof of ownership. Before production, implement a one-time deep-link token handshake and verify ownership through Telegram updates/webhook.

## Main routes
- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/me`
- `PATCH /api/me/profile`
- `POST /api/wallet/deposits`
- `GET /api/wallet`
- `POST /api/wallet/withdrawals`
- `GET /api/prizes`
- `POST /api/spins` (authenticated; promotion mechanics need legal review)
- Admin routes under `/api/admin/*`

## Tier rules
Lifetime confirmed deposits:
- Member: below 1,000,000 VND
- Collaborator: from 1,000,000 VND
- Agent: from 10,000,000 VND
- Distributor: from 50,000,000 VND

Admin can override the displayed tier manually. Automatic tier is recalculated from confirmed deposits unless an admin override is active.
