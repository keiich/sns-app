// ---- 起動スプラッシュ(ブラウザセッションの初回起動時だけ表示) ----
const SPLASH_SHOWN_KEY = 'sns-app:splashShown';

(function initSplash() {
  const splash = document.getElementById('splash');
  if (!splash) return;
  let alreadyShown = false;
  try {
    alreadyShown = sessionStorage.getItem(SPLASH_SHOWN_KEY) === '1';
  } catch (err) {
    // プライベートモード等でsessionStorageが使えない場合は毎回表示でよい
  }
  if (alreadyShown) {
    splash.remove();
    return;
  }
  try {
    sessionStorage.setItem(SPLASH_SHOWN_KEY, '1');
  } catch (err) {
    // 保存できなくても表示自体は続行
  }
  setTimeout(() => {
    splash.classList.add('splash-hide');
    setTimeout(() => splash.remove(), 600);
  }, 1700);
})();

const postForm = document.getElementById('post-form');
const usernameInput = document.getElementById('username-input');
const contentInput = document.getElementById('content-input');
const charCount = document.getElementById('char-count');
const errorMessage = document.getElementById('error-message');
const postList = document.getElementById('post-list');
const topicDateEl = document.getElementById('topic-date');
const topicTitleEl = document.getElementById('topic-title');
const archiveNotice = document.getElementById('archive-notice');
const prevDayLink = document.getElementById('prev-day');
const nextDayLink = document.getElementById('next-day');
const roomTitle = document.getElementById('room-title');
const roomDescription = document.getElementById('room-description');
const roomBadge = document.getElementById('room-badge');
const roomActions = document.getElementById('room-actions');
const roomMessage = document.getElementById('room-message');
const createRoomForm = document.getElementById('create-room-form');
const joinRoomForm = document.getElementById('join-room-form');
const roomNameInput = document.getElementById('room-name-input');
const roomCodeInput = document.getElementById('room-code-input');
const copyInviteButton = document.getElementById('copy-invite');
const leaveRoomButton = document.getElementById('leave-room');
const streakCountEl = document.getElementById('streak-count');
const statsSummaryEl = document.getElementById('stats-summary');
const shareCardButton = document.getElementById('share-card-button');
const pricingInterestButton = document.getElementById('pricing-interest');
const pricingMessage = document.getElementById('pricing-message');

const MAX_CONTENT_LENGTH = 280;
const MY_POST_TOKENS_KEY = 'sns-app:myPostTokens';
const LIKED_POST_IDS_KEY = 'sns-app:likedPostIds';
const USERNAME_KEY = 'sns-app:username';
const AUTO_REFRESH_INTERVAL_MS = 30000;
const ROOM_KEY = 'sns-app:room';
const DAILY_STATS_KEY = 'sns-app:dailyStats';
const PRICING_INTEREST_KEY = 'sns-app:pricingInterest';
let currentRoom = null;

function trackEvent(event) {
  fetch('/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event }),
    keepalive: true,
  }).catch(() => {});
}

function roomHeaders() {
  return currentRoom ? { 'X-Room-Code': currentRoom.code } : {};
}

function showRoomMessage(message) {
  roomMessage.textContent = message;
  roomMessage.hidden = !message;
}

function extractRoomCode(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  try {
    const url = new URL(value);
    return url.searchParams.get('room') || '';
  } catch (err) {
    return value;
  }
}

function saveCurrentRoom(room) {
  currentRoom = room;
  if (room) {
    localStorage.setItem(ROOM_KEY, JSON.stringify(room));
  } else {
    localStorage.removeItem(ROOM_KEY);
  }
  renderRoomCard();
}

function renderRoomCard() {
  if (currentRoom) {
    roomTitle.textContent = currentRoom.name;
    roomDescription.textContent = '招待リンクを知っている仲間だけが見られるルームです。';
    roomBadge.textContent = '招待制';
    roomActions.hidden = false;
  } else {
    roomTitle.textContent = '公開フィード';
    roomDescription.textContent = 'ゼミ・勉強会・朝活など、招待した仲間だけのルームも作れます。';
    roomBadge.textContent = '公開中';
    roomActions.hidden = true;
  }
}

function updateRoomUrl() {
  const url = new URL(location.href);
  if (currentRoom) {
    url.searchParams.set('room', currentRoom.code);
  } else {
    url.searchParams.delete('room');
  }
  url.searchParams.delete('date');
  url.searchParams.delete('post');
  history.replaceState(null, '', url);
}

