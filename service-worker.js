// ============================================================
//  🌴 WestCoastEnglish - Service Worker v1.0
//  功能：离线缓存 + 每日推送通知 + 后台更新检查
//  ============================================================

const CACHE_NAME = 'westcoast-english-v1';
const ASSETS = [
  './westcoast-english.html',
  './manifest.json'
];

// ========== 安装时预缓存核心文件 ==========
self.addEventListener('install', event => {
  console.log('[SW] Installing...');
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        console.log('[SW] Pre-caching assets');
        return cache.addAll(ASSETS).catch(err => {
          // 静默处理缓存失败（首次部署时文件可能还不存在）
          console.log('[SW] Pre-cache skipped (normal for first deploy)');
        });
      })
      .then(() => self.skipWaiting())
  );
});

// ========== 激活后清理旧缓存 ==========
self.addEventListener('activate', event => {
  console.log('[SW] Activated');
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys.filter(key => key !== CACHE_NAME)
            .map(key => {
              console.log('[SW] Removing old cache:', key);
              return caches.delete(key);
            })
      );
    }).then(() => self.clients.claim())
  );
});

// ========== 网络请求拦截（缓存优先策略） ==========
self.addEventListener('fetch', event => {
  // 只缓存同源请求
  if (!event.request.url.startsWith(self.location.origin)) return;

  event.respondWith(
    caches.match(event.request)
      .then(cached => {
        if (cached) {
          // 有缓存就返回，同时在后台更新
          fetchAndCache(event.request);
          return cached;
        }
        // 没有缓存就走网络
        return fetchAndCache(event.request);
      })
      .catch(() => {
        // 网络失败+无缓存 → 返回离线提示（仅HTML请求）
        if (event.request.headers.get('accept')?.includes('text/html')) {
          return new Response(`
            <!DOCTYPE html>
            <html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
            <title>WestCoastEnglish | 离线模式</title>
            <style>body{font-family:-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;background:#1A1A2E;color:#fff;text-align:center;padding:20px}
            .icon{font-size:80px;margin-bottom:20px} h1{font-size:24px;color:#FF6B35} p{color:#aaa;margin-top:12px;max-width:300px}</style>
            </head><body>
            <div><div class="icon">🌴</div><h1>离线模式</h1><p>你正在使用 WestCoastEnglish 离线版！<br><br>已缓存的内容可以正常浏览。<br>联网后将自动更新今日内容。</p></div>
            </body></html>
          `, { headers: { 'Content-Type': 'text/html' } });
        }
      })
  );
});

async function fetchAndCache(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const clone = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(request, clone));
    }
    return response;
  } catch (err) {
    return caches.match(request);
  }
}

// ========== 消息处理（来自页面的指令） ==========
self.addEventListener('message', event => {
  console.log('[SW] Message received:', event.data);

  switch (event.data?.type) {
    case 'SHOW_DAILY_NOTIFICATION':
      showDailyNotification(event.data);
      break;

    case 'SCHEDULE_REMINDER':
      scheduleDailyReminder(event.data.time || '07:00');
      break;

    case 'SKIP_TODAY':
      skipTodayNotification();
      break;
  }

  // 向所有客户端广播消息
  self.clients.matchAll().then(clients => {
    clients.forEach(client => client.postMessage({
      type: 'SW_ACK',
      action: event.data?.type,
      timestamp: Date.now()
    }));
  });
});

// ========== 显示每日学习推送 ==========
function showDailyNotification(data) {
  const today = new Date();
  const dayNames = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const dayName = dayNames[today.getDay()];

  const payload = data || {};
  const title = `🌴 今日西海岸口语 · ${dayName}`;
  const body = payload.slang || "今天的学习内容已更新！点击开始学习地道美式表达~";
  const slangWord = payload.word || 'Chill';

  // 使用浏览器内置图标
  const iconData = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <rect width="100" height="100" rx="16" fill="#1A1A2E"/>
      <text x="50" y="68" font-size="56" text-anchor="middle">🌴</text>
    </svg>
  `;
  const iconUrl = 'data:image/svg+xml,' + encodeURIComponent(iconData);

  const options = {
    body: body,
    icon: iconUrl,
    badge: iconUrl,
    tag: 'westcoast-daily-' + getTodayKey(),
    renotify: false,
    requireInteraction: false,
    actions: [
      { action: 'learn', title: '🎯 开始学习' },
      { action: 'later', title: '⏰ 稍后再看' },
      { action: 'skip', title: '⏭️ 跳过今天' }
    ],
    data: {
      url: self.location.origin + '/westcoast-english.html#section-slang',
      date: getTodayKey(),
      word: slangWord
    }
  };

  self.registration.showNotification(title, options)
    .then(() => console.log('[SW] Daily notification shown!'))
    .catch(err => console.log('[SW] Notification failed:', err));
}

// ========== 处理用户点击通知 ==========
self.addEventListener('notificationclick', event => {
  event.notification.close();

  const action = event.action;
  console.log('[SW] Notification clicked:', action);

  if (action === 'later' || action === 'skip') {
    // 稍后或跳过 — 不做任何操作，通知已关闭
    if (action === 'skip') {
      skipTodayNotification();
    }
    return;
  }

  // 默认行为 / "开始学习" → 打开网站
  const targetUrl = event.notification.data?.url ||
                     self.location.origin + '/westcoast-english.html';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then(clientList => {
        // 如果已有窗口打开，聚焦到它
        for (const client of clientList) {
          if (client.url.includes('westcoast-english') && 'focus' in client) {
            return client.focus().then(() => client.navigate(targetUrl));
          }
        }
        // 否则打开新窗口
        return clients.openWindow(targetUrl);
      })
  );
});

// ========== 跳过今天的推送 ==========
function skipTodayNotification() {
  // 写入 localStorage 的替代方案：通过 IndexedDB 或直接用 URL 参数标记
  // 这里我们用 cache 标记来记录跳过的日期
  caches.open(CACHE_NAME).then(cache => {
    const skippedDate = getTodayKey();
    cache.put(new Request('__skipped__/' + skippedDate), new Response(skippedDate));
  });
}

function getTodayKey() {
  const d = new Date();
  return d.getFullYear() + '-' +
         String(d.getMonth()+1).padStart(2,'0') + '-' +
         String(d.getDate()).padStart(2,'0');
}

// ========== 定期后台同步（用于每日提醒）==========
// 注意：Periodic Sync API 需要网站被安装为 PWA 且用户有定期访问习惯
self.addEventListener('periodicsync', event => {
  if (event.tag === 'daily-reminder') {
    event.waitUntil(showDailyNotification());
  }
});

console.log('[SW] WestCoastEnglish Service Worker loaded ✅');
