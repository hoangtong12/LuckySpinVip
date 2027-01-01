
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Crown, Wallet, Gift, History, User, Shield, LogOut, Send,
  RefreshCw, Plus, ArrowUpFromLine, Copy, Users, Trash2, Bell
} from 'lucide-react';
import './style.css';

const API = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

const money = n =>
  new Intl.NumberFormat('vi-VN').format(n || 0) + ' ₫';

function App() {
  const [token, setToken] = useState(localStorage.getItem('lsv_token') || '');
  const [user, setUser] = useState(
    JSON.parse(localStorage.getItem('lsv_user') || 'null')
  );

  const [page, setPage] = useState('home');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [register, setRegister] = useState(false);

  const [wallet, setWallet] = useState({ balance: 0, transactions: [] });
  const [prizes, setPrizes] = useState([]);
  const [adminPrizes, setAdminPrizes] = useState([]);
  const [spins, setSpins] = useState([]);

  const [wheelRotation, setWheelRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [spinResult, setSpinResult] = useState(null);

  const [amount, setAmount] = useState('50000');
  const [qr, setQr] = useState(null);
  const [profile, setProfile] = useState({});

  const [users, setUsers] = useState([]);
  const [adminSummary, setAdminSummary] = useState({});

  const [prizeForm, setPrizeForm] = useState({
    name: '',
    probability: 0,
    stock: -1,
    description: '',
    imageUrl: ''
  });

  const [telegramLink, setTelegramLink] = useState('');
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [deletingPrize, setDeletingPrize] = useState('');

  // QUẢN LÝ THÔNG BÁO
  const [announcement, setAnnouncement] = useState(null);
  const [adminAnnouncement, setAdminAnnouncement] = useState({
    title: 'THÔNG BÁO QUAN TRỌNG',
    content: '',
    active: false
  });
  const [announcementDismissed, setAnnouncementDismissed] = useState(false);
  const [savingAnnouncement, setSavingAnnouncement] = useState(false);

  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: 'Bearer ' + token } : {})
  };

  async function api(path, opts = {}) {
    const response = await fetch(API + path, {
      ...opts,
      headers: { ...headers, ...opts.headers }
    });

    const raw = await response.text();

    let data = {};
    try {
      data = JSON.parse(raw);
    } catch {
      data = {};
    }

    if (!response.ok) {
      throw Error(
        data.message ||
        data.error ||
        raw ||
        `Lỗi máy chủ HTTP ${response.status}`
      );
    }

    return data;
  }

  // TẢI THÔNG BÁO CÔNG KHAI
  async function loadAnnouncement() {
    try {
      const response = await fetch(API + '/announcement');
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || 'Không thể tải thông báo.');
      }

      const nextAnnouncement = data.announcement || null;

      setAnnouncement(current => {
        const oldVersion = current?.updatedAt || '';
        const newVersion = nextAnnouncement?.updatedAt || '';

        if (
          current?._id !== nextAnnouncement?._id ||
          oldVersion !== newVersion
        ) {
          setAnnouncementDismissed(false);
        }

        return nextAnnouncement;
      });
    } catch (e) {
      console.error('Lỗi tải thông báo:', e);
    }
  }

  async function refresh() {
    if (!token) return;

    try {
      const m = await api('/me');

      setUser(m.user);
      localStorage.setItem('lsv_user', JSON.stringify(m.user));

      const w = await api('/wallet');
      setWallet(w);

      setPrizes(await api('/prizes'));
      setSpins(await api('/history/spins'));
      setProfile(m.user);

      if (m.user.role === 'admin') {
        setUsers(await api('/admin/users'));
        setAdminSummary(await api('/admin/summary'));
        setAdminPrizes(await api('/admin/prizes'));

        try {
          const announcementData = await api('/admin/announcement');

          const savedAnnouncement = announcementData.announcement || announcementData;

          setAdminAnnouncement({
            title: savedAnnouncement.title || 'THÔNG BÁO QUAN TRỌNG',
            content: savedAnnouncement.content || '',
            active: savedAnnouncement.active === true
          });
        } catch (e) {
          console.error('Không tải được cấu hình thông báo:', e);
        }
      } else {
        setAdminPrizes([]);
      }
    } catch (e) {
      setError(e.message);
    }
  }

  useEffect(() => {
    refresh();
  }, [token]);

  // TỰ ĐỘNG KIỂM TRA THÔNG BÁO
  useEffect(() => {
    loadAnnouncement();

    const timer = setInterval(() => {
      loadAnnouncement();
    }, 30000);

    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!qr) return;

    const timer = setTimeout(() => setQr(null), 120000);
    return () => clearTimeout(timer);
  }, [qr]);

  async function submitAuth(e) {
    e.preventDefault();
    setBusy(true);
    setError('');

    try {
      const data = await api('/auth/' + (register ? 'register' : 'login'), {
        method: 'POST',
        body: JSON.stringify({ username, password })
      });

      setToken(data.token);
      setUser(data.user);

      localStorage.setItem('lsv_token', data.token);
      localStorage.setItem('lsv_user', JSON.stringify(data.user));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function logout() {
    localStorage.removeItem('lsv_token');
    localStorage.removeItem('lsv_user');

    setToken('');
    setUser(null);
    setPage('home');
    setTelegramLink('');
  }

  async function deposit() {
    try {
      const data = await api('/wallet/deposits', {
        method: 'POST',
        body: JSON.stringify({ amount: Number(amount) })
      });

      setQr(data);
      setError('');
      await refresh();
    } catch (e) {
      setError(e.message);
    }
  }

  async function spin() {
    if (spinning) return;

    if (!prizes.length) {
      setError('Hiện chưa có giải thưởng khả dụng.');
      return;
    }

    setSpinning(true);
    setSpinResult(null);
    setError('');

    try {
      const data = await api('/spins', {
        method: 'POST',
        body: '{}'
      });

      const index = prizes.findIndex(
        p => String(p._id) === String(data.prizeId)
      );

      if (index < 0) {
        throw new Error(
          'Không tìm thấy phần thưởng trên vòng quay. Vui lòng tải lại trang.'
        );
      }

      const segment = 360 / prizes.length;
      const centerAngle = (index + 0.5) * segment;

      setWheelRotation(current => {
        const currentAngle = ((current % 360) + 360) % 360;
        const targetAngle =
          (360 - ((centerAngle + currentAngle) % 360)) % 360;

        return current + 2160 + targetAngle;
      });

      setSpinResult(data);

      setTimeout(async () => {
        setSpinning(false);
        await refresh();
      }, 5200);

    } catch (e) {
      setSpinning(false);
      setError(e.message);
    }
  }

  async function saveProfile(e) {
    e.preventDefault();

    try {
      const data = {
        fullName: profile.fullName || '',
        phone: profile.phone || '',
        address: profile.address || ''
      };

      const result = await api('/me/profile', {
        method: 'PATCH',
        body: JSON.stringify(data)
      });

      setUser(result.user);
      setProfile(result.user);
      localStorage.setItem('lsv_user', JSON.stringify(result.user));
      setError('Đã lưu thông tin thành công.');
    } catch (e) {
      setError(e.message);
    }
  }

  async function createTelegramLink() {
    setTelegramBusy(true);
    setError('');
    setTelegramLink('');

    try {
      const data = await api('/me/telegram/link-code', {
        method: 'POST'
      });

      if (data.telegramLinked) {
        const updatedUser = { ...user, telegramLinked: true };

        setUser(updatedUser);
        localStorage.setItem('lsv_user', JSON.stringify(updatedUser));

        setError('Tài khoản Telegram đã được liên kết.');
        return;
      }

      if (!data.code) {
        throw new Error('Máy chủ chưa trả về mã Telegram.');
      }

      setTelegramLink(data.code);
    } catch (e) {
      setError(e.message);
    } finally {
      setTelegramBusy(false);
    }
  }

  async function adminAdjust(id, direction) {
    const value = prompt('Nhập số tiền VNĐ:');

    if (!value) return;

    const number = Number(value);

    if (!Number.isSafeInteger(number) || number <= 0) {
      setError('Vui lòng nhập số tiền hợp lệ.');
      return;
    }

    try {
      await api(`/admin/users/${id}/adjust-balance`, {
        method: 'POST',
        body: JSON.stringify({
          amount: number,
          direction,
          note: 'Điều chỉnh bởi Admin'
        })
      });

      await refresh();
      setError('Đã điều chỉnh số dư thành công.');
    } catch (e) {
      setError(e.message);
    }
  }

  async function createPrize(e) {
    e.preventDefault();

    try {
      const payload = {
        ...prizeForm,
        probability: Number(prizeForm.probability),
        stock: Number(prizeForm.stock)
      };

      await api('/admin/prizes', {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      setPrizeForm({
        name: '',
        probability: 0,
        stock: -1,
        description: '',
        imageUrl: ''
      });

      await refresh();
      setError('Đã thêm giải thưởng thành công.');
    } catch (e) {
      setError(e.message);
    }
  }

  async function deletePrize(id, name) {
    const confirmed = window.confirm(
      `Bạn có chắc chắn muốn xóa giải thưởng "${name}" không?\n\nThao tác này không thể hoàn tác.`
    );

    if (!confirmed) return;

    setDeletingPrize(id);
    setError('');

    try {
      await api(`/admin/prizes/${id}`, {
        method: 'DELETE'
      });

      await refresh();
      setError(`Đã xóa giải thưởng "${name}" thành công.`);
    } catch (e) {
      setError(e.message);
    } finally {
      setDeletingPrize('');
    }
  }

  // ADMIN LƯU THÔNG BÁO
  async function saveAnnouncement(e) {
    e.preventDefault();

    if (!adminAnnouncement.title.trim()) {
      setError('Vui lòng nhập tiêu đề thông báo.');
      return;
    }

    setSavingAnnouncement(true);
    setError('');

    try {
      const result = await api('/admin/announcement', {
        method: 'PUT',
        body: JSON.stringify({
          title: adminAnnouncement.title.trim(),
          content: adminAnnouncement.content,
          active: adminAnnouncement.active
        })
      });

      const saved = result.announcement || result;

      setAdminAnnouncement({
        title: saved.title || '',
        content: saved.content || '',
        active: saved.active === true
      });

      await loadAnnouncement();
      setAnnouncementDismissed(false);

      setError('Đã lưu thông báo thành công.');
    } catch (e) {
      setError(e.message);
    } finally {
      setSavingAnnouncement(false);
    }
  }

  // TẮT THÔNG BÁO TRONG 2 TIẾNG
  function snoozeAnnouncement() {
    if (!announcement?._id) return;

    const version = announcement.updatedAt || '';
    const key =
      `lsv_announcement_snooze_${announcement._id}_${version}`;

    localStorage.setItem(
      key,
      String(Date.now() + 2 * 60 * 60 * 1000)
    );

    setAnnouncementDismissed(true);
  }

  // ĐÓNG ĐẾN KHI TẢI LẠI TRANG
  function closeAnnouncement() {
    setAnnouncementDismissed(true);
  }

  if (!token) {
    return (
      <div className="auth">
        <div className="brand big">
          <Crown /> LuckySpin<span>Vip</span>
        </div>

        <div className="authbox">
          <div className="eyebrow">THE GOLDEN EXPERIENCE</div>

          <h1>{register ? 'Tạo tài khoản' : 'Chào mừng trở lại'}</h1>
          <p>Khám phá vận may của bạn.</p>

          <form onSubmit={submitAuth}>
            <label>Tên đăng nhập</label>
            <input
              value={username}
              onChange={e => setUsername(e.target.value)}
              required
              minLength="3"
            />

            <label>Mật khẩu</label>
            <input
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              required
              minLength="8"
            />

            <button className="gold full" disabled={busy}>
              {busy
                ? 'Đang xử lý...'
                : register
                  ? 'Đăng ký'
                  : 'Đăng nhập'}
            </button>
          </form>

          <p className="switch" onClick={() => setRegister(!register)}>
            {register
              ? 'Đã có tài khoản? Đăng nhập'
              : 'Chưa có tài khoản? Đăng ký ngay'}
          </p>

          {error && <div className="error">{error}</div>}
        </div>

        {/* POPUP THÔNG BÁO Ở TRANG ĐĂNG NHẬP */}
        <AnnouncementPopup
          announcement={announcement}
          dismissed={announcementDismissed}
          onSnooze={snoozeAnnouncement}
          onClose={closeAnnouncement}
        />
      </div>
    );
  }

  const nav = [
    ['home', 'Tổng quan', Crown],
    ['spin', 'Vòng quay', Gift],
    ['wallet', 'Ví của tôi', Wallet],
    ['history', 'Lịch sử', History],
    ['profile', 'Cá nhân', User],
    ...(user?.role === 'admin'
      ? [['admin', 'Quản trị', Shield]]
      : [])
  ];

  return (
    <div className="layout">
      <aside>
        <div className="brand">
          <Crown /> LuckySpin<span>Vip</span>
        </div>

        <div className="side-label">MENU CHÍNH</div>

        {nav.map(([id, label, Icon]) => (
          <button
            key={id}
            className={'nav ' + (page === id ? 'active' : '')}
            onClick={() => setPage(id)}
          >
            <Icon size={18} />
            {label}
          </button>
        ))}

        <div className="side-bottom">
          <div className="mini-tier">
            <Crown size={18} />
            <div>
              <b>{user?.tier}</b>
              <small>Hạng thành viên</small>
            </div>
          </div>

          <button className="nav" onClick={logout}>
            <LogOut size={18} />
            Đăng xuất
          </button>
        </div>
      </aside>

      <main>
        <header>
          <div>
            <div className="eyebrow">LUCKYSPINVIP / MEMBER AREA</div>
            <h2>{nav.find(n => n[0] === page)?.[1]}</h2>
          </div>

          <div className="userpill">
            <span className="avatar">
              {user?.username?.[0]?.toUpperCase()}
            </span>
            <div>
              <b>{user?.username}</b>
              <small>{user?.tier}</small>
            </div>
          </div>
        </header>

        {error && (
          <div className="notice">
            {error}
            <button onClick={() => setError('')}>×</button>
          </div>
        )}

        {page === 'home' && (
          <>
            <section className="hero">
              <div>
                <div className="eyebrow">WELCOME TO LUCKYSPINVIP</div>
                <h1>
                  Vận may
                  <br />
                  <em>tỏa sáng.</em>
                </h1>
                <p>
                  Trải nghiệm chương trình quay thưởng và khám phá
                  những phần quà hấp dẫn.
                </p>

                <button className="gold" onClick={() => setPage('spin')}>
                  Khám phá vòng quay <Gift size={17} />
                </button>
              </div>

              <div className="hero-wheel">
                <div className="wheel">
                  ✦
                  <span>
                    LUCKY
                    <br />
                    SPIN
                  </span>
                </div>
              </div>
            </section>

            <div className="stats">
              <div className="stat">
                <Wallet />
                <small>Số dư ví</small>
                <b>{money(user?.balance)}</b>
              </div>

              <div className="stat">
                <Crown />
                <small>Cấp thành viên</small>
                <b>{user?.tier}</b>
              </div>

              <div className="stat">
                <Gift />
                <small>Lượt trúng thưởng</small>
                <b>{spins.length}</b>
              </div>
            </div>

            <section className="panel">
              <h3>Giải thưởng nổi bật</h3>

              <div className="prizegrid">
                {prizes.slice(0, 4).map(p => (
                  <div className="prize" key={p._id}>
                    {p.imageUrl
                      ? <img src={p.imageUrl} alt={p.name} />
                      : <Gift />}
                    <b>{p.name}</b>
                    <small>{p.description}</small>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}

        {page === 'spin' && (
          <section className="panel spinpage">
            <div className="eyebrow">LUCKY MOMENTS · BIG REWARDS</div>

            <h1>Vòng quay may mắn</h1>

            <p>
              Hãy thử vận may và khám phá những phần quà hấp dẫn.
            </p>

            {prizes.length > 0 ? (
              <div className="spin-wheel-wrap">
                <div className="wheel-pointer">▼</div>

                <div
                  className="spin-wheel"
                  style={{
                    transform: `rotate(${wheelRotation}deg)`
                  }}
                >
                  <PrizeWheel prizes={prizes} />
                </div>
              </div>
            ) : (
              <div className="empty-wheel">
                <Gift size={45} />
                <p>Hiện chưa có giải thưởng khả dụng.</p>
              </div>
            )}

            <button
              className="gold spin-button"
              onClick={spin}
              disabled={spinning || prizes.length === 0}
            >
              {spinning ? 'ĐANG QUAY...' : 'QUAY THỬ MAY MẮN'}
              {!spinning && <Gift size={18} />}
            </button>

            <p className="muted">
              Kết quả được xác định và lưu bởi máy chủ.
            </p>

            {spinResult && !spinning && (
              <div className="spin-result">
                <div className="result-icon">
                  <Crown size={32} />
                </div>

                <div className="eyebrow">CHÚC MỪNG BẠN</div>

                <h2>{spinResult.prize}</h2>

                <p>{spinResult.description}</p>

                {spinResult.imageUrl && (
                  <img
                    src={spinResult.imageUrl}
                    alt={spinResult.prize}
                  />
                )}
              </div>
            )}

            <div className="prize-list-title">
              <h3>Danh sách phần thưởng</h3>
              <span>{prizes.length} phần thưởng</span>
            </div>

            <div className="prizegrid">
              {prizes.map(p => (
                <div className="prize" key={p._id}>
                  {p.imageUrl ? (
                    <img src={p.imageUrl} alt={p.name} />
                  ) : (
                    <Gift />
                  )}

                  <b>{p.name}</b>
                  <small>{p.description}</small>
                </div>
              ))}
            </div>
          </section>
        )}

        {page === 'wallet' && (
          <>
            <section className="balance">
              <small>SỐ DƯ HIỆN TẠI</small>
              <h1>{money(user?.balance)}</h1>
              <span>Giao dịch và quản lý ví LuckySpinVip</span>
            </section>

            <div className="cols">
              <section className="panel">
                <h3><Plus /> Nạp tiền VietQR</h3>

                <label>Số tiền (tối thiểu 50.000 VNĐ)</label>
                <input
                  type="number"
                  min="50000"
                  step="1000"
                  value={amount}
                  onChange={e => setAmount(e.target.value)}
                />

                <button className="gold" onClick={deposit}>
                  Tạo mã nạp tiền
                </button>

                {qr && (
                  <div className="qr">
                    <img src={qr.qr} alt="Mã QR nạp tiền" />
                    <b>{money(qr.transaction.amount)}</b>
                    <p>MB Bank · 999902999903</p>
                    <p>Nội dung: {qr.transaction.reference}</p>
                    <small>
                      Mã QR hết hạn sau 2 phút. Giao dịch vẫn được lưu
                      để đối soát.
                    </small>
                  </div>
                )}
              </section>

              <section className="panel">
                <h3><ArrowUpFromLine /> Yêu cầu rút tiền</h3>
                <p className="muted">
                  Gửi yêu cầu rút tiền sẽ khóa số dư tương ứng cho đến
                  khi Admin xử lý.
                </p>

                <form onSubmit={async e => {
                  e.preventDefault();

                  try {
                    await api('/wallet/withdrawals', {
                      method: 'POST',
                      body: JSON.stringify({
                        amount: Number(e.target.amount.value),
                        bankName: e.target.bank.value,
                        account: e.target.account.value,
                        accountName: e.target.holder.value
                      })
                    });

                    await refresh();
                    setError('Đã gửi yêu cầu rút tiền.');
                    e.target.reset();
                  } catch (x) {
                    setError(x.message);
                  }
                }}>
                  <label>Số tiền</label>
                  <input name="amount" type="number" min="50000" required />

                  <label>Ngân hàng</label>
                  <input name="bank" required />

                  <label>Số tài khoản</label>
                  <input name="account" required />

                  <label>Chủ tài khoản</label>
                  <input name="holder" required />

                  <button className="outline">Gửi yêu cầu</button>
                </form>
              </section>
            </div>
          </>
        )}

        {page === 'history' && (
          <section className="panel">
            <h3>Lịch sử giao dịch</h3>
            <Table rows={wallet.transactions || []} />
          </section>
        )}

        {page === 'profile' && (
          <div className="cols">
            <section className="panel">
              <h3>Thông tin cá nhân</h3>

              <form onSubmit={saveProfile}>
                <label>Họ và tên</label>
                <input
                  value={profile.fullName || ''}
                  onChange={e =>
                    setProfile({ ...profile, fullName: e.target.value })
                  }
                />

                <label>Số điện thoại</label>
                <input
                  value={profile.phone || ''}
                  onChange={e =>
                    setProfile({ ...profile, phone: e.target.value })
                  }
                />

                <label>Địa chỉ nhận thưởng</label>
                <input
                  value={profile.address || ''}
                  onChange={e =>
                    setProfile({ ...profile, address: e.target.value })
                  }
                />

                <button className="gold">Lưu thông tin</button>
              </form>
            </section>

            <section className="panel">
              <h3><Send size={19} /> Liên kết Telegram</h3>

              {user?.telegramLinked ? (
                <div className="telegram-status">
                  <div className="telegram-icon">✓</div>
                  <b>Tài khoản Telegram đã được liên kết</b>
                  <p>
                    Bạn sẽ nhận thông báo LuckySpinVip qua Telegram.
                  </p>
                </div>
              ) : (
                <div className="telegram-status">
                  <div className="telegram-icon">
                    <Send size={25} />
                  </div>

                  <b>Chưa liên kết Telegram</b>

                  <p>
                    Kết nối Telegram để nhận thông báo khi nạp tiền,
                    rút tiền, trúng thưởng và thay đổi số dư.
                  </p>

                  <button
                    className="gold"
                    disabled={telegramBusy}
                    onClick={createTelegramLink}
                  >
                    {telegramBusy
                      ? 'Đang tạo mã...'
                      : 'Tạo mã liên kết Telegram'}
                  </button>

                  {telegramLink && (
                    <div className="telegram-link">
                      <b>MÃ LIÊN KẾT TELEGRAM</b>

                      <div className="telegram-code">
                        {telegramLink}
                      </div>

                      <p>
                        Mã chỉ có hiệu lực trong 10 phút và chỉ sử dụng một lần.
                      </p>

                      <button
                        type="button"
                        className="outline"
                        onClick={() => {
                          navigator.clipboard.writeText(telegramLink);
                          setError('Đã sao chép mã Telegram.');
                        }}
                      >
                        <Copy size={16} /> Sao chép mã
                      </button>

                      <p>
                        Mở Telegram, tìm <b>@LuckySpinVip_bot</b>,
                        nhấn Start rồi gửi mã phía trên cho bot.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </section>

            <section className="panel">
              <h3>API Key kết nối</h3>

              <div className="key">{user?.apiKey}</div>

              <button
                className="outline"
                onClick={() => navigator.clipboard.writeText(user?.apiKey || '')}
              >
                <Copy size={16} /> Sao chép API Key
              </button>

              <p className="muted">
                Không chia sẻ API Key cho người khác.
              </p>

              <button
                className="outline"
                onClick={async () => {
                  if (!confirm('Tạo API Key mới? Key cũ sẽ mất hiệu lực.')) return;

                  try {
                    const data = await api('/me/regenerate-key', {
                      method: 'POST'
                    });

                    const updated = { ...user, apiKey: data.apiKey };
                    setUser(updated);
                    localStorage.setItem('lsv_user', JSON.stringify(updated));
                  } catch (e) {
                    setError(e.message);
                  }
                }}
              >
                <RefreshCw size={16} /> Tạo lại API Key
              </button>
            </section>
          </div>
        )}

        {page === 'admin' && user?.role === 'admin' && (
          <>
            <div className="stats">
              <div className="stat">
                <Users />
                <small>Thành viên</small>
                <b>{adminSummary.users || 0}</b>
              </div>

              <div className="stat">
                <Wallet />
                <small>Tổng nạp thành công</small>
                <b>{money(adminSummary.deposits)}</b>
              </div>

              <div className="stat">
                <ArrowUpFromLine />
                <small>Yêu cầu rút chờ duyệt</small>
                <b>{adminSummary.pendingWithdrawals || 0}</b>
              </div>

              <div className="stat">
                <Gift />
                <small>Lượt quay</small>
                <b>{adminSummary.spins || 0}</b>
              </div>
            </div>

            {/* QUẢN LÝ THÔNG BÁO */}
            <section className="panel">
              <h3><Bell size={20} /> Quản lý thông báo</h3>

              <p className="muted">
                Nội dung thông báo sẽ hiển thị ở chính giữa màn hình thành viên.
                Bạn có thể chỉnh sửa và bật hoặc tắt bất cứ lúc nào.
              </p>

              <form onSubmit={saveAnnouncement}>
                <label>Tiêu đề thông báo</label>

                <input
                  type="text"
                  maxLength="150"
                  placeholder="THÔNG BÁO QUAN TRỌNG"
                  value={adminAnnouncement.title}
                  onChange={e =>
                    setAdminAnnouncement({
                      ...adminAnnouncement,
                      title: e.target.value
                    })
                  }
                  required
                />

                <label>Nội dung thông báo</label>

                <textarea
                  rows="7"
                  maxLength="5000"
                  placeholder="Nhập nội dung thông báo tại đây..."
                  value={adminAnnouncement.content}
                  onChange={e =>
                    setAdminAnnouncement({
                      ...adminAnnouncement,
                      content: e.target.value
                    })
                  }
                  style={{
                    width: '100%',
                    minHeight: '150px',
                    resize: 'vertical',
                    padding: '14px',
                    borderRadius: '10px',
                    background: '#17140e',
                    color: '#f6df9b',
                    border: '1px solid #66502b',
                    font: 'inherit',
                    lineHeight: 1.7
                  }}
                />

                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  margin: '18px 0'
                }}>
                  <input
                    id="announcement-active"
                    type="checkbox"
                    checked={adminAnnouncement.active}
                    onChange={e =>
                      setAdminAnnouncement({
                        ...adminAnnouncement,
                        active: e.target.checked
                      })
                    }
                    style={{
                      width: '20px',
                      height: '20px',
                      accentColor: '#d8b45a'
                    }}
                  />

                  <label
                    htmlFor="announcement-active"
                    style={{ margin: 0, cursor: 'pointer' }}
                  >
                    Bật hiển thị thông báo cho thành viên
                  </label>
                </div>

                <button
                  className="gold"
                  type="submit"
                  disabled={savingAnnouncement}
                >
                  {savingAnnouncement ? 'Đang lưu...' : 'Lưu thông báo'}
                </button>
              </form>

              <div style={{
                marginTop: '18px',
                padding: '13px',
                borderRadius: '10px',
                background: '#17140e',
                border: '1px solid #66502b'
              }}>
                <b>Trạng thái hiện tại: </b>

                <span style={{
                  color: adminAnnouncement.active ? '#65d69a' : '#d8a0a0',
                  fontWeight: 700
                }}>
                  {adminAnnouncement.active ? 'ĐANG BẬT' : 'ĐANG TẮT'}
                </span>
              </div>
            </section>

            <section className="panel">
              <h3>Quản lý thành viên</h3>

              <div className="tablewrap">
                <table>
                  <thead>
                    <tr>
                      <th>Tài khoản</th>
                      <th>Cấp</th>
                      <th>Số dư</th>
                      <th>Tổng nạp</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>

                  <tbody>
                    {users.map(u => (
                      <tr key={u.id}>
                        <td>{u.username}</td>
                        <td>{u.tier}</td>
                        <td>{money(u.balance)}</td>
                        <td>{money(u.lifetimeDeposits)}</td>
                        <td>
                          <button
                            className="tiny"
                            onClick={() => adminAdjust(u.id, 'credit')}
                          >
                            + Tiền
                          </button>

                          <button
                            className="tiny danger"
                            onClick={() => adminAdjust(u.id, 'debit')}
                          >
                            − Tiền
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="panel">
              <h3>Thêm giải thưởng</h3>

              <form className="formgrid" onSubmit={createPrize}>
                {[
                  ['name', 'Tên giải thưởng'],
                  ['description', 'Mô tả'],
                  ['imageUrl', 'Link hình ảnh'],
                  ['probability', 'Tỷ lệ %'],
                  ['stock', 'Số lượng (-1 không giới hạn)']
                ].map(([key, label]) => (
                  <div key={key}>
                    <label>{label}</label>
                    <input
                      type={
                        key === 'probability' || key === 'stock'
                          ? 'number'
                          : 'text'
                      }
                      min={
                        key === 'probability' ? '0' :
                        key === 'stock' ? '-1' : undefined
                      }
                      step={key === 'probability' ? '0.01' : '1'}
                      value={prizeForm[key]}
                      onChange={e =>
                        setPrizeForm({
                          ...prizeForm,
                          [key]: e.target.value
                        })
                      }
                      required={key === 'name'}
                    />
                  </div>
                ))}

                <button className="gold" type="submit">
                  <Plus size={17} /> Thêm giải thưởng
                </button>
              </form>
            </section>

            <section className="panel">
              <h3>Danh sách giải thưởng và tỷ lệ</h3>

              <div className="tablewrap">
                <table>
                  <thead>
                    <tr>
                      <th>Giải thưởng</th>
                      <th>Tỷ lệ</th>
                      <th>Số lượng</th>
                      <th>Trạng thái</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>

                  <tbody>
                    {adminPrizes.length > 0 ? (
                      adminPrizes.map(p => (
                        <tr key={p._id}>
                          <td>
                            <b>{p.name}</b>
                            {p.description && (
                              <div className="muted">
                                {p.description}
                              </div>
                            )}
                          </td>

                          <td>{Number(p.probability || 0)}%</td>

                          <td>
                            {Number(p.stock) < 0
                              ? 'Không giới hạn'
                              : p.stock}
                          </td>

                          <td>
                            {p.active ? 'Đang bật' : 'Đã tắt'}
                          </td>

                          <td>
                            <button
                              type="button"
                              className="tiny danger"
                              disabled={deletingPrize === p._id}
                              onClick={() => deletePrize(p._id, p.name)}
                            >
                              <Trash2 size={14} />
                              {deletingPrize === p._id ? 'Đang xóa...' : 'Xóa'}
                            </button>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan="5">
                          Chưa có giải thưởng nào.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </main>

      {/* POPUP THÔNG BÁO */}
      <AnnouncementPopup
        announcement={announcement}
        dismissed={announcementDismissed}
        onSnooze={snoozeAnnouncement}
        onClose={closeAnnouncement}
      />
    </div>
  );
}

// COMPONENT POPUP THÔNG BÁO
function AnnouncementPopup({
  announcement,
  dismissed,
  onSnooze,
  onClose
}) {
  if (
    !announcement?.active ||
    !announcement.content ||
    dismissed
  ) {
    return null;
  }

  const version = announcement.updatedAt || '';
  const key =
    `lsv_announcement_snooze_${announcement._id}_${version}`;

  const snoozeUntil = Number(localStorage.getItem(key) || 0);

  if (snoozeUntil > Date.now()) {
    return null;
  }

  return (
    <div className="announcement-overlay">
      <div className="announcement-popup">
        <div className="announcement-icon">
          <Bell size={27} />
        </div>

        <h2>{announcement.title}</h2>

        <div className="announcement-content">
          {announcement.content}
        </div>

        <div className="announcement-actions">
          <button
            type="button"
            className="announcement-snooze"
            onClick={onSnooze}
          >
            Tắt trong 2 tiếng
          </button>

          <button
            type="button"
            className="announcement-close"
            onClick={onClose}
          >
            Đóng thông báo
          </button>
        </div>
      </div>
    </div>
  );
}

function PrizeWheel({ prizes }) {
  const colors = [
    '#a77b24',
    '#282013',
    '#d8b45a',
    '#453316',
    '#b4862d',
    '#211a0d',
    '#e2c16c',
    '#352710',
    '#987020',
    '#17130b'
  ];

  const count = prizes.length;
  const segment = count > 0 ? 360 / count : 360;

  const gradient = prizes.map((_, index) => {
    const start = index * segment;
    const end = (index + 1) * segment;

    return `${colors[index % colors.length]} ${start}deg ${end}deg`;
  }).join(', ');

  return (
    <>
      <div
        className="spin-wheel-disc"
        style={{
          background: `conic-gradient(from -90deg, ${gradient})`
        }}
      >
        {prizes.map((prize, index) => {
          const angle = (index + 0.5) * segment;

          return (
            <div
              className="wheel-label"
              key={prize._id}
              style={{
                transform:
                  `translate(-50%, -50%) rotate(${angle}deg) translateY(-88px) rotate(${-angle}deg)`
              }}
            >
              <span>{prize.name}</span>
            </div>
          );
        })}
      </div>

      <div className="wheel-center">
        <Crown size={25} />
        <b>LUCKY</b>
        <small>SPIN VIP</small>
      </div>
    </>
  );
}

function Table({ rows }) {
  return (
    <div className="tablewrap">
      <table>
        <thead>
          <tr>
            <th>Mã giao dịch</th>
            <th>Loại</th>
            <th>Số tiền</th>
            <th>Trạng thái</th>
            <th>Ngày</th>
          </tr>
        </thead>

        <tbody>
          {rows.map(t => (
            <tr key={t._id}>
              <td>{t.reference}</td>
              <td>{t.type}</td>
              <td>{money(t.amount)}</td>
              <td>{t.status}</td>
              <td>{new Date(t.createdAt).toLocaleString('vi-VN')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