async function enterRoom(code, { joined = false } = {}) {
  const normalized = extractRoomCode(code);
  if (!normalized) throw new Error('招待コードを入力してください。');
  const res = await fetch(`/api/rooms/${encodeURIComponent(normalized)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'ルームに入れませんでした。');
  saveCurrentRoom({ code: normalized, name: data.name });
  updateRoomUrl();
  if (joined) trackEvent('room_joined');
  await loadPosts(true);
}

async function initRoom() {
  const params = new URLSearchParams(location.search);
  const codeFromUrl = params.get('room');
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(ROOM_KEY) || 'null');
  } catch (err) {
    saved = null;
  }
  const code = codeFromUrl || (saved && saved.code);
  if (!code) {
    renderRoomCard();
    return;
  }
  try {
    await enterRoom(code, { joined: Boolean(codeFromUrl && (!saved || saved.code !== codeFromUrl)) });
  } catch (err) {
    saveCurrentRoom(null);
    updateRoomUrl();
    showRoomMessage(err.message);
  }
}

// ---- 端末内の連続記録・週間レポート(アカウントなしでも続ける理由を作る) ----
function getDailyStats() {
  try {
    return JSON.parse(localStorage.getItem(DAILY_STATS_KEY) || '{}');
  } catch (err) {
    return {};
  }
}

function saveDailyStats(stats) {
  localStorage.setItem(DAILY_STATS_KEY, JSON.stringify(stats));
}

function ensureTodayStats(stats) {
  const today = jstToday();
  if (!stats[today]) stats[today] = { posts: 0, declared: 0, done: 0 };
  return stats[today];
}

function recordDeclaration(taskCount) {
  const stats = getDailyStats();
  const today = ensureTodayStats(stats);
  today.posts += 1;
  today.declared += taskCount;
  saveDailyStats(stats);
  renderStats();
}

function recordTaskToggle(nowDone) {
  const stats = getDailyStats();
  const today = ensureTodayStats(stats);
  today.done = Math.max(0, Math.min(today.declared || 0, (today.done || 0) + (nowDone ? 1 : -1)));
  saveDailyStats(stats);
  renderStats();
}

function calculateStreak(stats) {
  let streak = 0;
  let cursor = jstToday();
  // 今日まだ宣言していなくても、昨日までの連続は切れた扱いにしない
  if (!stats[cursor] || !stats[cursor].posts) cursor = shiftDate(cursor, -1);
  while (stats[cursor] && stats[cursor].posts > 0) {
    streak += 1;
    cursor = shiftDate(cursor, -1);
  }
  return streak;
}

function renderStats() {
  const stats = getDailyStats();
  const streak = calculateStreak(stats);
  let declared = 0;
  let done = 0;
  for (let i = 0; i < 7; i += 1) {
    const day = stats[shiftDate(jstToday(), -i)];
    if (day) {
      declared += day.declared || 0;
      done += day.done || 0;
    }
  }
  const rate = declared > 0 ? Math.round((done / declared) * 100) : 0;
  streakCountEl.textContent = String(streak);
  statsSummaryEl.textContent = declared > 0
    ? `直近7日で${declared}個宣言して${done}個達成（達成率${rate}%）。`
    : '今日宣言すると、ここに記録が育ちます。';
  return { streak, declared, done, rate };
}

function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
  const chars = [...text];
  let line = '';
  let lines = 0;
  for (const char of chars) {
    const next = line + char;
    if (ctx.measureText(next).width > maxWidth && line) {
      ctx.fillText(line, x, y + lines * lineHeight);
      lines += 1;
      line = char;
      if (lines >= maxLines) return y + lines * lineHeight;
    } else {
      line = next;
    }
  }
  if (line && lines < maxLines) {
    ctx.fillText(line, x, y + lines * lineHeight);
    lines += 1;
  }
  return y + lines * lineHeight;
}

async function createShareCard() {
  const { streak, declared, done, rate } = renderStats();
  const ownAllDone = [...postList.querySelectorAll('.post-item.all-done')].find((item) =>
    item.querySelector('.task-check:not([disabled])')
  );
  const tasks = ownAllDone
    ? [...ownAllDone.querySelectorAll('.task-text')].map((el) => el.textContent)
    : [];
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, 1200, 630);
  gradient.addColorStop(0, '#16a34a');
  gradient.addColorStop(1, '#0f766e');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1200, 630);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.beginPath();
  ctx.arc(1040, 70, 230, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 54px sans-serif';
  ctx.fillText(tasks.length ? '今日、全部達成！' : '今日もみんたつ！', 72, 112);
  ctx.font = '700 34px sans-serif';
  ctx.fillText(`${streak}日連続宣言中`, 72, 176);
  ctx.font = '400 28px sans-serif';
  ctx.fillText(declared ? `直近7日の達成率 ${rate}%（${done}/${declared}）` : 'みんなで達成するSNS「みんたつ」', 72, 228);

  let y = 310;
  ctx.font = '700 34px sans-serif';
  for (const task of tasks.slice(0, 4)) {
    y = wrapCanvasText(ctx, `✅ ${task}`, 72, y, 1050, 46, 2) + 14;
    if (y > 540) break;
  }
  ctx.font = '700 28px sans-serif';
  ctx.fillText(currentRoom ? `${currentRoom.name}で宣言中` : 'みんたつで今日の宣言をしよう', 72, 578);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return;
  trackEvent('share_card_created');
  const file = new File([blob], 'mintatsu-achievement.png', { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    await navigator.share({ title: 'みんたつ達成カード', text: '今日もみんたつ！', files: [file] }).catch(() => {});
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'mintatsu-achievement.png';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getSavedUsername() {
  return localStorage.getItem(USERNAME_KEY) || '';
}

function saveUsername(username) {
  localStorage.setItem(USERNAME_KEY, username.trim());
}

function getMyPostTokens() {
  return JSON.parse(localStorage.getItem(MY_POST_TOKENS_KEY) || '{}');
}

function addMyPostToken(id, ownerToken) {
  const tokens = getMyPostTokens();
  tokens[id] = ownerToken;
  localStorage.setItem(MY_POST_TOKENS_KEY, JSON.stringify(tokens));
}

function removeMyPostToken(id) {
  const tokens = getMyPostTokens();
  delete tokens[id];
  localStorage.setItem(MY_POST_TOKENS_KEY, JSON.stringify(tokens));
}

function getLikedPostIds() {
  return new Set(JSON.parse(localStorage.getItem(LIKED_POST_IDS_KEY) || '[]'));
}

function addLikedPostId(id) {
  const ids = getLikedPostIds();
  ids.add(id);
  localStorage.setItem(LIKED_POST_IDS_KEY, JSON.stringify([...ids]));
}

function removeLikedPostId(id) {
  const ids = getLikedPostIds();
  ids.delete(id);
  localStorage.setItem(LIKED_POST_IDS_KEY, JSON.stringify([...ids]));
}

// ---- 通報とブロック(アプリストアのUGCポリシー対応) ----
const REPORTED_IDS_KEY = 'sns-app:reportedIds';
const BLOCKED_AUTHORS_KEY = 'sns-app:blockedAuthors';

function getReportedIds() {
  return new Set(JSON.parse(localStorage.getItem(REPORTED_IDS_KEY) || '[]'));
}

function addReportedId(id) {
  const ids = getReportedIds();
  ids.add(id);
  localStorage.setItem(REPORTED_IDS_KEY, JSON.stringify([...ids]));
}

function getBlockedAuthors() {
  return JSON.parse(localStorage.getItem(BLOCKED_AUTHORS_KEY) || '[]');
}

// トリップ持ちはトリップで(名前を変えても効く)、名無し等はユーザー名でブロック判定する
function isBlockedAuthor(post, blockedAuthors) {
  return blockedAuthors.some((b) => (b.trip ? post.trip === b.trip : !post.trip && post.username === b.username));
}

function addBlockedAuthor(author) {
  const blockedAuthors = getBlockedAuthors();
  if (!isBlockedAuthor(author, blockedAuthors)) {
    blockedAuthors.push(author.trip ? { trip: author.trip } : { username: author.username });
    localStorage.setItem(BLOCKED_AUTHORS_KEY, JSON.stringify(blockedAuthors));
  }
}

function shareButtonHtml(count) {
  return `🔗 共有${count > 0 ? ` <span class="share-count">${count}</span>` : ''}`;
}

function replyButtonHtml(count) {
  return `💬 返信${count > 0 ? ` <span class="reply-count">${count}</span>` : ''}`;
}

// 「名無しさん」のように既に「さん」で終わる名前に敬称を重ねない
function withSan(name) {
  return name.endsWith('さん') ? name : `${name}さん`;
}

// ---- 合言葉(トリップ)による端末をまたいだ本人確認 ----
// 名前欄の「#合言葉」があれば、自分のトリップをサーバーに問い合わせて覚えておき、
// 同じトリップが付いた投稿を「自分の投稿」として扱う(削除・チェックの操作はサーバー側でも検証される)
let myTrip = null;

function getTripSecret() {
  const raw = usernameInput.value || getSavedUsername();
  const hashIndex = raw.indexOf('#');
  return hashIndex === -1 ? '' : raw.slice(hashIndex + 1);
}

async function updateMyTrip() {
  const secret = getTripSecret();
  if (!secret) {
    myTrip = null;
    return;
  }
  try {
    const res = await fetch(`/api/trip?secret=${encodeURIComponent(secret)}`);
    myTrip = (await res.json()).trip;
  } catch (err) {
    myTrip = null;
  }
}

function isMinePost(post, myPostTokens) {
  if (Object.prototype.hasOwnProperty.call(myPostTokens, post.id)) return true;
  return Boolean(post.trip && myTrip && post.trip === myTrip);
}

// 削除・チェックの本人確認用ヘッダー(端末内トークンと合言葉の両方を送り、サーバー側でどちらかを検証)
function ownerHeaders(id) {
  const headers = {};
  const token = getMyPostTokens()[id];
  if (token) headers['X-Owner-Token'] = token;
  const secret = getTripSecret();
  if (secret) headers['X-Trip-Secret'] = encodeURIComponent(secret);
  return headers;
}

function formatAbsoluteTime(timestamp) {
  const date = new Date(timestamp);
  return date.toLocaleString('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// SNSらしく「5分前」のような相対表示にする(正確な日時はtitle属性で補う)
function formatTime(timestamp) {
  const diffMs = Date.now() - timestamp;
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return 'たった今';
  if (minutes < 60) return `${minutes}分前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}時間前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}日前`;
  return formatAbsoluteTime(timestamp);
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function isAllDone(tasks) {
  return tasks.length > 0 && tasks.every((t) => t.done);
}

// やることリスト+進捗バー。チェックは本人(isMine)だけ押せる
function renderTasks(post, isMine) {
  const doneCount = post.tasks.filter((t) => t.done).length;
  return `
    <ul class="task-list">
      ${post.tasks
        .map(
          (task, i) => `
        <li class="task-item ${task.done ? 'done' : ''}">
          <button class="task-check" data-action="toggle-task" data-index="${i}" ${isMine ? '' : 'disabled'} title="${isMine ? 'チェックを切り替える' : '本人だけがチェックできます'}">${task.done ? '✅' : '⬜'}</button>
          <span class="task-text">${escapeHtml(task.text)}</span>
        </li>`
        )
        .join('')}
    </ul>
    <div class="task-progress">
      <div class="task-progress-bar" style="width:${(doneCount / post.tasks.length) * 100}%"></div>
    </div>
    <span class="task-progress-label">${doneCount} / ${post.tasks.length} 達成</span>
  `;
}

function renderReply(reply, myPostTokens, likedPostIds) {
  const isMine = isMinePost(reply, myPostTokens);
  const isLiked = likedPostIds.has(reply.id);
  return `
    <li class="reply-item" data-id="${reply.id}">
      <div class="post-item-header">
        <span class="post-username">${escapeHtml(reply.username)}</span>${reply.trip ? `<span class="post-trip" title="本人証明のトリップ">◆${escapeHtml(reply.trip)}</span>` : ''}
        <span class="post-time" title="${formatAbsoluteTime(reply.createdAt)}">${formatTime(reply.createdAt)}</span>
      </div>
      ${reply.replyToUsername ? `<div class="reply-to-label">↳ ${escapeHtml(withSan(reply.replyToUsername))}への返信</div>` : ''}
      <div class="post-content">${escapeHtml(reply.content)}</div>
      <div class="post-actions">
        <button class="icon-button like-button ${isLiked ? 'liked' : ''}" data-action="like" title="${isLiked ? 'いいねを取り消す' : 'いいね'}">
          ♥ <span class="like-count">${reply.likes}</span>
        </button>
        <button class="icon-button reply-button" data-action="reply">💬 返信</button>
        <button class="icon-button share-button" data-action="share">${shareButtonHtml(reply.shares)}</button>
        ${isMine ? '<button class="icon-button delete-button" data-action="delete">削除</button>' : moderationButtonsHtml(reply.id)}
      </div>
    </li>
  `;
}

// 他人の投稿にだけ出す通報・ブロックボタン。
// スマホでアクションが2行にならないよう、アイコンのみで右端に寄せる
function moderationButtonsHtml(id) {
  const reported = getReportedIds().has(id);
  return `
    <button class="icon-button report-button" data-action="report" title="${reported ? '通報済み' : '通報'}" aria-label="${reported ? '通報済み' : '通報'}" ${reported ? 'disabled' : ''}>🚩</button>
    <button class="icon-button block-button" data-action="block" title="この人をブロック" aria-label="この人をブロック">🚫</button>
  `;
}

function renderPosts(posts, animate = false) {
  // ふわっと出す演出は初回表示のときだけ(30秒ごとの自動更新で毎回動くとうるさい)
  postList.classList.toggle('animate', animate);

  // ブロック中の相手の投稿はこの端末では表示しない
  const blockedAuthors = getBlockedAuthors();
  if (blockedAuthors.length > 0) {
    posts = posts
      .filter((post) => !isBlockedAuthor(post, blockedAuthors))
      .map((post) => ({
        ...post,
        replies: (post.replies || []).filter((reply) => !isBlockedAuthor(reply, blockedAuthors)),
      }));
  }
  const unblockAllButton = document.getElementById('unblock-all');
  if (unblockAllButton) unblockAllButton.hidden = blockedAuthors.length === 0;

  if (posts.length === 0) {
    // マスコットは直下のフッターに常駐しているので、空状態はテキストのみにする
    postList.innerHTML = `<li class="empty-state">${
      currentIsToday
        ? currentRoom
          ? 'まだ宣言がありません。このルームで最初の宣言をしよう！'
          : 'まだ宣言がありません。今日みんなで達成したいことを最初に宣言しよう！'
        : 'この日の宣言はありません。'
    }</li>`;
    return;
  }

  const myPostTokens = getMyPostTokens();
  const likedPostIds = getLikedPostIds();

  postList.innerHTML = posts
    .map((post, index) => {
      const isMine = isMinePost(post, myPostTokens);
      const isLiked = likedPostIds.has(post.id);
      const replies = post.replies || [];
      const allDone = post.tasks ? isAllDone(post.tasks) : false;
      return `
        <li class="post-item ${allDone ? 'all-done' : ''}" data-id="${post.id}"${animate ? ` style="animation-delay:${Math.min(index * 45, 400)}ms"` : ''}>
          <div class="post-item-header">
            <span class="post-username">${escapeHtml(post.username)}</span>${post.trip ? `<span class="post-trip" title="本人証明のトリップ">◆${escapeHtml(post.trip)}</span>` : ''}
            <span class="post-time" title="${formatAbsoluteTime(post.createdAt)}">${formatTime(post.createdAt)}</span>
            <span class="all-done-badge" ${allDone ? '' : 'hidden'}>🏆 全部達成！</span>
          </div>
          ${post.tasks ? renderTasks(post, isMine) : `<div class="post-content">${escapeHtml(post.content)}</div>`}
          <div class="post-actions">
            <button class="icon-button like-button ${isLiked ? 'liked' : ''}" data-action="like" title="${isLiked ? 'いいねを取り消す' : 'いいね'}">
              ♥ <span class="like-count">${post.likes}</span>
            </button>
            <button class="icon-button reply-button" data-action="reply">${replyButtonHtml(replies.length)}</button>
            <button class="icon-button share-button" data-action="share">${shareButtonHtml(post.shares)}</button>
            ${isMine ? '<button class="icon-button delete-button" data-action="delete">削除</button>' : moderationButtonsHtml(post.id)}
          </div>
          ${replies.length > 0 ? `<ul class="reply-list">${replies.map((r) => renderReply(r, myPostTokens, likedPostIds)).join('')}</ul>` : ''}
          <form class="reply-form" hidden>
            <p class="replying-to" hidden>
              <span class="replying-to-name"></span>
              <button type="button" class="cancel-reply-to" data-action="cancel-reply-to" title="宛先を解除">×</button>
            </p>
            <input
              class="reply-username-input"
              type="text"
              placeholder="ユーザー名（省略可）"
              maxlength="64"
              autocomplete="off"
            />
            <textarea
              class="reply-content-input"
              placeholder="相談や応援コメントを書く…"
              maxlength="${MAX_CONTENT_LENGTH}"
              rows="2"
              required
            ></textarea>
            <div class="reply-form-footer">
              <button type="submit">返信する</button>
            </div>
            <p class="error-message reply-error" hidden></p>
          </form>
        </li>
      `;
    })
    .join('');

  // 保存済みユーザー名を返信フォームにもあらかじめ入れておく
  const savedUsername = getSavedUsername();
  if (savedUsername) {
    postList.querySelectorAll('.reply-username-input').forEach((input) => {
      input.value = savedUsername;
    });
  }
}

// ---- 日替わりお題 ----
const urlParams = new URLSearchParams(location.search);
const viewDate = urlParams.get('date');
// 表示中の日が「今日」かどうか。アーカイブ表示では投稿フォームと自動更新を止める
let currentIsToday = true;

function jstToday() {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function shiftDate(dateStr, days) {
  return new Date(Date.parse(`${dateStr}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

