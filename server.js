Object.assign(process.env, {
  PORT: process.env.PORT || '3000',
  NODE_ENV: process.env.NODE_ENV || 'production',
  PUBLIC_URL: process.env.PUBLIC_URL || 'https://ultraupstore.shop',
  SESSION_SECRET: process.env.SESSION_SECRET || 'CHANGE_THIS_LONG_RANDOM_SECRET_BEFORE_DEPLOY',

  MONGODB_URI:
    process.env.MONGODB_URI ||
    'mongodb://uncharted:yessine2008@ac-5wkql4a-shard-00-00.uegs5mp.mongodb.net:27017,ac-5wkql4a-shard-00-01.uegs5mp.mongodb.net:27017,ac-5wkql4a-shard-00-02.uegs5mp.mongodb.net:27017/?ssl=true&replicaSet=atlas-14g1as-shard-0&authSource=admin',
  MONGODB_DB_NAME: process.env.MONGODB_DB_NAME || 'ultra_up_store',

  DISCORD_BOT_TOKEN: process.env.DISCORD_BOT_TOKEN || '',
  // Separate Discord servers for administrator and customer authentication.
  ADMIN_GUILD_ID: process.env.ADMIN_GUILD_ID || '1525732058771750923',
  CUSTOMER_GUILD_ID: process.env.CUSTOMER_GUILD_ID || '567489354931634196',
  DISCORD_FEEDBACK_CHANNEL_ID: process.env.DISCORD_FEEDBACK_CHANNEL_ID || '1558920640541630624',
  // Legacy default retained for existing support/integration features.
  GUILD_ID: process.env.GUILD_ID || '1525732058771750923',
  ADMIN_ROLE_ID: process.env.ADMIN_ROLE_ID || '1525733568939298957',
  EXTRA_ADMIN_ROLE_IDS: process.env.EXTRA_ADMIN_ROLE_IDS || '1581348336898670913',

  LTC_WALLET_ADDRESS: process.env.LTC_WALLET_ADDRESS || 'LboQg7wzWTQMCH3qQkCwKbC5gjqhZEFRt4',

  RESEND_API_KEY: process.env.RESEND_API_KEY || '',
  EMAIL_FROM: process.env.EMAIL_FROM || 'ULTRA UP STORE <onboarding@resend.dev>',
  DISCORD_WEBHOOK_URL: process.env.DISCORD_WEBHOOK_URL || '',

  DISCORD_SUPPORT_CATEGORY_ID: process.env.DISCORD_SUPPORT_CATEGORY_ID || '1574150456920514672'
});

const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const session = require('express-session');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { MongoClient } = require('mongodb');
const MongoStoreModule = require('connect-mongo');
const MongoStore = MongoStoreModule.default || MongoStoreModule;
const app = express();
const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;

const defaults = {
  products: [],
  updates: [],
  orders: [],
  coupons: [],
  customers: [],
  vouches: [],
  webhookLogs: [],
  discordLinkedAccounts: [],
  restockSubscribers: [],
  supportTickets: [],
  discordFeedbackCursor: '',
  settings: {
    storeName: 'ULTRA UP STORE',
    logoUrl: '/logo.png',
    faviconUrl: '/logo.png',
    accentColor: '#24d4df',
    announcement: '',
    announcementEnabled: false,
    popupTitle: 'WELCOME TO ULTRA UP STORE',
    popupText: 'Premium digital products. Secure Litecoin checkout. Fast delivery.',
    popupEnabled: false
  },
  activity: []
};

function normalizeDB(saved = {}) {
  const merged = {
    ...defaults,
    ...saved,
    updates: saved.updates || [],
    discordLinkedAccounts: saved.discordLinkedAccounts || [],
    restockSubscribers: saved.restockSubscribers || [],
    supportTickets: saved.supportTickets || [],
    coupons: saved.coupons || [],
    customers: saved.customers || [],
    vouches: saved.vouches || [],
    webhookLogs: saved.webhookLogs || [],
    activity: saved.activity || [],
    discordFeedbackCursor: String(saved.discordFeedbackCursor || ''),
    settings: { ...defaults.settings, ...(saved.settings || {}) }
  };

  let migrated = false;
  for (const product of merged.products || []) {
    if (!Array.isArray(product.inventory)) {
      product.inventory = String(product.delivery || '')
        .split(/\r?\n/)
        .map(x => x.trim())
        .filter(Boolean)
        .map(content => ({ id: crypto.randomUUID(), content, reservedBy: null }));
      product.inventoryEnabled = true;
      if (product.inventory.length && product.stockStatus === 'out_of_stock') {
        product.stockStatus = 'in_stock';
      }
      migrated = true;
    }
  }
  return { db: merged, migrated };
}

let db = structuredClone(defaults);
let mongoClient = null;
let mongoDb = null;
let storeCollection = null;
let otpCollection = null;
let mongoReadyPromise = null;

// Fallback in-memory OTP store if MONGODB_URI is not yet configured
const fallbackOtp = new Map();

async function ensureMongo() {
  const uri = String(process.env.MONGODB_URI || '').trim();
  if (!uri) return null;
  if (storeCollection && otpCollection) return { storeCollection, otpCollection };
  if (mongoReadyPromise) return mongoReadyPromise;

  mongoReadyPromise = (async () => {
    const client = new MongoClient(uri);
    await client.connect();
const dbName = String(process.env.MONGODB_DB_NAME || 'ultra_up_store').trim() || 'ultra_up_store';
const database = client.db(dbName);
const sCol = database.collection('store');
const oCol = database.collection('otps');

await oCol.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch(() => {});

mongoClient = client;
mongoDb = database;
storeCollection = sCol;
otpCollection = oCol;

console.log(`[MongoDB] Connected successfully to "${dbName}"! Store ready.`);

    const doc = await sCol.findOne({ _id: 'main_store' });
    if (doc) {
      const { _id, ...rest } = doc;
      const { db: loaded, migrated } = normalizeDB(rest);
      db = loaded;
      if (migrated) {
        await persistDBNow().catch(() => {});
      }
    } else {
      await persistDBNow().catch(() => {});
    }

    return { storeCollection, otpCollection };
  })().catch((err) => {
    mongoReadyPromise = null;
    console.error('[MongoDB] Connection failed:', err.message);
    return null;
  });

  return mongoReadyPromise;
}

function serializeDBPayload() {
  return {
    products: db.products || [],
    updates: db.updates || [],
    orders: db.orders || [],
    coupons: db.coupons || [],
    customers: db.customers || [],
    vouches: db.vouches || [],
    webhookLogs: db.webhookLogs || [],
    discordLinkedAccounts: db.discordLinkedAccounts || [],
    restockSubscribers: db.restockSubscribers || [],
    supportTickets: db.supportTickets || [],
    discordFeedbackCursor: String(db.discordFeedbackCursor || ''),
    settings: db.settings || defaults.settings,
    activity: db.activity || [],
    updatedAt: Date.now()
  };
}

let persistQueue = Promise.resolve();

async function persistDBNow() {
  const cols = await ensureMongo();
  if (!cols) return;
  const payload = serializeDBPayload();
  await cols.storeCollection.updateOne(
    { _id: 'main_store' },
    { $set: payload },
    { upsert: true }
  );
}

function saveDB() {
  persistQueue = persistQueue
    .catch(() => {})
    .then(() => persistDBNow())
    .catch((err) => {
      console.error('[MongoDB saveDB]', err.message);
    });
  return persistQueue;
}

// OTP helpers keyed per user & purpose so concurrent users never collide
function otpKey(purpose, discordId) {
  return `${String(purpose || 'ADMIN').toUpperCase()}:${String(discordId || '').trim()}`;
}

async function setOtpRecord(purpose, discordId, record) {
  const key = otpKey(purpose, discordId);
  const expiresDate = new Date(Number(record.expiresAt));
  fallbackOtp.set(key, { ...record });

  const cols = await ensureMongo();
  if (cols) {
    await cols.otpCollection.updateOne(
      { _id: key },
      {
        $set: {
          purpose: String(purpose || 'ADMIN').toUpperCase(),
          discordId: String(discordId).trim(),
          hash: record.hash,
          attempts: Number(record.attempts || 0),
          expiresAt: expiresDate
        }
      },
      { upsert: true }
    );
  }
}

async function getOtpRecord(purpose, discordId) {
  const key = otpKey(purpose, discordId);
  const cols = await ensureMongo();
  if (cols) {
    const doc = await cols.otpCollection.findOne({ _id: key });
    if (!doc) return null;
    const expMs = doc.expiresAt instanceof Date ? doc.expiresAt.getTime() : Number(doc.expiresAt || 0);
    if (expMs <= Date.now()) {
      await cols.otpCollection.deleteOne({ _id: key }).catch(() => {});
      return null;
    }
    return {
      hash: doc.hash,
      attempts: Number(doc.attempts || 0),
      expiresAt: expMs
    };
  }

  const mem = fallbackOtp.get(key);
  if (!mem) return null;
  if (mem.expiresAt <= Date.now()) {
    fallbackOtp.delete(key);
    return null;
  }
  return mem;
}

async function updateOtpAttempts(purpose, discordId, attempts) {
  const key = otpKey(purpose, discordId);
  const mem = fallbackOtp.get(key);
  if (mem) mem.attempts = attempts;

  const cols = await ensureMongo();
  if (cols) {
    await cols.otpCollection.updateOne(
      { _id: key },
      { $set: { attempts: Number(attempts) } }
    ).catch(() => {});
  }
}

async function deleteOtpRecord(purpose, discordId) {
  const key = otpKey(purpose, discordId);
  fallbackOtp.delete(key);
  const cols = await ensureMongo();
  if (cols) {
    await cols.otpCollection.deleteOne({ _id: key }).catch(() => {});
  }
}

// Initialize DB connection on startup
ensureMongo().catch(() => {});

// Resolve the configured brand logo to an absolute URL for email clients.
function absolutePublicUrl(value = '') {
  const raw = String(value || '').trim();
  const base = String(process.env.PUBLIC_URL || '').trim().replace(/\/$/, '');
  if (/^https?:\/\//i.test(raw)) return raw;
  if (!base) return '';
  const pathPart = raw ? (raw.startsWith('/') ? raw : `/${raw}`) : '/';
  return `${base}${pathPart}`;
}
function storeLogoUrl() {
  const base = String(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  return /^https:\/\//i.test(base) ? `${base}/logo.png` : '';
}

async function sendWebhookEvent(event, detail, status = 'info') {
  const url = String(process.env.DISCORD_WEBHOOK_URL || '').trim();
  const entry = {
    id: crypto.randomUUID(),
    event: String(event).slice(0, 100),
    detail: String(detail || '').slice(0, 900),
    status,
    at: Date.now()
  };
  db.webhookLogs.unshift(entry);
  db.webhookLogs = db.webhookLogs.slice(0, 500);
  await saveDB();
  if (!url) return;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'ULTRA UP STORE Logs',
        allowed_mentions: { parse: [] },
        embeds: [{
          title: `Website event: ${entry.event}`,
          description: entry.detail || 'No additional details.',
          color: status === 'error' ? 0xd94b4b : status === 'success' ? 0x24c78a : 0x24d4df,
          fields: [
            { name: 'Status', value: status.toUpperCase(), inline: true },
            { name: 'Time', value: new Date(entry.at).toISOString(), inline: true }
          ],
          footer: { text: 'ULTRA UP STORE • Website audit log' }
        }]
      }),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      entry.webhookStatus = `failed_${response.status}`;
      await saveDB();
      console.error('[Discord webhook]', `HTTP ${response.status}`);
    } else {
      entry.webhookStatus = 'sent';
      await saveDB();
    }
  } catch (error) {
    entry.webhookStatus = 'failed';
    await saveDB();
    console.error('[Discord webhook]', error.message);
  }
}

function log(action, detail = '') {
  db.activity.unshift({
    id: crypto.randomUUID(),
    action,
    detail: String(detail).slice(0, 240),
    at: Date.now()
  });
  db.activity = db.activity.slice(0, 250);
  saveDB();
  sendWebhookEvent(action, detail, 'info').catch(() => {});
}

const sha = v => crypto.createHash('sha256').update(String(v)).digest('hex');
const safeEq = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const validDiscordId = v => /^\d{17,20}$/.test(String(v || ''));
const allowedRoles = new Set(
  [process.env.ADMIN_ROLE_ID, ...(process.env.EXTRA_ADMIN_ROLE_IDS || '').split(',').map(x => x.trim())]
    .filter(x => validDiscordId(x))
);
const rate = new Map();

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '150kb' }));
app.use(express.urlencoded({ extended: false, limit: '30kb' }));