function formatTopicDate(dateStr) {
  const [, m, d] = dateStr.split('-').map(Number);
  return `${m}月${d}日`;
}

function renderTopic(data) {
  currentIsToday = data.isToday;
  // 日付とタイトルを別の行に分け、画面幅による中途半端な折り返しをなくす
  topicDateEl.textContent = data.isToday ? `${formatTopicDate(data.date)}（今日）` : formatTopicDate(data.date);
  const roomName = data.room ? data.room.name : currentRoom && currentRoom.name;
  topicTitleEl.textContent = roomName
    ? `${roomName}の達成宣言`
    : data.isToday ? '今日のみんなの達成宣言' : 'みんなの達成宣言';

  const roomQuery = currentRoom ? `&room=${encodeURIComponent(currentRoom.code)}` : '';
  prevDayLink.href = `/?date=${shiftDate(data.date, -1)}${roomQuery}`;
  const next = shiftDate(data.date, 1);
  nextDayLink.href = next >= jstToday() ? `/${currentRoom ? `?room=${encodeURIComponent(currentRoom.code)}` : ''}` : `/?date=${next}${roomQuery}`;
  archiveNotice.querySelector('a').href = currentRoom ? `/?room=${encodeURIComponent(currentRoom.code)}` : '/';
  nextDayLink.hidden = data.isToday;

  archiveNotice.hidden = data.isToday;
  postForm.hidden = !data.isToday;
}

// シェアリンク(/post/:id → /?post=<id>)から来た場合に、該当投稿へスクロールしてハイライトする
const focusPostId = urlParams.get('post');
let hasFocusedSharedPost = false;

function focusSharedPost() {
  if (!focusPostId || hasFocusedSharedPost) return;
  // 投稿だけでなく返信(reply-item)もシェアリンクの対象になる
  const item = postList.querySelector(`[data-id="${CSS.escape(focusPostId)}"]`);
  if (!item) return;
  hasFocusedSharedPost = true;
  item.classList.add('focused');
  item.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function loadPosts(animate = false) {
  const params = new URLSearchParams();
  if (viewDate) params.set('date', viewDate);
  if (currentRoom) params.set('room', currentRoom.code);
  const query = params.toString();
  const res = await fetch(`/api/posts${query ? `?${query}` : ''}`);
  const data = await res.json();
  renderTopic(data);
  renderPosts(data.posts, animate);
  focusSharedPost();
}

function showError(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
}

function clearError() {
  errorMessage.hidden = true;
  errorMessage.textContent = '';
}

contentInput.addEventListener('input', () => {
  const length = contentInput.value.length;
  charCount.textContent = `${length} / ${MAX_CONTENT_LENGTH}`;
  charCount.classList.toggle('warn', length >= MAX_CONTENT_LENGTH - 20);
});

postForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearError();

  const username = usernameInput.value;
  const content = contentInput.value;

  if (content.trim().length === 0) {
    showError('投稿内容を入力してください。');
    return;
  }

  const submitButton = postForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;

  try {
    const res = await fetch('/api/posts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, content, ...(currentRoom ? { roomCode: currentRoom.code } : {}) }),
    });

    const data = await res.json();

    if (!res.ok) {
      showError(data.error || '投稿に失敗しました。');
      return;
    }

    addMyPostToken(data.id, data.ownerToken);
    saveUsername(username);
    recordDeclaration(Array.isArray(data.tasks) ? data.tasks.length : 0);
    contentInput.value = '';
    charCount.textContent = `0 / ${MAX_CONTENT_LENGTH}`;
    await loadPosts();
  } catch (err) {
    showError('通信エラーが発生しました。');
  } finally {
    submitButton.disabled = false;
  }
});