// Ensure MongoDB is connected before handling /api routes on serverless
app.use('/api', async (req, res, next) => {
  try {
    await ensureMongo();
    next();
  } catch (e) {
    next();
  }
});

// Persistent MongoDB-backed sessions.
// The default express-session MemoryStore loses sessions on serverless cold starts
// and when requests are handled by different instances.
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const sessionSecret = String(process.env.SESSION_SECRET || '').trim();

if (!sessionSecret || sessionSecret === 'CHANGE_THIS_LONG_RANDOM_SECRET_BEFORE_DEPLOY') {
  console.warn('[SESSION] Set a long, stable SESSION_SECRET in production.');
}

const sessionStore = MongoStore.create({
  mongoUrl: String(process.env.MONGODB_URI || '').trim(),
  dbName: String(process.env.MONGODB_DB_NAME || 'ultra_up_store').trim() || 'ultra_up_store',
  collectionName: 'sessions',
  ttl: Math.floor(SESSION_TTL_MS / 1000),
  autoRemove: 'native'
});

app.use(session({
  name: 'ultra_store_session',
  secret: sessionSecret || 'CHANGE_THIS_LONG_RANDOM_SECRET_BEFORE_DEPLOY',
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  proxy: true,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_TTL_MS
  }
}));

app.use('/api/admin', rateLimit({ windowMs: 15 * 60 * 1000, limit: 100, standardHeaders: true, legacyHeaders: false }));
app.use(express.static(path.join(ROOT, 'public'), { dotfiles: 'deny' }));

app.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  res.on('finish', () => {
    if (req.path.startsWith('/api/') && !req.path.includes('/admin/request-code') && !req.path.includes('/admin/verify-code')) {
      const status = res.statusCode >= 400 ? 'error' : 'success';
      const safePath = req.path.replace(/\?.*$/, '').slice(0, 160);
      sendWebhookEvent(`HTTP_${req.method}`, `${safePath} returned ${res.statusCode}`, status).catch(() => {});
    }
  });
  next();
});

function throttle(key, max = 5, windowMs = 15 * 60 * 1000) {
  const now = Date.now();
  const old = rate.get(key);

  if (!old || now - old.start > windowMs) {
    rate.set(key, { start: now, count: 1 });
    return true;
  }

  if (old.count >= max) return false;

  old.count++;
  return true;
}

async function hasAdminRole(userId) {
  if (!process.env.DISCORD_BOT_TOKEN || !validDiscordId(process.env.GUILD_ID) || !allowedRoles.size) {
    return false;
  }

  try {
    const r = await fetch(
      `https://discord.com/api/v10/guilds/${process.env.GUILD_ID}/members/${encodeURIComponent(userId)}`,
      {
        headers: { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}` }
      }
    );

    if (!r.ok) return false;

    const member = await r.json();
    return Array.isArray(member.roles) && member.roles.some((role) => allowedRoles.has(role));
  } catch (err) {
    console.error('hasAdminRole error:', err);
    return false;
  }
}

async function discordEmbedDM(userId, code, purpose = 'ADMIN') {
  if (!process.env.DISCORD_BOT_TOKEN) {
    throw new Error('Discord bot token is not configured.');
  }

  const headers = {
    Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`,
    'Content-Type': 'application/json'
  };

  const dm = await fetch('https://discord.com/api/v10/users/@me/channels', {
    method: 'POST',
    headers,
    body: JSON.stringify({ recipient_id: userId })
  });

  const channel = await dm.json().catch(() => ({}));
  if (!dm.ok || !channel.id) {
    throw new Error(channel.message || 'Could not open Discord DM. Enable DMs from server members.');
  }

  const logoPath = path.resolve(process.cwd(), 'public', 'logo.png');

  const embedPayload = {
    title: purpose === 'CUSTOMER' ? 'ULTRA STORE CUSTOMER VERIFICATION' : 'ULTRA STORE ADMIN VERIFICATION',
    description:
      `Your one-time ${purpose === 'CUSTOMER' ? 'customer' : 'administrator'} verification code is:\n\n**${code}**\n\n` +
      `This code expires in **5 minutes**. Never share it with anyone.`,
    color: 0x22c7d6,
    footer: {
      text: purpose === 'CUSTOMER' ? 'ULTRA STORE • Secure customer access' : 'ULTRA STORE • Private administrator access'
    },
    timestamp: new Date().toISOString()
  };

  let sent;

  if (fs.existsSync(logoPath)) {
    const formData = new FormData();
    const buffer = fs.readFileSync(logoPath);
    formData.append('files[0]', new Blob([buffer], { type: 'image/png' }), 'logo.png');

    formData.append('payload_json', JSON.stringify({
      embeds: [
        {
          ...embedPayload,
          thumbnail: { url: 'attachment://logo.png' }
        }
      ],
      allowed_mentions: { parse: [] }
    }));

    const { 'Content-Type': _ignored, ...authHeaders } = headers;

    sent = await fetch(`https://discord.com/api/v10/channels/${channel.id}/messages`, {
      method: 'POST',
      headers: authHeaders,
      body: formData
    });
  } else {
    const publicBase = String(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
    const logo = /^https?:\/\//i.test(publicBase) ? `${publicBase}/logo.png` : null;

    sent = await fetch(`https://discord.com/api/v10/channels/${channel.id}/messages`, {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        embeds: [
          {
            ...embedPayload,
            ...(logo ? { thumbnail: { url: logo } } : {})
          }
        ],
        allowed_mentions: { parse: [] }
      })
    });
  }

  const rawRes = await sent.text();
  console.log('Discord status:', sent.status, rawRes);

  if (!sent.ok) {
    console.error('Discord DM send failed:', sent.status, rawRes);
    throw new Error('Discord could not deliver the verification code.');
  }
}

const AUTH_SESSION_TTL = 30 * 24 * 60 * 60 * 1000; // 30 days

function admin(req, res, next) {
  if (!req.session.adminId || !req.session.adminUntil || req.session.adminUntil < Date.now()) {
    delete req.session.adminId;
    delete req.session.adminUntil;
    return res.status(401).json({ error: 'Admin session expired. Please sign in again.' });
  }
  req.session.adminUntil = Date.now() + AUTH_SESSION_TTL;
  if (req.session.cookie) req.session.cookie.maxAge = AUTH_SESSION_TTL;
  next();
}

function getActiveCustomerDiscordId(req) {
  const id = req.session?.customerDiscordId;
  if (!validDiscordId(id)) return null;

  if (!req.session.customerUntil) req.session.customerUntil = Date.now() + AUTH_SESSION_TTL;
  if (req.session.customerUntil < Date.now()) {
    delete req.session.customerDiscordId;
    delete req.session.customerLoginAt;
    delete req.session.customerUntil;
    return null;
  }

  req.session.customerUntil = Date.now() + AUTH_SESSION_TTL;
  if (req.session.cookie) req.session.cookie.maxAge = AUTH_SESSION_TTL;
  return String(id);
}

function cleanProduct(body, old = {}) {
  const name = String(body.name ?? old.name ?? '').trim().slice(0, 90);
  const description = String(body.description ?? old.description ?? '').trim().slice(0, 1200);
  const price = Number(body.price ?? old.price);
  const delivery = String(body.delivery ?? old.delivery ?? '').trim().slice(0, 12000);
  const image = String(body.image ?? old.image ?? '').trim().slice(0, 500);
  const category = String(body.category ?? old.category ?? 'General').trim().slice(0, 50);
  let stockStatus = ['in_stock', 'on_hold', 'out_of_stock'].includes(body.stockStatus) ? body.stockStatus : (old.stockStatus || 'in_stock');
  let inventory = Array.isArray(old.inventory)
    ? old.inventory
    : (delivery
        ? delivery.split(/\r?\n/).map(x => x.trim()).filter(Boolean).map(content => ({ id: crypto.randomUUID(), content, reservedBy: null }))
        : []);
  if (body.inventoryText !== undefined) {
    const reserved = inventory.filter(x => x.reservedBy);
    const incoming = String(body.inventoryText || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean).map(content => ({ id: crypto.randomUUID(), content, reservedBy: null }));
    inventory = [...reserved, ...incoming];
  }
  let options = old.options || [];
  if (body.optionsText !== undefined) {
    options = String(body.optionsText || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
      const parts = line.split('|');
      const optionName = String(parts[0] || '').trim().slice(0, 80);
      const optionPrice = parts[1] === undefined || parts[1].trim() === '' ? price : Number(parts[1]);
      if (!optionName || !Number.isFinite(optionPrice) || optionPrice <= 0 || optionPrice > 10000) {
        throw new Error('Each option needs a name and a valid price.');
      }
      return {
        name: optionName,
        price: Number(optionPrice.toFixed(2)),
        delivery: String(parts.slice(2).join('|') || '').trim().slice(0, 12000)
      };
    });
  } else if (Array.isArray(body.options)) {
    options = body.options;
  }
  if (!name || !Number.isFinite(price) || price <= 0 || price > 10000 || (!delivery && !inventory.length)) {
    throw new Error('Name, valid price and at least one delivery item or stock line are required.');
  }
  if (inventory.length && stockStatus === 'out_of_stock') stockStatus = 'in_stock';
  return {
    ...old,
    id: old.id || crypto.randomUUID(),
    name,
    description,
    price: Number(price.toFixed(2)),
    delivery,
    inventory,
    inventoryEnabled: true,
    image,
    category,
    options,
    stockStatus,
    active: body.active === undefined ? (old.active !== false) : Boolean(body.active),
    createdAt: old.createdAt || Date.now(),
    updatedAt: Date.now()
  };
}

function availableInventory(p) {
  return (p.inventory || []).filter(x => !x.reservedBy);
}

function releaseExpiredInventoryReservations() {
  let changed = false;
  const now = Date.now();
  for (const order of db.orders) {
    if (order.status === 'awaiting_payment' && order.expiresAt <= now) {
      for (const item of order.items || []) {
        for (const row of item.inventoryItems || []) {
          const p = db.products.find(x => x.id === item.productId);
          const live = p?.inventory?.find(x => x.id === row.id);
          if (live?.reservedBy === order.id) {
            live.reservedBy = null;
            changed = true;
          }
        }
      }
      order.status = 'expired';
      changed = true;
    }
  }
  if (changed) saveDB();
}

function consumeOrderInventory(order) {
  for (const item of order.items || []) {
    const p = db.products.find(x => x.id === item.productId);
    if (!p?.inventory) continue;
    const ids = new Set((item.inventoryItems || []).map(x => x.id));
    if (ids.size) p.inventory = p.inventory.filter(x => !ids.has(x.id));
  }
}

function publicProduct(p) {
  const { delivery, inventory, ...safe } = p;
  const tracked = !!p.inventoryEnabled || Array.isArray(inventory);
  const stockCount = tracked ? availableInventory(p).length : null;
  return {
    ...safe,
    stockCount,
    stockStatus: tracked && stockCount === 0 ? 'out_of_stock' : p.stockStatus,
    options: (p.options || []).map(o => ({ name: o.name, price: o.price }))
  };
}