postList.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;

  // 返信内のボタンは返信自身のIDを使うため、post-item固定ではなく最も近いdata-id要素を参照する
  const targetItem = button.closest('[data-id]');
  const id = targetItem.dataset.id;
  const action = button.dataset.action;

  if (action === 'toggle-task') {
    const auth = ownerHeaders(id);
    if (Object.keys(auth).length === 0) return;

    const taskItem = button.closest('.task-item');
    const index = Number(button.dataset.index);
    const nowDone = !taskItem.classList.contains('done');

    // 楽観的更新: 見た目を即座に切り替え、通信は裏で行う
    taskItem.classList.toggle('done', nowDone);
    button.textContent = nowDone ? '✅' : '⬜';
    const wasAllDone = targetItem.classList.contains('all-done');
    refreshTaskProgress(targetItem);

    try {
      const res = await fetch(`/api/posts/${id}/tasks/${index}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...auth },
        body: JSON.stringify({ done: nowDone }),
      });
      if (!res.ok) throw new Error('toggle failed');
      if (currentIsToday) recordTaskToggle(nowDone);
      // 最後の1つを押して全達成になった瞬間だけ、盛大に祝う
      if (!wasAllDone && targetItem.classList.contains('all-done')) {
        trackEvent('all_done');
        celebrate();
      }
    } catch (err) {
      // 失敗したらサーバーの状態に合わせて描き直す
      loadPosts().catch(() => {});
    }
  } else if (action === 'reply') {
    const form = button.closest('.post-item').querySelector('.reply-form');
    const indicator = form.querySelector('.replying-to');
    const replyItem = button.closest('.reply-item');
    if (replyItem) {
      // 返信への返信: フォームを開いて宛先をセットする(開閉トグルはしない)
      form.hidden = false;
      form.dataset.replyTo = replyItem.dataset.id;
      indicator.querySelector('.replying-to-name').textContent =
        `${withSan(replyItem.querySelector('.post-username').textContent)}に返信`;
      indicator.hidden = false;
    } else {
      // 投稿への返信: 宛先なしの通常トグル(宛先付きで開いていた場合は宛先だけ解除して開いたままにする)
      if (form.hidden) {
        form.hidden = false;
      } else if (!form.dataset.replyTo) {
        form.hidden = true;
      }
      delete form.dataset.replyTo;
      indicator.hidden = true;
    }
    if (!form.hidden) {
      form.querySelector('.reply-content-input').focus();
    }
  } else if (action === 'cancel-reply-to') {
    const form = button.closest('.reply-form');
    delete form.dataset.replyTo;
    form.querySelector('.replying-to').hidden = true;
  } else if (action === 'share') {
    const shareUrl = currentRoom
      ? `${location.origin}/?room=${encodeURIComponent(currentRoom.code)}`
      : `${location.origin}/post/${id}`;
    const newCount = Number(button.querySelector('.share-count')?.textContent || 0) + 1;
    let shared = false;
    if (navigator.share) {
      // モバイルではOSの共有シート(Xアプリなどに直接渡せる)を優先する
      try {
        await navigator.share({ title: currentRoom ? `${currentRoom.name}｜みんたつ` : 'みんたつ', text: currentRoom ? '一緒に今日の宣言をしよう！' : undefined, url: shareUrl });
        shared = true;
        button.innerHTML = shareButtonHtml(newCount);
      } catch (err) {
        // 共有シートをキャンセルしただけの場合はカウントしない
      }
    } else {
      try {
        await navigator.clipboard.writeText(shareUrl);
        shared = true;
        button.innerHTML = 'コピーしました！';
        setTimeout(() => {
          button.innerHTML = shareButtonHtml(newCount);
        }, 1500);
      } catch (err) {
        shared = prompt('このリンクをコピーしてください', shareUrl) !== null;
        if (shared) button.innerHTML = shareButtonHtml(newCount);
      }
    }
    if (shared) {
      // 表示は先に更新済みなので、カウントの記録は裏で送るだけでよい
      fetch(`/api/posts/${id}/share`, { method: 'POST', headers: roomHeaders() }).catch(() => {});
    }
  } else if (action === 'report') {
    if (!confirm('この投稿を不適切な内容として通報しますか？')) return;
    button.disabled = true;
    try {
      const res = await fetch(`/api/posts/${id}/report`, { method: 'POST', headers: roomHeaders() });
      if (!res.ok) throw new Error('report failed');
      addReportedId(id);
      button.title = '通報済み';
      button.setAttribute('aria-label', '通報済み');
    } catch (err) {
      button.disabled = false;
    }
  } else if (action === 'block') {
    const username = targetItem.querySelector('.post-username').textContent;
    const tripEl = targetItem.querySelector('.post-trip');
    if (!confirm(`${withSan(username)}の投稿を、この端末で表示しないようにしますか？`)) return;
    addBlockedAuthor({ username, trip: tripEl ? tripEl.textContent.replace('◆', '') : null });
    loadPosts().catch(() => {});
  } else if (action === 'like') {
    // もう一度押すと取り消せるトグル式。
    // サーバーの応答を待たずに即座に反映し(楽観的更新)、失敗したら巻き戻す
    const countEl = button.querySelector('.like-count');
    const wasLiked = button.classList.contains('liked');
    button.disabled = true; // 応答待ちの間の連打による多重送信だけ防ぐ

    if (wasLiked) {
      button.classList.remove('liked', 'pop');
      button.title = 'いいね';
      removeLikedPostId(id);
      countEl.textContent = Math.max(0, Number(countEl.textContent) - 1);
    } else {
      button.classList.add('liked', 'pop');
      button.title = 'いいねを取り消す';
      addLikedPostId(id);
      countEl.textContent = Number(countEl.textContent) + 1;
    }

    try {
      const res = await fetch(`/api/posts/${id}/like`, { method: wasLiked ? 'DELETE' : 'POST', headers: roomHeaders() });
      if (!res.ok) throw new Error('like toggle failed');
    } catch (err) {
      // 巻き戻し
      if (wasLiked) {
        button.classList.add('liked');
        button.title = 'いいねを取り消す';
        addLikedPostId(id);
        countEl.textContent = Number(countEl.textContent) + 1;
      } else {
        button.classList.remove('liked', 'pop');
        button.title = 'いいね';
        removeLikedPostId(id);
        countEl.textContent = Math.max(0, Number(countEl.textContent) - 1);
      }
    } finally {
      button.disabled = false;
    }
  } else if (action === 'delete') {
    const isReply = targetItem.classList.contains('reply-item');
    if (!confirm(isReply ? 'この返信を削除しますか？' : 'この投稿を削除しますか？')) return;
    const res = await fetch(`/api/posts/${id}`, {
      method: 'DELETE',
      headers: ownerHeaders(id),
    });
    if (res.ok || res.status === 204) {
      removeMyPostToken(id);
      // 全体を再取得せず、その要素だけフェードアウトさせて取り除く
      const parentPostItem = isReply ? targetItem.closest('.post-item') : null;
      targetItem.classList.add('removing');
      setTimeout(() => {
        targetItem.remove();
        if (parentPostItem) {
          const replyList = parentPostItem.querySelector('.reply-list');
          if (replyList && replyList.children.length === 0) replyList.remove();
          const replyButton = parentPostItem.querySelector(':scope > .post-actions button[data-action="reply"]');
          replyButton.innerHTML = replyButtonHtml(parentPostItem.querySelectorAll('.reply-item').length);
        }
        if (!postList.querySelector('.post-item')) {
          renderPosts([]);
        }
      }, 250);
    } else {
      const data = await res.json().catch(() => ({}));
      showError(data.error || '削除に失敗しました。');
    }
  }
});

// チェック状況から進捗バー・ラベル・全達成状態を再計算する
function refreshTaskProgress(postItem) {
  const total = postItem.querySelectorAll('.task-item').length;
  const done = postItem.querySelectorAll('.task-item.done').length;
  postItem.querySelector('.task-progress-bar').style.width = `${(done / total) * 100}%`;
  postItem.querySelector('.task-progress-label').textContent = `${done} / ${total} 達成`;
  const allDone = done === total;
  postItem.classList.toggle('all-done', allDone);
  postItem.querySelector('.all-done-badge').hidden = !allDone;
}

// 全達成の瞬間の演出: マスコット(ミン・タツ・ツー)+紙吹雪+でっかい称賛メッセージ
const PRAISES = [
  '🎉👑 全タスク制覇！！今日のあなたは伝説です！！',
  '🌈✨ 完・全・達・成！！世界があなたを称えています！！',
  '🏆🔥 パーフェクト達成！！もはや偉業！！',
  '💮🎊 全部やりきった！！今日のMVPはあなたです！！',
  '⚡😎 有言実行、全達成！！かっこよすぎる！！',
  '🚀🌟 ミッションコンプリート！！あなたに不可能はない！！',
  '🐭🎊 ミン・タツ・ツーも大よろこび！！ぜんぶ達成！！',
];

function celebrate() {
  const overlay = document.getElementById('celebration');
  const message = document.getElementById('celebration-message');
  message.textContent = PRAISES[Math.floor(Math.random() * PRAISES.length)];
  overlay.hidden = false;

  for (let i = 0; i < 80; i++) {
    const piece = document.createElement('span');
    piece.className = 'confetti';
    piece.style.left = `${Math.random() * 100}vw`;
    piece.style.background = `hsl(${Math.floor(Math.random() * 360)}, 90%, 60%)`;
    piece.style.animationDelay = `${Math.random() * 0.8}s`;
    piece.style.animationDuration = `${2 + Math.random() * 1.5}s`;
    overlay.appendChild(piece);
  }

  setTimeout(() => {
    overlay.hidden = true;
    overlay.querySelectorAll('.confetti').forEach((el) => el.remove());
  }, 3800);
}

// 返信フォームは投稿ごとに動的生成されるため、送信イベントはリスト側で委譲して受ける
postList.addEventListener('submit', async (event) => {
  const form = event.target.closest('.reply-form');
  if (!form) return;
  event.preventDefault();

  // 宛先が指定されていればその返信宛て、なければ投稿宛て
  const postId = form.dataset.replyTo || form.closest('.post-item').dataset.id;
  const username = form.querySelector('.reply-username-input').value;
  const content = form.querySelector('.reply-content-input').value;
  const replyError = form.querySelector('.reply-error');
  replyError.hidden = true;
  replyError.textContent = '';

  if (content.trim().length === 0) {
    replyError.textContent = '返信内容を入力してください。';
    replyError.hidden = false;
    return;
  }

  const submitButton = form.querySelector('button[type="submit"]');
  submitButton.disabled = true;

  try {
    const res = await fetch(`/api/posts/${postId}/replies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, content, ...(currentRoom ? { roomCode: currentRoom.code } : {}) }),
    });

    const data = await res.json();

    if (!res.ok) {
      replyError.textContent = data.error || '返信に失敗しました。';
      replyError.hidden = false;
      return;
    }

    addMyPostToken(data.id, data.ownerToken);
    saveUsername(username);

    // 全体を再取得せず、返ってきた返信をその場に差し込む
    const postItem = form.closest('.post-item');
    let replyList = postItem.querySelector('.reply-list');
    if (!replyList) {
      replyList = document.createElement('ul');
      replyList.className = 'reply-list';
      postItem.insertBefore(replyList, form);
    }
    replyList.insertAdjacentHTML('beforeend', renderReply(data, getMyPostTokens(), getLikedPostIds()));
    replyList.lastElementChild.classList.add('animate-in');
    // 投稿直下の返信ボタン(返信内の返信ボタンではない)の件数を更新する
    const replyButton = postItem.querySelector(':scope > .post-actions button[data-action="reply"]');
    replyButton.innerHTML = replyButtonHtml(replyList.children.length);
    form.querySelector('.reply-content-input').value = '';
    form.hidden = true;
    delete form.dataset.replyTo;
    form.querySelector('.replying-to').hidden = true;
  } catch (err) {
    replyError.textContent = '通信エラーが発生しました。';
    replyError.hidden = false;
  } finally {
    submitButton.disabled = false;
  }
});

// 名前欄の合言葉を変えたら「自分の投稿」の判定をやり直す(別の端末で合言葉を入れた瞬間に
// 自分のトリップ付き投稿へ削除・チェックボタンが現れる)。
// changeはフォーカスが外れるたびに発火しうるので、合言葉が実際に変わったときだけ再描画する
// (直後の操作の楽観的更新を無関係な再描画で消さないため)
let lastProcessedSecret = null;

usernameInput.addEventListener('change', () => {
  const secret = getTripSecret();
  if (secret === lastProcessedSecret) return;
  lastProcessedSecret = secret;
  updateMyTrip()
    .then(() => loadPosts())
    .catch(() => {});
});

// マスコットはタップするとキャラごとの技プールからランダムにリアクションする。
// 低確率でレア技(金色に光る大ジャンプ2回転+キラキラ)が出る
const MASCOT_MOVES = {
  tatsu: ['jump', 'hop', 'squish'], // 元気担当: ジャンプ系
  min: ['spin', 'bow', 'float'], // クール担当: ゆっくり回転・おじぎ・浮遊
  tsu: ['wiggle', 'sway', 'pulse'], // 応援担当: ダンス系
};
const MASCOT_RARE_MOVE = 'super';
const MASCOT_RARE_CHANCE = 0.08;
const MASCOT_ANIM_CLASSES = [...new Set(Object.values(MASCOT_MOVES).flat()), MASCOT_RARE_MOVE].map(
  (move) => `anim-${move}`
);