async function discordSend(userId, payload) {
  if (!validDiscordId(userId)) throw new Error('Invalid Discord user ID.');
  if (!process.env.DISCORD_BOT_TOKEN) return false;
  const headers = { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`, 'Content-Type': 'application/json' };
  const dm = await fetch('https://discord.com/api/v10/users/@me/channels', {
    method: 'POST',
    headers,
    body: JSON.stringify({ recipient_id: userId })
  });
  const channel = await dm.json();
  if (!dm.ok) throw new Error(channel.message || 'Discord DM unavailable');
  const sent = await fetch(`https://discord.com/api/v10/channels/${channel.id}/messages`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  if (!sent.ok) throw new Error('Discord message delivery failed');
  return true;
}

async function sendOrderEmail(order, paid = false) {
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM || !order.email) return false;
  const escHtml = v => String(v ?? '').replace(/[&<>\"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;' }[c]));
  const logo = storeLogoUrl();
  const itemRows = (order.items || []).map(x => `<tr><td style="padding:13px 0;border-bottom:1px solid #e8eef1;color:#17232a;font-weight:700">${escHtml(x.name)}${x.optionName ? ` — ${escHtml(x.optionName)}` : ''} <span style="color:#75838b;font-weight:500">× ${x.qty}</span></td><td style="padding:13px 0;border-bottom:1px solid #e8eef1;text-align:right;color:#17232a;font-weight:800">$${(x.unitUsd * x.qty).toFixed(2)}</td></tr>`).join('');
  const delivered = paid ? (order.delivery || []).map(x => `<div style="margin:10px 0;padding:14px;border:1px solid #dce8eb;border-radius:12px;background:#f7fbfc"><b style="display:block;margin-bottom:8px;color:#10252b">${escHtml(x.name)}</b><pre style="margin:0;white-space:pre-wrap;word-break:break-word;font:13px/1.6 Arial;color:#34464e">${escHtml(x.content)}</pre></div>`).join('') : '';
  const html = `<!doctype html><html><body style="margin:0;background:#edf2f4;padding:28px 12px;font-family:Arial,Helvetica,sans-serif;color:#17232a"><div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #dce5e8;border-radius:20px;overflow:hidden;box-shadow:0 16px 48px rgba(15,35,42,.08)"><div style="padding:28px 30px;background:#07151b;text-align:center;border-bottom:4px solid #22c8d5">${logo ? `<img src="${escHtml(logo)}" width="68" height="68" alt="Ultra Store" style="display:block;margin:0 auto 14px;border-radius:16px;object-fit:cover">` : ''}<div style="font-size:12px;letter-spacing:3px;font-weight:800;color:#8cebf0">ULTRA STORE</div><div style="margin-top:8px;font-size:25px;line-height:1.2;font-weight:800;color:#ffffff">${paid ? 'Your order is complete' : 'Your order has been created'}</div></div><div style="padding:28px 30px"><p style="margin:0 0 20px;color:#586970;font-size:14px;line-height:1.7">${paid ? 'Your Litecoin payment has been confirmed. Your digital items are ready below.' : 'Your order is reserved. Use the secure checkout details to complete your Litecoin payment.'}</p><div style="padding:16px 18px;background:#f4fafb;border:1px solid #dcebed;border-radius:13px"><div style="font-size:10px;letter-spacing:1.5px;color:#71848b;font-weight:800">ORDER REFERENCE</div><div style="margin-top:6px;font-size:18px;font-weight:800;color:#10252b">${escHtml(order.id)}</div><div style="margin-top:14px;font-size:12px;color:#63757c">Payment method <b style="float:right;color:#17232a">${escHtml(order.paymentMethod || 'Litecoin (LTC)')}</b></div><div style="margin-top:10px;font-size:12px;color:#63757c">Payment amount <b style="float:right;color:#17232a">${Number(order.amountSats || 0) > 0 ? escHtml(order.amountLtc) + ' LTC' : 'Paid with store balance'}</b></div></div><h3 style="margin:26px 0 8px;font-size:14px;color:#14282f">ORDER SUMMARY</h3><table style="width:100%;border-collapse:collapse">${itemRows}</table><div style="padding:18px 0;display:flex;justify-content:space-between;font-size:18px;font-weight:800;color:#10252b">TOTAL <span>$${Number(order.totalUsd).toFixed(2)}</span></div>${paid ? `<h3 style="margin:22px 0 8px;font-size:14px;color:#14282f">YOUR DIGITAL DELIVERY</h3>${delivered}` : ''}<div style="margin-top:24px;padding:16px;border-radius:12px;background:#07151b;color:#c4d6da;font-size:12px;line-height:1.7">Keep this email for your records. Your secure invoice is available from your order checkout page. If you need assistance, contact the ULTRA STORE support team.</div></div><div style="padding:18px 24px;text-align:center;background:#f7fafb;border-top:1px solid #e8eef1;color:#84939a;font-size:10px;letter-spacing:1px">ULTRA STORE · PREMIUM DIGITAL GOODS</div></div></body></html>`;
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [order.email], subject: `${paid ? 'Order completed' : 'Order created'} | ULTRA STORE | ${order.id}`, html }),
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) {
    let providerMessage = '';
    try { const body = await response.json(); providerMessage = body.message || body.name || body.error || ''; } catch {}
    const error = new Error(`Email provider returned ${response.status}${providerMessage ? `: ${providerMessage}` : ''}`);
    error.status = response.status;
    throw error;
  }
  return true;
}

async function attemptCustomerNotice(order, channel, sender) {
  order.notifications = order.notifications || {};
  try {
    const sent = await sender();
    order.notifications[channel] = sent === false ? 'not_configured' : 'sent';
    if (sent === false) sendWebhookEvent(`${channel.toUpperCase()}_NOT_CONFIGURED`, `Order ${order.id}; notification provider is not configured.`, 'info').catch(() => {});
    else sendWebhookEvent(`${channel.toUpperCase()}_SENT`, `Order ${order.id}; customer notification sent.`, 'success').catch(() => {});
  } catch (error) {
    order.notifications[channel] = 'failed';
    order.notifications[`${channel}Error`] = String(error.message || 'Delivery failed').slice(0, 220);
    sendWebhookEvent(`${channel.toUpperCase()}_FAILED`, `Order ${order.id}; ${String(error.message || 'Delivery failed').slice(0, 500)}`, 'error').catch(() => {});
    console.error(`[Order ${channel}]`, error.message);
  }
  await saveDB();
}

async function notifyOrderCreated(order) {
  order.notifications = order.notifications || { email: 'pending', discord: order.discordId ? 'pending' : 'not_provided' };
  await Promise.all([
    attemptCustomerNotice(order, 'email', () => sendOrderEmail(order, false)),
    order.discordId
      ? attemptCustomerNotice(order, 'discord', () => discordSend(order.discordId, {
          content: `ULTRA STORE | ORDER CREATED\nYour order ${order.id} has been created.\nAmount: ${order.amountLtc} LTC\nNetwork: Litecoin\nStatus: Awaiting payment\nOpen your secure checkout page to view the receiving address and exact amount.\nKeep your order ID safe.`,
          allowed_mentions: { parse: [] }
        }))
      : Promise.resolve()
  ]);
}

async function notifyOrderPaid(order) {
  order.notifications = order.notifications || {};
  await Promise.all([
    attemptCustomerNotice(order, 'email', () => sendOrderEmail(order, true)),
    order.discordId
      ? attemptCustomerNotice(order, 'discord', () => discordSend(order.discordId, {
          content: `Your payment for order ${order.id} has been confirmed on Litecoin.\n${(order.delivery || []).map(x => `${x.name}\n${String(x.content).slice(0, 700)}`).join('\n\n') || 'Your order is complete.'}\nThank you for choosing ULTRA STORE.`,
          allowed_mentions: { parse: [] }
        }))
      : Promise.resolve()
  ]);
}

async function getLtcUsd() {
  const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=litecoin&vs_currencies=usd', { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('Unable to retrieve the current LTC exchange rate.');
  const j = await r.json();
  if (!Number.isFinite(j?.litecoin?.usd) || j.litecoin.usd <= 0) throw new Error('Invalid LTC exchange rate.');
  return j.litecoin.usd;
}

const satsToLtc = sats => (sats / 1e8).toFixed(8);