function spawnSparkles(el) {
  const rect = el.getBoundingClientRect();
  const symbols = ['✨', '⭐', '💫'];
  for (let i = 0; i < 6; i++) {
    const sparkle = document.createElement('span');
    sparkle.className = 'sparkle';
    sparkle.textContent = symbols[i % symbols.length];
    sparkle.style.left = `${rect.left + rect.width / 2 + (Math.random() - 0.5) * rect.width * 1.6}px`;
    sparkle.style.top = `${rect.top + rect.height * (0.1 + Math.random() * 0.7)}px`;
    sparkle.style.animationDelay = `${Math.random() * 0.3}s`;
    document.body.appendChild(sparkle);
    setTimeout(() => sparkle.remove(), 1500);
  }
}

document.addEventListener('click', (event) => {
  const mouse = event.target.closest('.mascot-tap');
  if (!mouse) return;
  const moves = MASCOT_MOVES[mouse.dataset.mouse] || MASCOT_MOVES.min;
  const isRare = Math.random() < MASCOT_RARE_CHANCE;
  const move = isRare ? MASCOT_RARE_MOVE : moves[Math.floor(Math.random() * moves.length)];
  mouse.classList.remove(...MASCOT_ANIM_CLASSES);
  // 一度スタイルを確定させて、連打でもアニメーションが再スタートするようにする
  void mouse.offsetWidth;
  mouse.classList.add(`anim-${move}`);
  if (isRare) {
    spawnSparkles(mouse);
  }
});