async function getAddressTxs(address) {
  const r = await fetch(`https://litecoinspace.org/api/address/${encodeURIComponent(address)}/txs`, { signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(`Litecoin explorer returned ${r.status}`);
  return r.json();
}

async function txStatus(txid) {
  const r = await fetch(`https://litecoinspace.org/api/tx/${txid}/status`, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) return null;
  return r.json();
}

async function checkPayments() {
  releaseExpiredInventoryReservations();
  const address = String(process.env.LTC_WALLET_ADDRESS || '').trim();
  if (!address) return;
  const pending = db.orders.filter(o => o.status === 'awaiting_payment' && o.expiresAt > Date.now());
  if (!pending.length) return;
  let txs;
  try { txs = await getAddressTxs(address); } catch (e) { console.error('[LTC monitor]', e.message); return; }
  for (const order of pending) {
    for (const tx of txs) {
      if (order.seenTxids?.includes(tx.txid)) continue;
      const output = (tx.vout || []).find(v => v.scriptpubkey_address === address && Number(v.value) === order.amountSats);
      if (!output) continue;
      const status = await txStatus(tx.txid).catch(() => null);
      if (!status?.confirmed) continue;
      order.status = 'paid';
      order.txid = tx.txid;
      order.confirmedAt = Date.now();
      order.delivery = order.items.map(item => ({
        name: item.optionName ? `${item.name} — ${item.optionName}` : item.name,
        content: (item.inventoryItems || []).map(x => x.content).join('\n') || item.deliveryContent || (db.products.find(x => x.id === item.productId)?.delivery || 'Delivery content unavailable. Contact support.')
      }));
      consumeOrderInventory(order);
      order.paymentNote = 'Automatically detected on Litecoin blockchain after confirmation.';
      log('PAYMENT CONFIRMED', `${order.id} • ${tx.txid}`);
      sendWebhookEvent('LITECOIN_PAYMENT_CONFIRMED', `${order.id} • ${tx.txid}`, 'success').catch(() => {});
      notifyOrderPaid(order);
      break;
    }
  }
  await saveDB();
}

setInterval(checkPayments, 30000).unref();
setTimeout(checkPayments, 8000).unref();

const supportPollBusy = new Set();

async function discordSupportRequest(method, endpoint, body) {
  const token = String(process.env.DISCORD_BOT_TOKEN || '').trim();
  if (!token) throw new Error('Discord bot is not configured.');
  const response = await fetch('https://discord.com/api/v10' + endpoint, {
    method,
    headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const details = data.errors ? JSON.stringify(data.errors) : '';
    throw new Error(`${data.message || `Discord API ${response.status}`}${details ? ` • ${details}` : ''}`);
  }
  return data;
}

async function getDiscordProfile(userId) {
  const id = String(userId || '').trim();
  if (!validDiscordId(id)) throw new Error('Invalid Discord user ID.');
  const user = await discordSupportRequest('GET', `/users/${id}`);
  const avatar = user.avatar
    ? `https://cdn.discordapp.com/avatars/${id}/${user.avatar}.${String(user.avatar).startsWith('a_') ? 'gif' : 'png'}?size=128`
    : `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(id) >> 22n) % 6n)}.png`;
  return {
    id,
    username: String(user.username || 'Discord user'),
    globalName: String(user.global_name || user.username || 'Discord user'),
    avatarUrl: avatar
  };
}

const feedbackSyncState = { running: false, lastSyncAt: 0, lastError: '' };

async function syncDiscordFeedback() {
  await ensureMongo();
  if (feedbackSyncState.running) return { imported: 0, skipped: true };
  feedbackSyncState.running = true;
  let imported = 0;
  try {
    const channelId = String(process.env.DISCORD_FEEDBACK_CHANNEL_ID || '').trim();
    const customerGuildId = String(process.env.CUSTOMER_GUILD_ID || '').trim();
    if (!validDiscordId(channelId) || !validDiscordId(customerGuildId)) {
      throw new Error('Discord feedback channel or customer server is not configured.');
    }

    const channel = await discordSupportRequest('GET', `/channels/${channelId}`);
    if (String(channel.guild_id || '') !== customerGuildId) {
      throw new Error('The configured feedback channel is not inside the Customer Discord server.');
    }

    const cursor = String(db.discordFeedbackCursor || '').trim();
    const query = cursor
      ? `?after=${encodeURIComponent(cursor)}&limit=100`
      : '?limit=100';
    const messages = await discordSupportRequest('GET', `/channels/${channelId}/messages${query}`);

    const ordered = [...messages].sort((a, b) =>
      BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0
    );

    const known = new Set((db.vouches || []).map(v => String(v.discordMessageId || '')).filter(Boolean));
    let newestSeen = cursor;

    for (const message of ordered) {
      if (!message?.id) continue;
      if (!newestSeen || BigInt(message.id) > BigInt(newestSeen)) newestSeen = String(message.id);

      if (message.author?.bot || message.webhook_id || !message.author?.id) continue;
      if (known.has(String(message.id))) continue;

      const content = String(message.content || '').trim().slice(0, 500);
      if (content.length < 5) continue;

      const user = message.author;
      const memberName = String(
        message.member?.nick ||
        user.global_name ||
        user.username ||
        'Discord customer'
      ).trim().slice(0, 50);

      let avatarUrl = '';
      if (user.avatar) {
        avatarUrl = `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=96`;
      } else {
        const defaultAvatar = Number((BigInt(user.id) >> 22n) % 6n);
        avatarUrl = `https://cdn.discordapp.com/embed/avatars/${defaultAvatar}.png`;
      }

      db.vouches.unshift({
        id: crypto.randomUUID(),
        name: memberName,
        message: content,
        rating: null,
        visible: true,
        createdAt: Date.parse(message.timestamp) || Date.now(),
        source: 'discord',
        discordMessageId: String(message.id),
        discordUserId: String(user.id),
        avatarUrl,
        discordUrl: `https://discord.com/channels/${customerGuildId}/${channelId}/${message.id}`
      });
      known.add(String(message.id));
      imported++;
    }

    if (newestSeen) db.discordFeedbackCursor = newestSeen;
    if (imported || newestSeen !== cursor) await saveDB();
    feedbackSyncState.lastSyncAt = Date.now();
    feedbackSyncState.lastError = '';
    return { imported };
  } catch (error) {
    feedbackSyncState.lastError = error.message;
    console.error('[Discord feedback sync]', error.message);
    throw error;
  } finally {
    feedbackSyncState.running = false;
  }
}

setTimeout(() => syncDiscordFeedback().catch(() => {}), 12000).unref();
setInterval(() => syncDiscordFeedback().catch(() => {}), 30000).unref();

function ticketByPublicId(id) {
  return db.supportTickets.find(t => t.publicId === id && t.closed !== true);
}

async function closeSupportTicket(ticket, reason = 'closed') {
  if (!ticket || ticket.closed) return;
  if (ticket.channelId) {
    try { await discordSupportRequest('DELETE', `/channels/${ticket.channelId}`); } catch (err) {
      if (!/Unknown Channel|404/i.test(err.message)) throw err;
    }
  }
  ticket.closed = true;
  ticket.closedAt = Date.now();
  ticket.closeReason = String(reason).slice(0, 80);
  ticket.updatedAt = Date.now();
  await saveDB();
}

async function pollSupportTicket(ticket) {
  if (!ticket.channelId || supportPollBusy.has(ticket.id)) return;
  supportPollBusy.add(ticket.id);
  try {
    const rows = await discordSupportRequest('GET', `/channels/${ticket.channelId}/messages?limit=50`);
    const known = new Set(ticket.discordMessageIds || []);
    const sorted = rows.reverse();
    for (const m of sorted) {
      if (known.has(m.id)) continue;
      known.add(m.id);
      const rawContent = String(m.content || '').trim();
      const fromWebsite = rawContent.includes('(website)') || rawContent.includes('ULTRA website support');
      if (!fromWebsite && !m.author?.bot && /^!close$/i.test(rawContent)) {
        await closeSupportTicket(ticket, 'closed from Discord');
        return;
      }
      if (m.author?.bot && m.author?.id === ticket.botUserId) continue;
      if (m.author?.id === ticket.botUserId || fromWebsite) continue;
      const content = rawContent;
      if (!content) continue;
      ticket.messages.push({
        id: m.id,
        from: 'support',
        name: String(m.member?.nick || m.author?.global_name || m.author?.username || 'Support').slice(0, 80),
        content: content.slice(0, 2000),
        at: Date.parse(m.timestamp) || Date.now()
      });
    }
    ticket.discordMessageIds = [...known].slice(-300);
    ticket.updatedAt = Date.now();
    await saveDB();
  } catch (err) {
    console.error('[support poll]', err.message);
  } finally {
    supportPollBusy.delete(ticket.id);
  }
}

setInterval(() => {
  for (const t of db.supportTickets || []) {
    if (!t.closed) pollSupportTicket(t);
  }
}, 5000).unref();

app.post('/api/support/start', rateLimit({ windowMs: 10 * 60 * 1000, limit: 5 }), async (req, res) => {
  try {
    const name = String(req.body.name || 'Guest').trim().slice(0, 60) || 'Guest';
    const topic = String(req.body.topic || 'Other').trim().slice(0, 40);
    const first = String(req.body.message || '').trim().slice(0, 2000);
    if (!first) return res.status(400).json({ error: 'Please enter a message.' });
    const guildId = String(process.env.GUILD_ID || '').trim();
    const categoryId = String(process.env.DISCORD_SUPPORT_CATEGORY_ID || '').trim();
    if (!validDiscordId(guildId) || !validDiscordId(categoryId)) return res.status(503).json({ error: 'Support is not configured yet.' });
    const seq = (db.supportTickets || []).length + 1;
    const channelPayload = { name: `support-${String(seq).padStart(3, '0')}`, type: 0, topic: `ULTRA website support • ${name} • ${topic}` };
    if (categoryId !== guildId) {
      try {
        const category = await discordSupportRequest('GET', `/channels/${categoryId}`);
        if (String(category.guild_id) === guildId && Number(category.type) === 4) channelPayload.parent_id = categoryId;
      } catch {}
    }
    const channel = await discordSupportRequest('POST', `/guilds/${guildId}/channels`, channelPayload);
    const ticket = {
      id: crypto.randomUUID(),
      publicId: crypto.randomBytes(24).toString('hex'),
      channelId: channel.id,
      name,
      topic,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      closed: false,
      messages: [],
      discordMessageIds: [],
      botUserId: null
    };
    db.supportTickets.unshift(ticket);
    db.supportTickets = db.supportTickets.slice(0, 500);
    const intro = `**ULTRA UP STORE Support**\nCustomer: ${name}\nTopic: ${topic}\nTicket: ${ticket.publicId}\n\n${first}`;
    await discordSupportRequest('POST', `/channels/${channel.id}/messages`, { content: intro.slice(0, 1900) });
    ticket.messages.push({ id: crypto.randomUUID(), from: 'customer', name, content: first, at: Date.now() });
    await saveDB();
    res.json({ ok: true, ticketId: ticket.publicId, channelName: channel.name });
  } catch (e) {
    console.error('[support start]', e.message);
    res.status(502).json({ error: 'Could not open support chat. Please try again.' });
  }
});

app.get('/api/support/:ticketId', rateLimit({ windowMs: 60 * 1000, limit: 60 }), async (req, res) => {
  const t = ticketByPublicId(req.params.ticketId);
  if (!t) return res.status(404).json({ error: 'Support chat not found or closed.' });
  await pollSupportTicket(t);
  res.json({ messages: t.messages.slice(-100), closed: !!t.closed });
});

app.post('/api/support/:ticketId/messages', rateLimit({ windowMs: 60 * 1000, limit: 20 }), async (req, res) => {
  const t = ticketByPublicId(req.params.ticketId);
  if (!t) return res.status(404).json({ error: 'Support chat not found or closed.' });
  const content = String(req.body.message || '').trim().slice(0, 2000);
  if (!content) return res.status(400).json({ error: 'Message is empty.' });
  try {
    await discordSupportRequest('POST', `/channels/${t.channelId}/messages`, { content: `**${t.name} (website)**\n${content}` });
    t.messages.push({ id: crypto.randomUUID(), from: 'customer', name: t.name, content, at: Date.now() });
    t.updatedAt = Date.now();
    await saveDB();
    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ error: 'Message could not be sent.' });
  }
});

app.post('/api/support/:ticketId/close', rateLimit({ windowMs: 60 * 1000, limit: 5 }), async (req, res) => {
  const t = ticketByPublicId(req.params.ticketId);
  if (!t) return res.status(404).json({ error: 'Support chat not found or already closed.' });
  try {
    await closeSupportTicket(t, 'closed from website');
    res.json({ ok: true, closed: true });
  } catch (e) {
    console.error('[support close]', e.message);
    res.status(502).json({ error: 'Could not close the Discord support channel. Please try again.' });
  }
});

app.get('/api/store', (req, res) => res.json({
  name: db.settings.storeName,
  settings: {
    logoUrl: db.settings.logoUrl || '/logo.png',
    faviconUrl: db.settings.faviconUrl || '/logo.png',
    accentColor: db.settings.accentColor || '#24d4df',
    announcement: db.settings.announcement || '',
    announcementEnabled: !!db.settings.announcementEnabled,
    popupTitle: db.settings.popupTitle || '',
    popupText: db.settings.popupText || '',
    popupEnabled: !!db.settings.popupEnabled,
    discordUrl: db.settings.discordUrl || 'https://discord.gg/Ultra-Up',
    telegramUrl: db.settings.telegramUrl || ''
  },
  products: db.products.filter(p => p.active).map(publicProduct),
  paymentEnabled: !!process.env.LTC_WALLET_ADDRESS,
  confirmations: '1 network confirmation'
}));

app.get('/api/rate/ltc', async (req, res) => {
  try { res.json({ usd: await getLtcUsd() }); } catch (e) { res.status(503).json({ error: e.message }); }
});

app.post('/api/orders', rateLimit({ windowMs: 10 * 60 * 1000, limit: 12 }), async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const discordId = String(req.body.discordId || '').trim();
    const cart = req.body.items;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (discordId && !validDiscordId(discordId)) return res.status(400).json({ error: 'Discord ID must be 17–20 digits, or leave it empty.' });
    if (!Array.isArray(cart) || !cart.length || cart.length > 20) return res.status(400).json({ error: 'Select at least one product.' });
    const products = [], seen = new Set();
    for (const row of cart) {
      const p = db.products.find(x => x.id === String(row.id) && x.active);
      const qty = Number(row.qty), optionIndex = Number.isInteger(Number(row.optionIndex)) ? Number(row.optionIndex) : -1;
      if (!p || p.stockStatus === 'on_hold' || !Number.isInteger(qty) || qty < 1 || qty > 10 || seen.has(p.id)) {
        return res.status(400).json({ error: 'This product is unavailable or the selected option is invalid.' });
      }
      const option = optionIndex >= 0 ? (p.options || [])[optionIndex] : null;
      if (optionIndex >= 0 && !option) return res.status(400).json({ error: 'Please select a valid product option.' });
      const tracked = !!p.inventoryEnabled || Array.isArray(p.inventory);
      if ((tracked && availableInventory(p).length < qty) || (!tracked && p.stockStatus === 'out_of_stock')) {
        return res.status(409).json({ error: `Not enough stock for ${p.name}. Available: ${tracked ? availableInventory(p).length : 0}.` });
      }
      seen.add(p.id);
      products.push({ p, qty, option, optionIndex, tracked });
    }
    const subtotal = products.reduce((sum, x) => sum + (Number(x.option?.price) || x.p.price) * x.qty, 0);
    const couponCode = String(req.body.coupon || '').trim().toUpperCase();
    const coupon = db.coupons.find(c => c.code === couponCode && c.active !== false && (!c.expiresAt || c.expiresAt > Date.now()) && (!c.maxUses || c.uses < c.maxUses));
    if (couponCode && !coupon) return res.status(400).json({ error: 'Coupon is invalid, expired or fully used.' });
    const discount = coupon ? (coupon.type === 'fixed' ? Math.min(subtotal, coupon.value) : subtotal * Math.min(100, coupon.value) / 100) : 0;
    const grossUsd = Number(Math.max(0.01, subtotal - discount).toFixed(2));
    let creditUsedUsd = 0, customer = null;
    const paymentMethod = String(req.body.paymentMethod || 'ltc').toLowerCase();
    if (!['ltc', 'balance'].includes(paymentMethod)) return res.status(400).json({ error: 'Choose Store Balance or Litecoin.' });
    const signedCustomerDiscordId = getActiveCustomerDiscordId(req);
    if (paymentMethod === 'balance') {
      if (!signedCustomerDiscordId || (discordId && discordId !== signedCustomerDiscordId)) {
        return res.status(401).json({ error: 'Sign in to your customer account with Discord before using Store Balance.' });
      }
      customer = findCustomerByDiscordId(signedCustomerDiscordId);
      if (!customer.email) customer.email = email;
      const available = Number(customer.balanceUsd) || 0;
      if (available < grossUsd) return res.status(400).json({ error: `Insufficient store balance. Available: $${available.toFixed(2)}.` });
      creditUsedUsd = grossUsd;
    }
    const dueUsd = Number(Math.max(0, grossUsd - creditUsedUsd).toFixed(2));
    const address = String(process.env.LTC_WALLET_ADDRESS || '').trim();
    if (dueUsd > 0 && !address) return res.status(503).json({ error: 'LTC payments are not configured yet.' });
    let rateVal = 0, sats = 0;
    if (dueUsd > 0) {
      rateVal = await getLtcUsd();
      sats = Math.ceil((dueUsd / rateVal) * 1e8);
      const active = db.orders.filter(o => o.status === 'awaiting_payment' && o.expiresAt > Date.now()).map(o => o.amountSats);
      while (active.includes(sats)) sats++;
    }
    for (const entry of products) {
      if (entry.tracked && availableInventory(entry.p).length < entry.qty) {
        return res.status(409).json({ error: `Stock changed while checking out ${entry.p.name}. Please try again.` });
      }
    }
    const id = 'UUS-' + crypto.randomBytes(6).toString('hex').toUpperCase();
    const accessToken = crypto.randomBytes(24).toString('hex');
    const items = products.map(({ p, qty, option, optionIndex, tracked }) => {
      const picked = tracked ? availableInventory(p).slice(0, qty) : [];
      return {
        productId: p.id,
        name: p.name,
        optionName: option?.name || '',
        optionIndex,
        deliveryContent: option?.delivery || '',
        inventoryItems: picked.map(x => ({ id: x.id, content: x.content })),
        qty,
        unitUsd: Number(option?.price || p.price)
      };
    });
    for (const item of items) {
      const p = db.products.find(x => x.id === item.productId);
      for (const row of item.inventoryItems || []) {
        const live = p.inventory.find(x => x.id === row.id);
        if (live) live.reservedBy = id;
      }
    }
    const fullyPaid = dueUsd <= 0;
    const orderDiscordId = signedCustomerDiscordId || discordId || null;
    if (signedCustomerDiscordId && !customer) {
      customer = findCustomerByDiscordId(signedCustomerDiscordId);
      if (!customer.email) customer.email = email;
    }
    const order = {
      id,
      accessHash: sha(accessToken),
      email,
      discordId: orderDiscordId,
      customerDiscordId: signedCustomerDiscordId,
      notifications: { email: 'pending', discord: orderDiscordId ? 'pending' : 'not_provided' },
      couponCode: couponCode || null,
      subtotalUsd: Number(subtotal.toFixed(2)),
      discountUsd: Number(discount.toFixed(2)),
      creditUsedUsd,
      grossUsd,
      items,
      totalUsd: grossUsd,
      dueUsd,
      ltcUsd: rateVal,
      amountSats: sats,
      amountLtc: satsToLtc(sats),
      address: dueUsd > 0 ? address : '',
      paymentMethod: paymentMethod === 'balance' ? 'Store Balance' : 'Litecoin (LTC)',
      status: fullyPaid ? 'paid' : 'awaiting_payment',
      createdAt: Date.now(),
      expiresAt: Date.now() + 30 * 60 * 1000
    };
    if (fullyPaid) {
      order.confirmedAt = Date.now();
      order.delivery = items.map(item => ({
        name: item.optionName ? `${item.name} — ${item.optionName}` : item.name,
        content: (item.inventoryItems || []).map(x => x.content).join('\n') || item.deliveryContent || (db.products.find(x => x.id === item.productId)?.delivery || 'Delivery content unavailable. Contact support.')
      }));
      consumeOrderInventory(order);
    }
    db.orders.unshift(order);
    if (coupon) coupon.uses = (coupon.uses || 0) + 1;
    if (customer && creditUsedUsd > 0) customer.balanceUsd = Number((customer.balanceUsd - creditUsedUsd).toFixed(2));
    await saveDB();
    log('ORDER CREATED', `${id} • ${email} • credit $${creditUsedUsd.toFixed(2)}`);
    if (fullyPaid) notifyOrderPaid(order).catch(e => console.error('[Paid notifications]', e.message));
    else notifyOrderCreated(order).catch(e => console.error('[Order notifications]', e.message));
    res.json({
      id,
      accessToken,
      email,
      discordId: orderDiscordId,
      totalUsd: order.totalUsd,
      dueUsd,
      creditUsedUsd,
      paid: fullyPaid,
      amountLtc: order.amountLtc,
      address: order.address,
      expiresAt: order.expiresAt,
      ltcUsd: rateVal,
      notifications: order.notifications
    });
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: e.message || 'Could not create order.' });
  }
});

app.get('/api/orders/:id', (req, res) => {
  const o = db.orders.find(x => x.id === req.params.id);
  if (!o || !safeEq(o.accessHash, sha(req.query.token || ''))) return res.status(404).json({ error: 'Order not found.' });
  res.json({
    id: o.id,
    email: o.email || '',
    discordId: o.discordId || null,
    status: o.status,
    amountLtc: o.amountLtc,
    address: o.address,
    paymentMethod: o.paymentMethod || 'Litecoin (LTC)',
    creditUsedUsd: o.creditUsedUsd || 0,
    dueUsd: o.dueUsd ?? o.totalUsd,
    expiresAt: o.expiresAt,
    txid: o.txid || null,
    delivery: o.status === 'paid' ? o.delivery : null,
    notifications: o.notifications || { email: 'unknown', discord: o.discordId ? 'unknown' : 'not_provided' }
  });
});

async function canAccessGuild(id, configuredGuildId, accessLabel) {
  const guildId = String(configuredGuildId || '').trim();
  const botToken = String(process.env.DISCORD_BOT_TOKEN || '').trim();
  const serverName = accessLabel === 'ADMIN ACCESS' ? 'Admin' : 'Customer';

  if (!validDiscordId(id)) return false;
  if (!validDiscordId(guildId)) {
    throw new Error(`${serverName} server ID is missing or invalid.`);
  }
  if (!botToken) {
    throw new Error('Discord bot token is missing in environment variables.');
  }

  const headers = { Authorization: `Bot ${botToken}` };
  const options = { headers, signal: AbortSignal.timeout(10000) };

  const guildResponse = await fetch(`https://discord.com/api/v10/guilds/${guildId}`, options);
  if (guildResponse.status === 404) {
    throw new Error(`The bot is not in the ${serverName} Discord server (${guildId}). Invite the same bot to that server, then try again.`);
  }
  if (!guildResponse.ok) {
    const detail = await guildResponse.text().catch(() => '');
    console.error(`[${accessLabel}] Guild lookup failed:`, guildResponse.status, detail.slice(0, 500));
    if (guildResponse.status === 401) throw new Error('Discord bot token is invalid. Update DISCORD_BOT_TOKEN in environment variables.');
    if (guildResponse.status === 403) throw new Error(`The bot cannot access the ${serverName} server.`);
    throw new Error(`Could not access the ${serverName} Discord server (HTTP ${guildResponse.status}).`);
  }

  const memberResponse = await fetch(`https://discord.com/api/v10/guilds/${guildId}/members/${encodeURIComponent(id)}`, options);
  if (memberResponse.status === 200) return true;
  if (memberResponse.status === 404) return false;

  const detail = await memberResponse.text().catch(() => '');
  console.error(`[${accessLabel}] Member lookup failed:`, memberResponse.status, detail.slice(0, 500));
  if (memberResponse.status === 401) throw new Error('Discord bot token is invalid. Update DISCORD_BOT_TOKEN in environment variables.');
  if (memberResponse.status === 403) throw new Error(`The bot cannot check members in the ${serverName} server.`);
  throw new Error(`Could not verify ${serverName} server membership (HTTP ${memberResponse.status}).`);
}

async function canAccessAdmin(id) {
  return canAccessGuild(id, process.env.ADMIN_GUILD_ID || process.env.GUILD_ID, 'ADMIN ACCESS');
}

async function canAccessCustomer(id) {
  return canAccessGuild(id, process.env.CUSTOMER_GUILD_ID, 'CUSTOMER ACCESS');
}

// ADMIN REQUEST CODE (MongoDB backed per Discord ID)
app.post('/api/admin/request-code',
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 8 }),
  async (req, res) => {
    const id = String(req.body.discordId || '').trim();
    if (!validDiscordId(id)) {
      return res.status(400).json({ error: 'Enter a valid Discord user ID.' });
    }
    if (!throttle('otp:' + id, 3)) {
      return res.status(429).json({ error: 'Too many codes requested. Try again later.' });
    }

    let isMember;
    try {
      isMember = await canAccessAdmin(id);
    } catch (error) {
      console.error('[ADMIN REQUEST CODE] Membership check failed:', error.message);
      return res.status(502).json({ error: error.message || 'Could not verify Discord server membership.' });
    }
    if (!isMember) {
      return res.status(403).json({ error: 'Your Discord account is not a member of the required server.' });
    }

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    await setOtpRecord('ADMIN', id, {
      hash: sha(code),
      expiresAt: Date.now() + 5 * 60 * 1000,
      attempts: 0
    });

    try {
      await discordEmbedDM(id, code, 'ADMIN');
      return res.json({ ok: true, message: 'A verification code was sent to your Discord DMs.' });
    } catch (e) {
      await deleteOtpRecord('ADMIN', id);
      return res.status(502).json({ error: e.message });
    }
  }
);

// ADMIN VERIFY CODE
app.post('/api/admin/verify-code', async (req, res) => {
  const id = String(req.body.discordId || '').trim();
  const code = String(req.body.code || '').trim();

  if (!validDiscordId(id)) {
    return res.status(400).json({ error: 'Invalid Discord ID.' });
  }

  const record = await getOtpRecord('ADMIN', id);
  if (!record || record.expiresAt < Date.now()) {
    await deleteOtpRecord('ADMIN', id);
    return res.status(400).json({ error: 'Code expired. Request a new one.' });
  }

  const nextAttempts = Number(record.attempts || 0) + 1;
  if (nextAttempts > 5) {
    await deleteOtpRecord('ADMIN', id);
    return res.status(429).json({ error: 'Too many incorrect attempts.' });
  }
  await updateOtpAttempts('ADMIN', id, nextAttempts);

  if (!safeEq(record.hash, sha(code))) {
    return res.status(400).json({ error: 'Incorrect code.' });
  }

  let isMember;
  try {
    isMember = await canAccessAdmin(id);
  } catch (error) {
    await deleteOtpRecord('ADMIN', id);
    console.error('[ADMIN VERIFY CODE] Membership check failed:', error.message);
    return res.status(502).json({ error: error.message || 'Could not verify Discord server membership.' });
  }
  if (!isMember) {
    await deleteOtpRecord('ADMIN', id);
    return res.status(403).json({ error: 'Required Discord server membership not found.' });
  }

  await deleteOtpRecord('ADMIN', id);

  let adminProfile;
  try {
    adminProfile = await getDiscordProfile(id);
  } catch (error) {
    adminProfile = {
      id,
      username: 'Discord user',
      globalName: 'Discord user',
      avatarUrl: `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(id) >> 22n) % 6n)}.png`
    };
  }

  const customerSession = {
    customerDiscordId: req.session.customerDiscordId,
    customerLoginAt: req.session.customerLoginAt,
    customerUntil: req.session.customerUntil,
    customerProfile: req.session.customerProfile
  };

  req.session.regenerate((err) => {
    if (err) {
      console.error('[ADMIN LOGIN] Session regeneration failed:', err.message);
      return res.status(500).json({ error: 'Could not create a secure admin session. Please try again.' });
    }
    Object.assign(req.session, Object.fromEntries(
      Object.entries(customerSession).filter(([, value]) => value !== undefined)
    ));
    req.session.adminId = id;
    req.session.adminProfile = adminProfile;
    req.session.adminUntil = Date.now() + AUTH_SESSION_TTL;
    req.session.cookie.maxAge = AUTH_SESSION_TTL;
    req.session.save((saveErr) => {
      if (saveErr) {
        console.error('[ADMIN LOGIN] Session save failed:', saveErr.message);
        return res.status(500).json({ error: 'Could not save your admin session. Please try again.' });
      }
      log('ADMIN LOGIN', id);
      return res.json({ ok: true });
    });
  });
});

app.post('/api/admin/logout', admin, (req, res) => {
  delete req.session.adminId;
  delete req.session.adminUntil;
  delete req.session.adminProfile;
  req.session.save(err => err ? res.status(500).json({ error: 'Could not end admin session.' }) : res.json({ ok: true }));
});

app.get('/api/admin/me', admin, async (req, res) => {
  if (!req.session.adminProfile) {
    try { req.session.adminProfile = await getDiscordProfile(req.session.adminId); } catch {
      const id = String(req.session.adminId);
      req.session.adminProfile = {
        id,
        username: 'Discord user',
        globalName: 'Discord user',
        avatarUrl: `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(id) >> 22n) % 6n)}.png`
      };
    }
    req.session.save(() => {});
  }
  res.json({ id: req.session.adminId, ...req.session.adminProfile });
});