document.getElementById('unblock-all').addEventListener('click', () => {
  if (!confirm('ブロックした相手をすべて解除しますか？')) return;
  localStorage.removeItem(BLOCKED_AUTHORS_KEY);
  loadPosts().catch(() => {});
});

// PWA: ホーム画面に追加したときアプリとして動くようにする
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {
    // 登録に失敗しても通常のWeb利用には影響しない
  });
}

createRoomForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showRoomMessage('');
  const submitButton = createRoomForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  try {
    const res = await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: roomNameInput.value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'ルームを作れませんでした。');
    roomNameInput.value = '';
    await enterRoom(data.code);
    showRoomMessage('ルームを作りました。招待リンクを仲間に送ってください。');
  } catch (err) {
    showRoomMessage(err.message);
  } finally {
    submitButton.disabled = false;
  }
});

joinRoomForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showRoomMessage('');
  try {
    await enterRoom(roomCodeInput.value, { joined: true });
    roomCodeInput.value = '';
    showRoomMessage('ルームに参加しました。');
  } catch (err) {
    showRoomMessage(err.message);
  }
});

copyInviteButton.addEventListener('click', async () => {
  if (!currentRoom) return;
  const inviteUrl = `${location.origin}/?room=${encodeURIComponent(currentRoom.code)}`;
  try {
    if (navigator.share) {
      await navigator.share({ title: `${currentRoom.name}｜みんたつ`, text: '一緒に今日の宣言をしよう！', url: inviteUrl });
    } else {
      await navigator.clipboard.writeText(inviteUrl);
      showRoomMessage('招待リンクをコピーしました。');
    }
  } catch (err) {
    // 共有シートのキャンセルはエラー扱いしない
  }
});

leaveRoomButton.addEventListener('click', async () => {
  saveCurrentRoom(null);
  updateRoomUrl();
  showRoomMessage('');
  await loadPosts(true);
});

shareCardButton.addEventListener('click', () => {
  createShareCard().catch(() => showRoomMessage('達成カードを作れませんでした。'));
});

if (localStorage.getItem(PRICING_INTEREST_KEY) === '1') {
  pricingInterestButton.disabled = true;
  pricingInterestButton.textContent = '興味ありを記録しました';
}
pricingInterestButton.addEventListener('click', () => {
  trackEvent('pricing_interest');
  localStorage.setItem(PRICING_INTEREST_KEY, '1');
  pricingInterestButton.disabled = true;
  pricingInterestButton.textContent = '興味ありを記録しました';
  pricingMessage.textContent = 'ありがとうございます。グループ向け機能の優先順位に反映します。';
  pricingMessage.hidden = false;
});

renderStats();
usernameInput.value = getSavedUsername();
lastProcessedSecret = getTripSecret();
updateMyTrip()
  .then(() => initRoom())
  .finally(() => {
    if (!currentRoom) loadPosts(true);
  });

// 一定間隔でタイムラインを自動更新する。
// 返信フォームを開いている(入力中かもしれない)間と、タブが非表示の間は書き換えない。
function refreshIfIdle() {
  if (document.hidden) return;
  if (!currentIsToday) return; // アーカイブ表示中は更新不要
  if (postList.querySelector('.reply-form:not([hidden])')) return;
  loadPosts().catch(() => {
    // 自動更新の失敗は次の周期で再試行するだけでよいので、エラー表示はしない
  });
}

setInterval(refreshIfIdle, AUTO_REFRESH_INTERVAL_MS);

// 別タブから戻ってきたときはすぐ最新化する
document.addEventListener('visibilitychange', refreshIfIdle);