app.get('/api/admin/overview', admin, (req, res) => {
  const paid = db.orders.filter(o => o.status === 'paid');
  const recent = [...db.orders].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 8).map(o => ({ ...o, accessHash: undefined, delivery: undefined }));
  const customers = new Set(db.orders.map(o => String(o.email || '').toLowerCase()).filter(Boolean));
  res.json({
    revenueUsd: paid.reduce((sum, o) => sum + Number(o.totalUsd || 0), 0),
    orders: db.orders.length,
    pending: db.orders.filter(o => o.status === 'awaiting_payment').length,
    activeProducts: db.products.filter(p => p.active !== false).length,
    customers: Math.max(customers.size, db.customers.length),
    reviews: db.vouches.length,
    outOfStock: db.products.filter(p => p.stockStatus === 'out_of_stock').length,
    subscribers: (db.restockSubscribers || []).filter(x => x.active !== false).length,
    recent
  });
});

function autoStoreUpdate(p, type, message = '') {
  const u = {
    id: crypto.randomUUID(),
    title: type === 'restock' ? 'Product restocked' : 'New product added',
    product: p.name,
    type,
    message: message || p.description || '',
    price: Number(p.price || 0),
    oldPrice: null,
    stock: p.stockStatus === 'in_stock' ? 'Available' : p.stockStatus === 'on_hold' ? 'On hold' : 'Out of stock',
    visible: true,
    createdAt: Date.now(),
    auto: true
  };
  db.updates.unshift(u);
  db.updates = db.updates.slice(0, 250);
  return u;
}

async function sendRestockBroadcast(product, kind) {
  const list = (db.restockSubscribers || []).filter(x => x.active !== false && x.email);
  if (!list.length || !process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) return { sent: 0, configured: false };
  const subject = kind === 'restock' ? `Back in stock: ${product.name}` : `New product: ${product.name}`;
  const site = String(process.env.PUBLIC_URL || '').replace(/\/$/, '');
  const logo = storeLogoUrl();
  const safe = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const html = `<div style="font-family:Arial;background:#061116;color:#dff;padding:24px"><div style="max-width:560px;margin:auto">${logo ? `<img src="${safe(logo)}" width="64" height="64" alt="ULTRA UP STORE" style="display:block;border-radius:14px;margin-bottom:18px">` : ''}<h2 style="color:#24d4df">ULTRA UP STORE</h2><h3>${safe(subject)}</h3><p>${safe(product.description || 'A new update is available in the store.')}</p><p><b>$${Number(product.price || 0).toFixed(2)}</b></p><a href="${safe(site)}" style="color:#24d4df">Visit Store</a><p style="font-size:11px;color:#899ba2">You subscribed to store notifications. Contact store support to unsubscribe.</p></div></div>`;
  let sent = 0;
  for (const sub of list) {
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [sub.email], subject, html }),
        signal: AbortSignal.timeout(10000)
      });
      if (r.ok) sent++;
    } catch {}
  }
  return { sent, configured: true };
}

app.get('/api/admin/products', admin, (req, res) => res.json(db.products));

app.post('/api/admin/products', admin, async (req, res) => {
  try {
    const p = cleanProduct(req.body);
    db.products.unshift(p);
    const u = autoStoreUpdate(p, 'new', 'New product is now available in the store.');
    u.visible = req.body.notifySite !== false;
    await saveDB();
    log('PRODUCT CREATED', p.name);
    let emailResult = { sent: 0, configured: false };
    if (req.body.notifyEmail === true) emailResult = await sendRestockBroadcast(p, 'new');
    res.json({ ...p, notification: { site: u.visible, emailRequested: req.body.notifyEmail === true, emailSent: emailResult.sent, emailConfigured: emailResult.configured } });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.put('/api/admin/products/:id', admin, async (req, res) => {
  try {
    const i = db.products.findIndex(p => p.id === req.params.id);
    if (i < 0) return res.status(404).json({ error: 'Product not found.' });
    const old = db.products[i];
    const oldAvailable = availableInventory(old).length;
    const updated = cleanProduct(req.body, old);
    const newAvailable = availableInventory(updated).length;
    db.products[i] = updated;
    let update = null, notifyKind = 'new';
    if (newAvailable > oldAvailable) {
      update = autoStoreUpdate(updated, 'restock', 'New individual stock items have been added.');
      notifyKind = 'restock';
    } else if (old.stockStatus !== 'in_stock' && updated.stockStatus === 'in_stock') {
      update = autoStoreUpdate(updated, 'restock', 'Product is back in stock.');
      notifyKind = 'restock';
    } else if (old.stockStatus !== updated.stockStatus) {
      update = autoStoreUpdate(updated, updated.stockStatus === 'in_stock' ? 'restock' : 'new', `Availability changed to ${String(updated.stockStatus || 'in_stock').replaceAll('_', ' ')}.`);
    } else if (Number(old.price) !== Number(updated.price)) {
      update = autoStoreUpdate(updated, 'new', `Price updated from $${Number(old.price || 0).toFixed(2)} to $${Number(updated.price || 0).toFixed(2)}.`);
    }
    if (update && req.body.notifySite === false) update.visible = false;
    await saveDB();
    log('PRODUCT UPDATED', db.products[i].name);
    let emailResult = { sent: 0, configured: false };
    if (update && req.body.notifyEmail === true && (notifyKind === 'restock' || old.stockStatus !== updated.stockStatus)) {
      emailResult = await sendRestockBroadcast(updated, notifyKind);
    }
    res.json({ ...db.products[i], notification: { site: update ? update.visible : false, emailRequested: req.body.notifyEmail === true, emailSent: emailResult.sent, emailConfigured: emailResult.configured } });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.delete('/api/admin/products/:id', admin, async (req, res) => {
  const i = db.products.findIndex(p => p.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: 'Product not found.' });
  const [p] = db.products.splice(i, 1);
  await saveDB();
  log('PRODUCT DELETED', p.name);
  res.json({ ok: true });
});

app.get('/api/admin/orders', admin, (req, res) => res.json(db.orders.map(o => ({ ...o, accessHash: undefined, delivery: undefined }))));

app.post('/api/admin/orders/:id/refund-note', admin, async (req, res) => {
  const o = db.orders.find(x => x.id === req.params.id);
  if (!o) return res.status(404).json({ error: 'Order not found.' });
  o.adminNote = String(req.body.note || '').slice(0, 500);
  await saveDB();
  res.json({ ok: true });
});

app.get('/api/admin/activity', admin, (req, res) => res.json(db.activity.slice(0, 100)));

app.get('/api/admin/settings', admin, (req, res) => res.json({
  ...db.settings,
  ltcConfigured: !!process.env.LTC_WALLET_ADDRESS,
  guildConfigured: !!(process.env.ADMIN_GUILD_ID || process.env.GUILD_ID),
  roleConfigured: allowedRoles.size > 0
}));

app.put('/api/admin/settings', admin, async (req, res) => {
  const b = req.body || {};
  const str = (v, max) => String(v ?? '').trim().slice(0, max);
  db.settings.storeName = str(b.storeName || 'ULTRA UP STORE', 70) || 'ULTRA UP STORE';
  db.settings.logoUrl = str(b.logoUrl || '/logo.png', 500);
  db.settings.faviconUrl = str(b.faviconUrl || '/logo.png', 500);
  db.settings.accentColor = /^#[0-9a-fA-F]{6}$/.test(b.accentColor) ? b.accentColor : '#24d4df';
  db.settings.announcement = str(b.announcement, 500);
  db.settings.announcementEnabled = !!b.announcementEnabled;
  db.settings.popupTitle = str(b.popupTitle, 100);
  db.settings.popupText = str(b.popupText, 500);
  db.settings.popupEnabled = !!b.popupEnabled;
  db.settings.discordUrl = str(b.discordUrl || 'https://discord.gg/Ultra-Up', 300);
  db.settings.telegramUrl = str(b.telegramUrl, 300);
  await saveDB();
  log('SETTINGS UPDATED', 'Branding / announcements / popup');
  res.json({ ok: true });
});

function findCustomer(email) {
  const normalized = String(email || '').trim().toLowerCase();
  let c = db.customers.find(x => String(x.email || '').toLowerCase() === normalized);
  if (!c) {
    c = { email: normalized, balanceUsd: 0, createdAt: Date.now() };
    db.customers.push(c);
    saveDB();
  }
  return c;
}

function findCustomerByDiscordId(discordId) {
  const id = String(discordId || '').trim();
  let c = db.customers.find(x => String(x.discordId || '') === id);
  if (!c) {
    c = { discordId: id, email: '', balanceUsd: 0, createdAt: Date.now() };
    db.customers.push(c);
    saveDB();
  }
  return c;
}

// CUSTOMER REQUEST CODE (MongoDB backed per Discord ID)
app.post('/api/customer/request-code', rateLimit({ windowMs: 15 * 60 * 1000, limit: 5 }), async (req, res) => {
  const discordId = String(req.body?.discordId || '').trim();
  if (!validDiscordId(discordId)) {
    return res.status(400).json({ error: 'Enter a valid Discord user ID.' });
  }
  if (!throttle('customer-otp:' + discordId, 3)) {
    return res.status(429).json({ error: 'Too many codes requested. Try again later.' });
  }

  let isMember;
  try {
    isMember = await canAccessCustomer(discordId);
  } catch (error) {
    console.error('[CUSTOMER REQUEST CODE] Membership check failed:', error.message);
    return res.status(502).json({ error: error.message || 'Could not verify Discord server membership.' });
  }
  if (!isMember) {
    return res.status(403).json({ error: 'This Discord account was not found in the Customer server. Make sure you entered the ID of the account that joined the Customer server.' });
  }

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await setOtpRecord('CUSTOMER', discordId, {
    hash: sha(code),
    expiresAt: Date.now() + 5 * 60 * 1000,
    attempts: 0
  });

  try {
    await discordEmbedDM(discordId, code, 'CUSTOMER');
    return res.json({ ok: true, message: 'A verification code was sent to your Discord DMs.' });
  } catch (error) {
    await deleteOtpRecord('CUSTOMER', discordId);
    console.error('[CUSTOMER REQUEST CODE] Discord DM failed:', error.message);
    return res.status(502).json({ error: error.message || 'Could not send the Discord verification code.' });
  }
});

// CUSTOMER VERIFY CODE
app.post('/api/customer/verify-code', rateLimit({ windowMs: 15 * 60 * 1000, limit: 10 }), async (req, res) => {
  const discordId = String(req.body?.discordId || '').trim();
  const code = String(req.body?.code || '').trim();
  if (!validDiscordId(discordId) || !/^\d{6}$/.test(code)) {
    return res.status(400).json({ error: 'Enter a valid Discord ID and 6-digit code.' });
  }

  const item = await getOtpRecord('CUSTOMER', discordId);
  if (!item || item.expiresAt < Date.now()) {
    await deleteOtpRecord('CUSTOMER', discordId);
    return res.status(400).json({ error: 'Code expired. Request a new one.' });
  }

  const nextAttempts = Number(item.attempts || 0) + 1;
  if (nextAttempts > 5) {
    await deleteOtpRecord('CUSTOMER', discordId);
    return res.status(429).json({ error: 'Too many incorrect attempts. Request a new code.' });
  }
  await updateOtpAttempts('CUSTOMER', discordId, nextAttempts);

  if (!safeEq(item.hash, sha(code))) {
    return res.status(400).json({ error: 'Incorrect verification code.' });
  }

  let isMember;
  try {
    isMember = await canAccessCustomer(discordId);
  } catch (error) {
    await deleteOtpRecord('CUSTOMER', discordId);
    console.error('[CUSTOMER VERIFY CODE] Membership check failed:', error.message);
    return res.status(502).json({ error: error.message || 'Could not verify Discord server membership.' });
  }
  if (!isMember) {
    await deleteOtpRecord('CUSTOMER', discordId);
    return res.status(403).json({ error: 'This Discord account is no longer a member of the Customer server.' });
  }

  await deleteOtpRecord('CUSTOMER', discordId);
  const customer = findCustomerByDiscordId(discordId);
  let customerProfile;
  try {
    customerProfile = await getDiscordProfile(discordId);
  } catch (error) {
    customerProfile = {
      id: discordId,
      username: 'Discord user',
      globalName: 'Discord user',
      avatarUrl: `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(discordId) >> 22n) % 6n)}.png`
    };
  }

  const adminSession = {
    adminId: req.session.adminId,
    adminUntil: req.session.adminUntil,
    adminProfile: req.session.adminProfile
  };

  req.session.regenerate((err) => {
    if (err) {
      console.error('[CUSTOMER LOGIN] Session regeneration failed:', err.message);
      return res.status(500).json({ error: 'Could not create a secure customer session. Please try again.' });
    }
    Object.assign(req.session, Object.fromEntries(
      Object.entries(adminSession).filter(([, value]) => value !== undefined)
    ));
    req.session.customerDiscordId = discordId;
    req.session.customerProfile = customerProfile;
    req.session.customerLoginAt = Date.now();
    req.session.customerUntil = Date.now() + AUTH_SESSION_TTL;
    req.session.cookie.maxAge = AUTH_SESSION_TTL;
    req.session.save((saveErr) => {
      if (saveErr) {
        console.error('[CUSTOMER LOGIN] Session save failed:', saveErr.message);
        return res.status(500).json({ error: 'Could not save your customer session. Please try again.' });
      }
      log('CUSTOMER LOGIN', discordId);
      return res.json({
        ok: true,
        discordId,
        username: customerProfile.username,
        globalName: customerProfile.globalName,
        avatarUrl: customerProfile.avatarUrl,
        balanceUsd: Number(customer.balanceUsd || 0)
      });
    });
  });
});

app.get('/api/customer/me', async (req, res) => {
  const discordId = getActiveCustomerDiscordId(req);
  if (!discordId) return res.status(401).json({ error: 'Customer session expired. Please sign in again.' });
  const customer = findCustomerByDiscordId(discordId);
  if (!req.session.customerProfile) {
    try { req.session.customerProfile = await getDiscordProfile(discordId); } catch {
      req.session.customerProfile = {
        id: discordId,
        username: 'Discord user',
        globalName: 'Discord user',
        avatarUrl: `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(discordId) >> 22n) % 6n)}.png`
      };
    }
    req.session.save(() => {});
  }
  return res.json({
    discordId,
    email: customer.email || '',
    balanceUsd: Number(customer.balanceUsd || 0),
    ...req.session.customerProfile
  });
});

app.get('/api/customer/orders', (req, res) => {
  const discordId = getActiveCustomerDiscordId(req);
  if (!discordId) return res.status(401).json({ error: 'Customer session expired. Please sign in again.' });
  const customer = findCustomerByDiscordId(discordId);
  const linkedEmail = String(customer.email || '').toLowerCase();
  const rows = db.orders.filter(o =>
    String(o.customerDiscordId || '') === discordId ||
    (!Object.prototype.hasOwnProperty.call(o, 'customerDiscordId') && String(o.discordId || '') === discordId) ||
    (linkedEmail && String(o.email || '').toLowerCase() === linkedEmail)
  ).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const paid = rows.filter(o => o.status === 'paid');
  return res.json({
    discordId,
    email: customer.email || '',
    balanceUsd: Number(customer.balanceUsd || 0),
    memberSince: customer.createdAt || rows[rows.length - 1]?.createdAt || Date.now(),
    totalOrders: rows.length,
    paidOrders: paid.length,
    spentUsd: Number(paid.reduce((sum, o) => sum + Number(o.totalUsd || 0), 0).toFixed(2)),
    orders: rows.slice(0, 100).map(o => ({
      id: o.id,
      status: o.status,
      totalUsd: Number(o.totalUsd || 0),
      dueUsd: Number(o.dueUsd ?? o.totalUsd ?? 0),
      creditUsedUsd: Number(o.creditUsedUsd || 0),
      paymentMethod: o.paymentMethod || 'Litecoin (LTC)',
      createdAt: o.createdAt,
      txid: o.txid || null,
      items: (o.items || []).map(i => ({ name: i.name, qty: Number(i.qty) || 1, unitUsd: Number(i.unitUsd) || 0 }))
    }))
  });
});

app.post('/api/customer/logout', (req, res) => {
  delete req.session.customerDiscordId;
  delete req.session.customerLoginAt;
  delete req.session.customerUntil;
  delete req.session.customerProfile;
  req.session.save(err => err
    ? res.status(500).json({ error: 'Could not end customer session.' })
    : res.json({ ok: true })
  );
});

app.post('/api/notifications/subscribe', rateLimit({ windowMs: 60 * 60 * 1000, limit: 5 }), async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: 'Enter a valid email address.' });
  db.restockSubscribers = db.restockSubscribers || [];
  const existing = db.restockSubscribers.find(x => x.email === email);
  if (existing) {
    existing.active = true;
    existing.updatedAt = Date.now();
    await saveDB();
    return res.json({ ok: true, message: 'You are subscribed to store updates.' });
  }
  db.restockSubscribers.push({ id: crypto.randomUUID(), email, active: true, createdAt: Date.now() });
  await saveDB();
  res.json({ ok: true, message: 'You are subscribed to store updates.' });
});

app.post('/api/notifications/unsubscribe', rateLimit({ windowMs: 60 * 60 * 1000, limit: 10 }), async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const sub = (db.restockSubscribers || []).find(x => x.email === email);
  if (sub) {
    sub.active = false;
    sub.updatedAt = Date.now();
    await saveDB();
  }
  res.json({ ok: true });
});

app.get('/api/updates', (req, res) => res.json(db.updates.filter(u => u.visible !== false).slice(0, 60)));
app.get('/api/admin/updates', admin, (req, res) => res.json(db.updates));

app.post('/api/admin/updates', admin, async (req, res) => {
  const title = String(req.body.title || '').trim().slice(0, 90);
  const product = String(req.body.product || '').trim().slice(0, 90);
  const type = req.body.type === 'restock' ? 'restock' : 'new';
  const message = String(req.body.message || '').trim().slice(0, 240);
  const price = Number(req.body.price);
  const oldPrice = Number(req.body.oldPrice || 0);
  const stock = String(req.body.stock || '').trim().slice(0, 80);
  if (!title || !product || !Number.isFinite(price) || price < 0) return res.status(400).json({ error: 'Enter title, product name, and a valid price.' });
  const u = { id: crypto.randomUUID(), title, product, type, message, price, oldPrice: oldPrice > 0 ? oldPrice : null, stock, visible: true, createdAt: Date.now() };
  db.updates.unshift(u);
  await saveDB();
  log('STORE UPDATE CREATED', title);
  res.json(u);
});

app.patch('/api/admin/updates/:id', admin, async (req, res) => {
  const u = db.updates.find(x => x.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'Update not found' });
  u.visible = req.body.visible !== false;
  await saveDB();
  res.json(u);
});

app.delete('/api/admin/updates/:id', admin, async (req, res) => {
  db.updates = db.updates.filter(x => x.id !== req.params.id);
  await saveDB();
  log('STORE UPDATE DELETED', req.params.id);
  res.json({ ok: true });
});

app.get('/api/vouches', (req, res) => res.json(db.vouches.filter(v => v.visible !== false).slice(0, 30)));

app.post('/api/vouches', rateLimit({ windowMs: 60 * 60 * 1000, limit: 3 }), async (req, res) => {
  const orderId = String(req.body.orderId || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const name = String(req.body.name || 'Customer').trim().slice(0, 50);
  const rating = Number(req.body.rating);
  const message = String(req.body.message || '').trim().slice(0, 500);
  const order = db.orders.find(o => o.id === orderId && o.email === email && o.status === 'paid');
  if (!order) return res.status(400).json({ error: 'A completed order matching this email is required to leave a vouch.' });
  if (db.vouches.some(v => v.orderId === orderId)) return res.status(409).json({ error: 'A vouch has already been submitted for this order.' });
  if (!Number.isInteger(rating) || rating < 1 || rating > 5 || message.length < 5) return res.status(400).json({ error: 'Choose a rating and write at least 5 characters.' });
  const v = { id: crypto.randomUUID(), orderId, email, name: name || 'Customer', rating, message, visible: true, createdAt: Date.now() };
  db.vouches.unshift(v);
  await saveDB();
  log('CUSTOMER VOUCH', `${email} rated ${rating}/5`);
  res.json({ ok: true });
});

app.get('/api/admin/customers', admin, (req, res) => {
  const byDiscord = new Map();
  const emailToDiscord = new Map();

  for (const c of db.customers || []) {
    const id = validDiscordId(c.discordId) ? String(c.discordId) : '';
    const email = String(c.email || '').trim().toLowerCase();
    if (id && email) emailToDiscord.set(email, id);
  }

  const ensureRow = (discordId, email = '') => {
    const id = validDiscordId(discordId) ? String(discordId) : '';
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const key = id || (normalizedEmail ? `email:${normalizedEmail}` : '');
    if (!key) return null;
    if (!byDiscord.has(key)) {
      byDiscord.set(key, {
        discordId: id,
        email: normalizedEmail,
        orders: 0,
        paidOrders: 0,
        spentUsd: 0,
        balanceUsd: 0,
        lastOrder: 0,
        createdAt: 0
      });
    }
    const row = byDiscord.get(key);
    if (!row.email && normalizedEmail) row.email = normalizedEmail;
    if (!row.discordId && id) row.discordId = id;
    return row;
  };

  for (const c of db.customers || []) {
    const row = ensureRow(c.discordId, c.email);
    if (!row) continue;
    row.balanceUsd = Number(c.balanceUsd || 0);
    row.createdAt = Number(c.createdAt || row.createdAt || 0);
    row.lastOrder = Math.max(row.lastOrder, Number(c.updatedAt || c.createdAt || 0));
  }

  for (const o of db.orders || []) {
    const email = String(o.email || '').trim().toLowerCase();
    const linkedId = validDiscordId(o.customerDiscordId) ? o.customerDiscordId
      : validDiscordId(o.discordId) ? o.discordId
      : emailToDiscord.get(email) || '';
    const row = ensureRow(linkedId, email);
    if (!row) continue;
    row.orders++;
    if (o.status === 'paid') {
      row.paidOrders++;
      row.spentUsd += Number(o.totalUsd || 0);
    }
    row.lastOrder = Math.max(row.lastOrder, Number(o.createdAt || 0));
  }

  res.json([...byDiscord.values()]
    .map(row => ({
      ...row,
      spentUsd: Number(row.spentUsd.toFixed(2)),
      balanceUsd: Number(row.balanceUsd.toFixed(2)),
      lastActivity: row.lastOrder || row.createdAt || 0
    }))
    .sort((a, b) => (b.lastActivity || 0) - (a.lastActivity || 0)));
});

app.post('/api/admin/customers/credit', admin, async (req, res) => {
  const discordId = String(req.body.discordId || '').trim();
  const amount = Number(req.body.amount);
  const note = String(req.body.note || 'Admin wallet credit').trim().slice(0, 180);
  if (!validDiscordId(discordId) || !Number.isFinite(amount) || amount <= 0 || amount > 10000) {
    return res.status(400).json({ error: 'Enter a valid customer Discord ID and credit amount.' });
  }

  const customer = findCustomerByDiscordId(discordId);
  customer.balanceUsd = Number((Number(customer.balanceUsd || 0) + amount).toFixed(2));
  customer.updatedAt = Date.now();
  await saveDB();
  log('CUSTOMER BALANCE CREDIT', `Discord ID ${discordId} +$${amount.toFixed(2)} — ${note}`);
  res.json({ ok: true, discordId, balanceUsd: customer.balanceUsd });
});

app.get('/api/admin/vouches', admin, (req, res) => res.json(db.vouches));

app.post('/api/admin/vouches/sync-discord', admin, async (req, res) => {
  try {
    const result = await syncDiscordFeedback();
    res.json({ ok: true, ...result, lastSyncAt: feedbackSyncState.lastSyncAt, lastError: feedbackSyncState.lastError });
  } catch (error) {
    res.status(502).json({ error: error.message || 'Could not sync Discord feedback.' });
  }
});

app.get('/api/admin/vouches/sync-status', admin, (req, res) => res.json({
  channelId: String(process.env.DISCORD_FEEDBACK_CHANNEL_ID || ''),
  lastSyncAt: feedbackSyncState.lastSyncAt,
  lastError: feedbackSyncState.lastError
}));

app.post('/api/admin/vouches', admin, async (req, res) => {
  const name = String(req.body.name || 'Customer').trim().slice(0, 50);
  const rating = Number(req.body.rating);
  const message = String(req.body.message || '').trim().slice(0, 500);
  if (!name || !Number.isInteger(rating) || rating < 1 || rating > 5 || message.length < 5) return res.status(400).json({ error: 'Enter customer name, rating and message.' });
  const v = { id: crypto.randomUUID(), name, rating, message, visible: true, createdAt: Date.now(), adminAdded: true };
  db.vouches.unshift(v);
  await saveDB();
  log('ADMIN ADDED VOUCH', name);
  res.json(v);
});

app.patch('/api/admin/vouches/:id', admin, async (req, res) => {
  const v = db.vouches.find(x => x.id === req.params.id);
  if (!v) return res.status(404).json({ error: 'Vouch not found.' });
  v.visible = req.body.visible !== false;
  await saveDB();
  res.json(v);
});

app.delete('/api/admin/vouches/:id', admin, async (req, res) => {
  db.vouches = db.vouches.filter(x => x.id !== req.params.id);
  await saveDB();
  log('VOUCH DELETED', req.params.id);
  res.json({ ok: true });
});

app.get('/api/admin/coupons', admin, (req, res) => res.json(db.coupons));

app.post('/api/admin/coupons', admin, async (req, res) => {
  const code = String(req.body.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
  const value = Number(req.body.value);
  const type = req.body.type === 'fixed' ? 'fixed' : 'percent';
  if (code.length < 3 || !Number.isFinite(value) || value <= 0 || (type === 'percent' && value > 100)) return res.status(400).json({ error: 'Enter a valid coupon code and discount.' });
  if (db.coupons.some(c => c.code === code)) return res.status(409).json({ error: 'Coupon already exists.' });
  const c = { id: crypto.randomUUID(), code, value, type, active: true, uses: 0, maxUses: Number(req.body.maxUses) || 0, expiresAt: req.body.expiresAt ? new Date(req.body.expiresAt).getTime() : null, createdAt: Date.now() };
  db.coupons.unshift(c);
  await saveDB();
  log('COUPON CREATED', code);
  res.json(c);
});

app.patch('/api/admin/coupons/:id', admin, async (req, res) => {
  const c = db.coupons.find(x => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'Coupon not found' });
  c.active = req.body.active !== false;
  await saveDB();
  res.json(c);
});

app.delete('/api/admin/coupons/:id', admin, async (req, res) => {
  db.coupons = db.coupons.filter(x => x.id !== req.params.id);
  await saveDB();
  log('COUPON DELETED', req.params.id);
  res.json({ ok: true });
});

app.get('/api/admin/webhook-logs', admin, (req, res) => res.json(db.webhookLogs.slice(0, 200)));
app.get('/api/admin/invoices', admin, (req, res) => res.json(db.orders.map(o => ({ id: o.id, email: o.email || '', totalUsd: o.totalUsd, status: o.status, createdAt: o.createdAt, txid: o.txid || '' }))));

app.get('/invoice/:id', (req, res) => {
  const o = db.orders.find(x => x.id === req.params.id);
  if (!o || !safeEq(o.accessHash, sha(req.query.token || ''))) return res.status(404).send('Invoice not found');
  const safeHtml = v => String(v ?? '').replace(/[&<>\"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;' }[c]));
  const requestBase = `${req.protocol}://${req.get('host')}`.replace(/\/$/, '');
  const configuredLogo = String(db.settings.logoUrl || '/logo.png').trim();
  const logo = /^https?:\/\//i.test(configuredLogo) ? configuredLogo : `${requestBase}${configuredLogo.startsWith('/') ? configuredLogo : `/${configuredLogo}`}`;
  const items = (o.items || []).map(x => `<tr><td><b>${safeHtml(x.name)}${x.optionName ? ' — ' + safeHtml(x.optionName) : ''}</b><small>Quantity: ${Number(x.qty) || 1}</small></td><td class="right">$${(Number(x.unitUsd) * Number(x.qty)).toFixed(2)}</td></tr>`).join('');
  const delivery = o.status === 'paid' ? (o.delivery || []).map(x => `<article class="delivery"><h3>${safeHtml(x.name)}</h3><pre>${safeHtml(x.content)}</pre></article>`).join('') : '';
  res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#07151b"><title>Invoice ${safeHtml(o.id)} | ULTRA STORE</title><style>
  *{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 15% 0,#12333b 0,transparent 32%),#071015;color:#eaf7f8;font:14px/1.6 Manrope,Arial,sans-serif;padding:30px 16px}.wrap{max-width:900px;margin:0 auto}.toolbar{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:18px}.toolbar a,.toolbar button{border:1px solid #25434a;border-radius:10px;padding:10px 14px;background:#10232a;color:#dffbfc;text-decoration:none;font-weight:700;font-size:12px;cursor:pointer}.paper{background:#f8fbfc;color:#17272d;border-radius:22px;overflow:hidden;box-shadow:0 30px 90px #0008}.head{padding:28px 34px;background:#091920;color:#efffff;border-bottom:4px solid #24d4df;display:flex;align-items:center;justify-content:space-between;gap:20px}.brand{display:flex;align-items:center;gap:14px}.brand img{width:54px;height:54px;border-radius:14px;object-fit:cover}.brand strong{display:block;font-size:17px;letter-spacing:1.5px}.brand small{color:#8daeb5;font-size:10px;letter-spacing:2px}.status{padding:8px 12px;border-radius:30px;background:${o.status === 'paid' ? '#123c30' : '#47391b'};color:${o.status === 'paid' ? '#8df0bd' : '#ffdc8c'};font-size:10px;font-weight:800;letter-spacing:1px}.content{padding:30px 34px}.title{display:flex;justify-content:space-between;gap:20px;align-items:flex-start;margin-bottom:25px}.title h1{font-size:28px;margin:0 0 4px;color:#142930}.title p{margin:0;color:#708087;font-size:12px}.meta{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:24px}.meta div{padding:14px;border:1px solid #e0e9eb;border-radius:12px;background:#fff;min-width:0}.meta label{display:block;color:#829198;font-size:9px;letter-spacing:1.2px;font-weight:800}.meta b{display:block;margin-top:5px;color:#172b31;font-size:12px;overflow-wrap:anywhere}.items{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e2eaec;border-radius:12px;overflow:hidden}.items th{text-align:left;padding:12px 14px;background:#eff6f7;color:#718188;font-size:9px;letter-spacing:1.2px}.items td{padding:15px 14px;border-top:1px solid #e8eef0;font-size:12px}.items small{display:block;color:#87959b;margin-top:4px}.right{text-align:right}.totals{margin:18px 0 0 auto;max-width:300px;padding:17px 0;border-top:1px solid #dce6e8;display:flex;justify-content:space-between;align-items:center;color:#6e7f85;font-size:12px}.totals strong{font-size:24px;color:#10272e}.payment{margin-top:24px;padding:16px 18px;background:#edf6f7;border:1px solid #dce9eb;border-radius:12px;display:grid;grid-template-columns:1fr 1fr;gap:12px}.payment span{display:block;color:#7d8d92;font-size:9px;letter-spacing:1px}.payment b{display:block;color:#1c333a;font-size:11px;overflow-wrap:anywhere}.delivery-wrap{margin-top:26px}.delivery-wrap>h2{font-size:14px;color:#162d34}.delivery{padding:15px;margin:10px 0;border:1px solid #dce7e9;border-radius:12px;background:#fff}.delivery h3{font-size:12px;margin:0 0 8px}.delivery pre{white-space:pre-wrap;overflow-wrap:anywhere;margin:0;font:12px/1.6 Consolas,monospace;color:#31464d}.foot{padding:17px 30px;text-align:center;color:#829298;font-size:10px;background:#f0f6f7;border-top:1px solid #e3ebed}@media(max-width:640px){body{padding:14px 10px}.head,.content{padding:20px}.head{align-items:flex-start}.brand img{width:44px;height:44px}.brand strong{font-size:13px}.title{display:block}.status{display:inline-block;margin-top:12px}.meta{grid-template-columns:1fr 1fr}.payment{grid-template-columns:1fr}.toolbar{align-items:stretch}.toolbar>*{flex:1;text-align:center}}@media print{body{padding:0;background:#fff}.toolbar{display:none}.paper{box-shadow:none;border-radius:0}.head{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
  </style></head><body><div class="wrap"><div class="toolbar"><a href="/">← Back to store</a><button onclick="window.print()">Download / Print invoice</button></div><main class="paper"><header class="head"><div class="brand"><img src="${safeHtml(logo)}" alt="ULTRA STORE"><div><strong>ULTRA STORE</strong><small>PREMIUM DIGITAL GOODS</small></div></div><div class="status">${o.status === 'paid' ? 'PAYMENT CONFIRMED' : 'AWAITING PAYMENT'}</div></header><section class="content"><div class="title"><div><h1>Order invoice</h1><p>Thank you for choosing ULTRA STORE.</p></div><div style="text-align:right;color:#87959b;font-size:10px">INVOICE<br><b style="color:#172b31;font-size:13px">${safeHtml(o.id)}</b></div></div><div class="meta"><div><label>ORDER REFERENCE</label><b>${safeHtml(o.id)}</b></div><div><label>EMAIL ADDRESS</label><b>${safeHtml(o.email || '—')}</b></div><div><label>ORDER DATE</label><b>${new Date(o.createdAt).toLocaleString('en-GB')}</b></div></div><table class="items"><thead><tr><th>PRODUCT</th><th class="right">AMOUNT</th></tr></thead><tbody>${items}</tbody></table><div class="totals"><span>ORDER TOTAL</span><strong>$${Number(o.totalUsd).toFixed(2)}</strong></div>${Number(o.creditUsedUsd || 0) > 0 ? `<div class="totals"><span>STORE BALANCE USED</span><strong>−$${Number(o.creditUsedUsd).toFixed(2)}</strong></div><div class="totals"><span>AMOUNT PAID BY LTC</span><strong>$${Number(o.dueUsd || 0).toFixed(2)}</strong></div>` : ''}<div class="payment"><div><span>PAYMENT METHOD</span><b>${safeHtml(o.paymentMethod || 'Litecoin (LTC)')}</b></div><div><span>EXACT PAYMENT AMOUNT</span><b>${Number(o.amountSats || 0) > 0 ? safeHtml(o.amountLtc) + ' LTC' : 'Paid with store balance'}</b></div><div><span>PAYMENT STATUS</span><b>${safeHtml(o.status.toUpperCase())}</b></div><div><span>TRANSACTION ID</span><b>${safeHtml(o.txid || 'Pending confirmation')}</b></div></div>${delivery ? `<div class="delivery-wrap"><h2>DELIVERED ITEMS</h2>${delivery}</div>` : ''}${o.status === 'paid' ? `<div class="vouch-box" style="margin-top:26px;padding:20px;border:1px solid #dce8eb;border-radius:14px;background:#f8fbfc"><h2 style="margin:0 0 8px;color:#172b31;font-size:17px">Share your experience</h2><p style="color:#687a81;font-size:12px">Leave a rating for your completed purchase.</p><form id="vouchForm"><input type="hidden" name="orderId" value="${safeHtml(o.id)}"><input type="hidden" name="email" value="${safeHtml(o.email)}"><label style="display:block;margin:12px 0;color:#43565e;font-size:12px">Rating <select name="rating" style="padding:10px;border:1px solid #cad8dc;border-radius:8px"><option value="5">5 stars</option><option value="4">4 stars</option><option value="3">3 stars</option><option value="2">2 stars</option><option value="1">1 star</option></select></label><textarea name="message" required minlength="5" maxlength="500" placeholder="How was your experience?" style="width:100%;min-height:80px;padding:12px;border:1px solid #cad8dc;border-radius:8px"></textarea><button style="margin-top:10px;padding:11px 18px;border:0;border-radius:8px;background:#22c5d5;color:#06232a;font-weight:800">SUBMIT VOUCH</button><span id="vouchResult" style="margin-left:10px;font-size:12px"></span></form></div><script>document.getElementById('vouchForm').addEventListener('submit',async e=>{e.preventDefault();const body=Object.fromEntries(new FormData(e.target).entries());body.rating=Number(body.rating);const out=document.getElementById('vouchResult');try{const r=await fetch('/api/vouches',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error);out.textContent='Thank you for your feedback.';e.target.remove()}catch(err){out.textContent=err.message}})</script>` : ''}</section><footer class="foot">ULTRA STORE · SECURE ORDER RECORD · KEEP THIS INVOICE FOR YOUR RECORDS</footer></main></div></body></html>`);
});

app.get('/customer/login', (req, res) => res.sendFile(path.join(ROOT, 'public', 'customer.html')));
app.get('/customer/dashboard', (req, res) => res.sendFile(path.join(ROOT, 'public', 'customer.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(ROOT, 'public', 'admin.html')));
app.get(['/updates', '/feedback', '/reviews'], (req, res) => res.sendFile(path.join(ROOT, 'public', 'index.html')));
app.get('*', (req, res) => res.sendFile(path.join(ROOT, 'public', 'index.html')));

app.listen(PORT, () => console.log(`ULTRA UP STORE running at http://ultraupstore.shop:${PORT}`));
