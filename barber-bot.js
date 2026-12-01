/**
 * Telegram Barbershop Bot (RU / UZ) — one file, per-barber pricing.
 *
 * NO default prices anywhere. Every barber sets their own price for
 * EACH service. A barber appears in a service's list only if they
 * have explicitly entered a positive price for that service AND
 * are approved AND have at least one working day.
 *
 * Barber registration (/barberregister) — 5 steps:
 *   1/5 name
 *   2/5 workplace (barbershop name)
 *   3/5 location (text or geo)
 *   4/5 prices (5 services, skip allowed)
 *   5/5 work days -> weekends
 *
 * Registered barbers get an extra main-menu button:
 *   📋 Список заказов / 📋 Buyurtmalar ro'yxati
 *   → lists only their own active bookings
 *
 * Run:
 *   npm init -y
 *   npm i telegraf
 *   BOT_TOKEN=<bot-token> ADMIN_IDS=<telegram-id> node barber-bot.js
 */
"use strict";

const { Telegraf, Markup } = require("telegraf");
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });

// ============================ CONFIG ============================
const CONFIG = {
  BOT_TOKEN: process.env.BOT_TOKEN,
  ADMIN_IDS: (process.env.ADMIN_IDS || "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter(Boolean),
  SALON_NAME: process.env.SALON_NAME || "",
  SALON_PHONE: process.env.SALON_PHONE || "",
  SALON_ADDRESS: process.env.SALON_ADDRESS || "",
  WORK_START: Number(process.env.WORK_START || 9),
  WORK_END: Number(process.env.WORK_END || 20),
  SLOT_MIN: Number(process.env.SLOT_MIN || 60),
  DAYS_AHEAD: Number(process.env.DAYS_AHEAD || 7),
  TZ_OFFSET: Number(process.env.TZ_OFFSET || 5),
};

if (!CONFIG.BOT_TOKEN) {
  console.error("Set BOT_TOKEN in the environment before starting the bot.");
  process.exit(1);
}

// Services carry NO prices. Ever.
const SERVICES = [
  { id: "haircut", ru: "✂️ Стрижка", uz: "✂️ Soch olish" },
  { id: "beard", ru: "🧔 Борода", uz: "🧔 Soqol" },
  { id: "combo", ru: "🔥 Стрижка + борода", uz: "🔥 Soch + soqol" },
  { id: "kids", ru: "👦 Детская стрижка", uz: "👦 Bolalar soch olishi" },
  { id: "styling", ru: "💈 Укладка", uz: "💈 Soch turmagi" },
];

// ============================ HELPERS ============================
const esc = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const money = (n) =>
  n == null || isNaN(Number(n))
    ? "—"
    : String(Number(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const chunk = (arr, n) => {
  const r = [];
  for (let i = 0; i < arr.length; i += n) r.push(arr.slice(i, i + n));
  return r;
};

const nowLocal = () => new Date(Date.now() + CONFIG.TZ_OFFSET * 3600e3);
const localDateTimeMs = (date, time) =>
  Date.parse(`${date}T${time}:00Z`) - CONFIG.TZ_OFFSET * 3600e3;
const fmtDate = (d) => d.toISOString().slice(0, 10);
const fmtTime = (d) => d.toISOString().slice(11, 16);
const dayPlus = (n) => {
  const d = nowLocal();
  d.setUTCDate(d.getUTCDate() + n);
  return d;
};
const WEEKDAYS = {
  ru: ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"],
  uz: ["Yak", "Dush", "Sesh", "Chor", "Pay", "Jum", "Shan"],
};
const WEEK_SHORT = WEEKDAYS;

// ============================ TEXTS ============================
const T = {
  ru: {
    chooseLang: "👋 Добро пожаловать!\n\nВыберите язык / Tilni tanlang:",
    welcome: (n) =>
      `✨ <b>${esc(CONFIG.SALON_NAME)}</b> ✨\n\nПривет, ${esc(n)}! Я помогу записаться к лучшим мастерам. Выберите действие в меню ниже 👇`,
    askName: "✍️ Как вас зовут?",
    askPhone: "📱 Отправьте номер телефона кнопкой ниже или напишите вручную:",
    badPhone: "😔 Не похоже на номер телефона. Попробуйте ещё раз:",
    sendPhone: "📱 Отправить номер",
    menuBook: "✂️ Записаться",
    menuMy: "📋 Мои записи",
    menuPrices: "💈 Прайс-лист",
    menuContacts: "📍 Контакты",
    menuLang: "🌐 Сменить язык",
    menuOrders: "📋 Список заказов",
    chooseService: "💈 <b>Выберите услугу:</b>",
    chooseMaster: "👨‍🎤 <b>Выберите мастера:</b>",
    chooseDate: "📅 <b>Выберите дату:</b>\n🚫 — у мастера выходной",
    chooseTime: (d) => `🕐 <b>Свободное время на ${d}:</b>`,
    noSlots: "😔 На этот день свободного времени нет. Выберите другую дату.",
    dayOff: "🚫 В этот день мастер не работает. Выберите другую дату.",
    confirm: (o) =>
      `✅ <b>Проверьте запись:</b>\n\n💈 Услуга: ${o.service}\n👨‍🎤 Мастер: ${esc(o.master)}${o.workplace ? `\n🏠 Барбершоп: ${esc(o.workplace)}` : ""}\n📅 Дата: ${o.date}\n🕐 Время: ${o.time}\n💰 Цена: ${o.price} сум`,
    btnConfirm: "✅ Подтвердить",
    btnCancel: "❌ Отмена",
    btnBack: "⬅️ Назад",
    booked:
      "🎉 <b>Вы записаны!</b>\n\nЖдём вас в назначенное время. Напомним за 2 часа до визита.",
    slotTaken: "😔 Это время только что заняли. Выберите другое.",
    myEmpty: "📭 У вас пока нет активных записей.",
    myItem: (o) =>
      `📌 <b>Запись №${o.id}</b>\n💈 ${o.service}\n👨‍🎤 ${esc(o.master)}${o.workplace ? `\n🏠 ${esc(o.workplace)}` : ""}\n📅 ${o.date} в ${o.time}\n💰 ${o.price} сум`,
    btnCancelBooking: "🗑 Отменить запись",
    cancelled: "✅ Запись отменена.",
    pricesTitle: "💈 <b>Наши цены:</b>",
    contacts: `📍 <b>${esc(CONFIG.SALON_NAME)}</b>\n\n🏠 Адрес: ${esc(CONFIG.SALON_ADDRESS)}\n📞 Телефон: ${esc(CONFIG.SALON_PHONE)}`,
    reminder: (o) =>
      `⏰ <b>Напоминание!</b>\n\nСегодня в ${o.time} вас ждёт ${esc(o.master)}${o.workplace ? ` (${esc(o.workplace)})` : ""} (${o.service}).\n💰 ${o.price} сум\nДо встречи! ✂️`,
    langSet: "✅ Язык изменён на русский.",
    mainMenu: "🏠 Главное меню",
    sum: "сум",
    noServices:
      "😔 Пока нет доступных услуг — ни один мастер ещё не указал цены.\n\nМастера могут зарегистрироваться командой /barberregister.",
    noMastersForService:
      "😔 Нет мастеров для этой услуги. Выберите другую услугу.",
    noPricesYet: "😔 Пока нет цен. Мастера ещё не заполнили прайс-лист.",
    typeDuringInline: "Пожалуйста, используйте кнопки ниже.",
    barberServiceGone:
      "😔 Мастер больше не оказывает эту услугу. Выберите другого.",
    profileTitle: "👨‍🎤 <b>Ваш профиль мастера</b>",
    profilePrices: "💰 <b>Ваши цены:</b>",
    profileBtnEdit: "✏️ Изменить цены",
    profileEmptyPrices: "— цены не заданы",
    editPricePrompt: (svc) =>
      `💰 Введите новую цену за услугу:\n<b>${svc}</b> (в сум):`,
    priceSaved: "✅ Цена сохранена.",
    notBarber: "ℹ️ Вы ещё не зарегистрированы как мастер. /barberregister",
    ordersTitle: "📋 <b>Ваши заказы:</b>",
    ordersEmpty: "📭 У вас пока нет активных заказов.",
    ordersItem: (o) =>
      `🕐 <b>${o.time}</b> — ${o.service}\n   👤 ${esc(o.name)}, ${esc(o.phone)}\n   📅 ${o.date}\n   💰 ${o.price} сум`,
  },
  uz: {
    chooseLang: "👋 Xush kelibsiz!\n\nВыберите язык / Tilni tanlang:",
    welcome: (n) =>
      `✨ <b>${esc(CONFIG.SALON_NAME)}</b> ✨\n\nSalom, ${esc(n)}! Men eng yaxshi ustalarga yozilishda yordam beraman. Quyidagi menyudan tanlang 👇`,
    askName: "✍️ Ismingiz nima?",
    askPhone:
      "📱 Telefon raqamingizni pastdagi tugma orqali yuboring yoki qo'lda yozing:",
    badPhone: "😔 Telefon raqamiga o'xshamaydi. Qayta urinib ko'ring:",
    sendPhone: "📱 Raqamni yuborish",
    menuBook: "✂️ Yozilish",
    menuMy: "📋 Mening yozuvlarim",
    menuPrices: "💈 Narxlar",
    menuContacts: "📍 Aloqa",
    menuLang: "🌐 Tilni o'zgartirish",
    menuOrders: "📋 Buyurtmalar ro'yxati",
    chooseService: "💈 <b>Xizmatni tanlang:</b>",
    chooseMaster: "👨‍🎤 <b>Ustani tanlang:</b>",
    chooseDate: "📅 <b>Sanani tanlang:</b>\n🚫 — ustaning dam olish kuni",
    chooseTime: (d) => `🕐 <b>${d} kuni bo'sh vaqtlar:</b>`,
    noSlots: "😔 Bu kunga bo'sh vaqt yo'q. Boshqa sanani tanlang.",
    dayOff: "🚫 Bu kuni usta ishlamaydi. Boshqa sanani tanlang.",
    confirm: (o) =>
      `✅ <b>Yozuvni tekshiring:</b>\n\n💈 Xizmat: ${o.service}\n👨‍🎤 Usta: ${esc(o.master)}${o.workplace ? `\n🏠 Barbershop: ${esc(o.workplace)}` : ""}\n📅 Sana: ${o.date}\n🕐 Vaqt: ${o.time}\n💰 Narxi: ${o.price} so'm`,
    btnConfirm: "✅ Tasdiqlash",
    btnCancel: "❌ Bekor qilish",
    btnBack: "⬅️ Orqaga",
    booked:
      "🎉 <b>Siz yozildingiz!</b>\n\nBelgilangan vaqtda kutamiz. Tashrifdan 2 soat oldin eslatamiz.",
    slotTaken: "😔 Bu vaqt hozirgina band qilindi. Boshqasini tanlang.",
    myEmpty: "📭 Sizda hozircha faol yozuvlar yo'q.",
    myItem: (o) =>
      `📌 <b>Yozuv №${o.id}</b>\n💈 ${o.service}\n👨‍🎤 ${esc(o.master)}${o.workplace ? `\n🏠 ${esc(o.workplace)}` : ""}\n📅 ${o.date}, soat ${o.time}\n💰 ${o.price} so'm`,
    btnCancelBooking: "🗑 Yozuvni bekor qilish",
    cancelled: "✅ Yozuv bekor qilindi.",
    pricesTitle: "💈 <b>Bizning narxlar:</b>",
    contacts: `📍 <b>${esc(CONFIG.SALON_NAME)}</b>\n\n🏠 Manzil: ${esc(CONFIG.SALON_ADDRESS)}\n📞 Telefon: ${esc(CONFIG.SALON_PHONE)}`,
    reminder: (o) =>
      `⏰ <b>Eslatma!</b>\n\nBugun soat ${o.time} da sizni ${esc(o.master)}${o.workplace ? ` (${esc(o.workplace)})` : ""} kutadi (${o.service}).\n💰 ${o.price} so'm\nKo'rishguncha! ✂️`,
    langSet: "✅ Til o'zbekchaga o'zgartirildi.",
    mainMenu: "🏠 Asosiy menyu",
    sum: "so'm",
    noServices:
      "😔 Hozircha mavjud xizmatlar yo'q — hech bir usta narx kiritmagan.\n\nUstalar /barberregister orqali ro'yxatdan o'tishlari mumkin.",
    noMastersForService:
      "😔 Bu xizmat uchun ustalar yo'q. Boshqa xizmatni tanlang.",
    noPricesYet: "😔 Hozircha narxlar yo'q. Ustalar hali narx kiritmagan.",
    typeDuringInline: "Iltimos, quyidagi tugmalardan foydalaning.",
    barberServiceGone:
      "😔 Usta endi bu xizmatni ko'rsatmaydi. Boshqasini tanlang.",
    profileTitle: "👨‍🎤 <b>Usta profilingiz</b>",
    profilePrices: "💰 <b>Narxlaringiz:</b>",
    profileBtnEdit: "✏️ Narxlarni o'zgartirish",
    profileEmptyPrices: "— narxlar kiritilmagan",
    editPricePrompt: (svc) =>
      `💰 Xizmat uchun yangi narxni kiriting:\n<b>${svc}</b> (so'mda):`,
    priceSaved: "✅ Narx saqlandi.",
    notBarber:
      "ℹ️ Siz hali usta sifatida ro'yxatdan o'tmagansiz. /barberregister",
    ordersTitle: "📋 <b>Buyurtmalaringiz:</b>",
    ordersEmpty: "📭 Sizda hozircha faol buyurtmalar yo'q.",
    ordersItem: (o) =>
      `🕐 <b>${o.time}</b> — ${o.service}\n   👤 ${esc(o.name)}, ${esc(o.phone)}\n   📅 ${o.date}\n   💰 ${o.price} so'm`,
  },
};
const isMenu = (text, key) => text === T.ru[key] || text === T.uz[key];

// ============================ DATABASE ============================
const DB_FILE = path.join(__dirname, "barber-data.json");
function loadDb() {
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  } catch (e) {
    /* first run */
  }
  data.users = data.users || {};
  data.bookings = data.bookings || [];
  data.daysOff = data.daysOff || {};
  data.masters = data.masters || [];
  data.nextId = data.nextId || 1;
  data.nextMasterId = data.nextMasterId || 1;
  return data;
}
const db = loadDb();
const save = () => fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));

function completePastBookings() {
  let changed = false;
  for (const booking of db.bookings) {
    if (
      booking.status === "active" &&
      localDateTimeMs(booking.date, booking.time) <= Date.now()
    ) {
      booking.status = "completed";
      booking.reminded = true;
      changed = true;
    }
  }
  if (changed) save();
}

completePastBookings();
(() => {
  // ---------- MIGRATION: strip prices not set by the barber ----------
  function migratePrices() {
    let changed = false;
    for (const m of db.masters) {
      if (m.registered !== true) {
        if (Object.keys(m.prices || {}).length) {
          m.prices = {};
          changed = true;
        }
        if (m.workDays) {
          m.workDays = [];
          changed = true;
        }
        if (m.dayOff) {
          m.dayOff = [];
          changed = true;
        }
        if (m.approved !== true) {
          m.approved = true;
          changed = true;
        }
      }
    }
    if (changed) save();
  };
})();
(() => {
  // ---------- MIGRATION: ensure workplace field ----------
  function migrateWorkplace() {
    let changed = false;
    for (const m of db.masters) {
      if (typeof m.workplace !== "string") {
        m.workplace = "";
        changed = true;
      }
    }
    if (changed) save();
  };
})();
(() => {
  // Keep registered barber IDs stable and move conflicting IDs aside.
  function migrateMasterIds() {
    let changed = false;
    const maxId = db.masters.reduce((max, master) => {
      const id = Number(master.id);
      return Number.isSafeInteger(id) && id > max ? id : max;
    }, 0);
    let nextId = Math.max(Number(db.nextMasterId) || 1, maxId + 1);
    const used = new Set();
    const assignIds = (masters) => {
      for (const master of masters) {
        const current = Number(master.id);
        let id = current;
        if (!Number.isSafeInteger(id) || id < 1 || used.has(id)) id = nextId++;
        used.add(id);
        if (master.id !== id) {
          master.id = id;
          changed = true;
        }
      }
    };

    assignIds(db.masters.filter((master) => master.registered === true));
    assignIds(db.masters.filter((master) => master.registered !== true));
    if (db.nextMasterId < nextId) {
      db.nextMasterId = nextId;
      changed = true;
    }
    if (changed) save();
  };
})();

if (!db.masters.length) {
  db.nextMasterId = 1;
}

const langOf = (id) => (db.users[id] && db.users[id].lang) || "ru";
const isReg = (u) => !!(u && u.name && u.phone);
const isAdmin = (id) => CONFIG.ADMIN_IDS.includes(id);
const getService = (id) => SERVICES.find((s) => s.id === id);
const getMaster = (id) => db.masters.find((m) => m.id === Number(id));
const MASTERS = () => db.masters;
const isOff = (mid, date) => (db.daysOff[mid] || []).includes(date);
const masterName = (id) => {
  const m = getMaster(id);
  return m ? m.name : "—";
};
const masterWorkplace = (id) => {
  const m = getMaster(id);
  return m && m.workplace ? m.workplace : "";
};
const bookingMasterName = (booking) =>
  booking.masterName || masterName(booking.masterId);
const bookingMasterWorkplace = (booking) =>
  booking.workplace || masterWorkplace(booking.masterId);
const isUpcomingBooking = (booking) =>
  localDateTimeMs(booking.date, booking.time) > Date.now();

// Returns the master record for this Telegram user, or null
function myMaster(tgId) {
  return (
    db.masters.find((m) => m.tgId === tgId && m.registered === true) || null
  );
}

// ---- The only price source: explicitly set by the barber ----
const barberPrice = (masterId, svcId) => {
  const m = getMaster(masterId);
  if (!m || !m.registered) return null;
  if (!m.prices || !(svcId in m.prices)) return null;
  const n = Number(m.prices[svcId]);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
};

const mastersForService = (svcId) =>
  db.masters.filter(
    (m) =>
      m.registered === true &&
      m.approved !== false &&
      Array.isArray(m.workDays) &&
      m.workDays.length > 0 &&
      barberPrice(m.id, svcId) != null,
  );

function toggleOff(mid, date) {
  const list = db.daysOff[mid] || [];
  db.daysOff[mid] = list.includes(date)
    ? list.filter((d) => d !== date)
    : [...list, date];
  save();
}

function masterWorksOn(masterId, date) {
  const m = getMaster(masterId);
  if (!m || !m.registered) return false;
  if (!Array.isArray(m.workDays) || !m.workDays.length) return false;
  const dow = new Date(date + "T00:00:00Z").getUTCDay();
  return m.workDays.includes(dow);
}

function allSlots() {
  const out = [];
  for (
    let m = CONFIG.WORK_START * 60;
    m + CONFIG.SLOT_MIN <= CONFIG.WORK_END * 60;
    m += CONFIG.SLOT_MIN
  ) {
    out.push(
      `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`,
    );
  }
  return out;
}
function freeSlots(masterId, date) {
  if (isOff(masterId, date)) return [];
  if (!masterWorksOn(masterId, date)) return [];
  const busy = db.bookings
    .filter(
      (b) =>
        b.status === "active" && b.masterId === masterId && b.date === date,
    )
    .map((b) => b.time);
  return allSlots().filter(
    (t) => !busy.includes(t) && localDateTimeMs(date, t) > Date.now(),
  );
}

// ============================ SESSIONS ============================
const sessions = new Map();
const sess = (id) => {
  if (!sessions.has(id)) sessions.set(id, {});
  return sessions.get(id);
};

// ============================ UI HELPERS ============================
const bot = new Telegraf(CONFIG.BOT_TOKEN);

async function show(ctx, text, kb) {
  const extra = { parse_mode: "HTML" };
  if (kb) extra.reply_markup = kb.reply_markup;
  if (ctx.callbackQuery) {
    try {
      return await ctx.editMessageText(text, extra);
    } catch (e) {
      /* message not modified / too old */
    }
  }
  return ctx.reply(text, extra);
}

// Barber-aware main menu
const mainMenu = (lang, id) => {
  const rows = [
    [T[lang].menuBook],
    [T[lang].menuMy, T[lang].menuPrices],
    [T[lang].menuContacts, T[lang].menuLang],
  ];
  if (id && myMaster(id)) {
    rows.push([T[lang].menuOrders]);
  }
  return Markup.keyboard(rows).resize();
};

const langKb = () =>
  Markup.inlineKeyboard([
    [
      Markup.button.callback("🇷🇺 Русский", "lang_ru"),
      Markup.button.callback("🇺🇿 O'zbekcha", "lang_uz"),
    ],
  ]);

async function notifyTargets(chatIds, text) {
  for (const chatId of chatIds) {
    try {
      await bot.telegram.sendMessage(chatId, text, { parse_mode: "HTML" });
    } catch (e) {
      /* not started / blocked */
    }
  }
}

function bookingTargets(master) {
  const targets = new Set(CONFIG.ADMIN_IDS);
  if (master && master.tgId) targets.add(master.tgId);
  return [...targets];
}

// ---- Barber orders renderer ----
function barberOrdersText(lang, masterId) {
  const list = db.bookings
    .filter(
      (b) =>
        b.status === "active" &&
        b.masterId === masterId &&
        isUpcomingBooking(b),
    )
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  if (!list.length) return T[lang].ordersEmpty;
  let msg = T[lang].ordersTitle + "\n";
  for (const b of list) {
    const u = db.users[b.userId] || {};
    const svc = getService(b.service);
    msg += `\n${T[lang].ordersItem({
      time: b.time,
      date: b.date,
      service: svc ? svc[lang] : "—",
      name: esc(u.name || "?"),
      phone: esc(u.phone || "?"),
      price: b.price != null ? money(b.price) : "—",
    })}`;
  }
  return msg;
}

// ============================ BOOKING FLOW ============================
async function startBooking(ctx) {
  const lang = langOf(ctx.from.id);
  sess(ctx.from.id).b = {};

  const availableServices = SERVICES.filter(
    (s) => mastersForService(s.id).length > 0,
  );

  if (!availableServices.length) {
    return show(ctx, T[lang].noServices);
  }

  const rows = availableServices.map((s) => [
    Markup.button.callback(s[lang], `svc_${s.id}`),
  ]);
  rows.push([Markup.button.callback(T[lang].btnCancel, "confirm_no")]);
  await show(ctx, T[lang].chooseService, Markup.inlineKeyboard(rows));
}

async function showMastersForService(ctx) {
  const lang = langOf(ctx.from.id);
  const b = sess(ctx.from.id).b;
  const svcId = b && b.service;

  const eligible = svcId ? mastersForService(svcId) : [];
  if (!eligible.length) {
    return show(
      ctx,
      T[lang].noMastersForService,
      Markup.inlineKeyboard([
        [Markup.button.callback(T[lang].btnBack, "back_service")],
      ]),
    );
  }

  const rows = eligible.map((m) => {
    const p = barberPrice(m.id, svcId);
    const priceLabel = p != null ? `${money(p)} ${T[lang].sum}` : "—";
    const wp = m.workplace ? ` • ${m.workplace}` : "";
    return [
      Markup.button.callback(
        `👨‍🎤 ${m.name}${wp} • ${priceLabel}`,
        `mst_${m.id}`,
      ),
    ];
  });
  rows.push([Markup.button.callback(T[lang].btnBack, "back_service")]);
  await show(ctx, T[lang].chooseMaster, Markup.inlineKeyboard(rows));
}

async function showDates(ctx) {
  const lang = langOf(ctx.from.id);
  const b = sess(ctx.from.id).b;
  const buttons = [];
  for (let i = 0; i < CONFIG.DAYS_AHEAD; i++) {
    const d = dayPlus(i);
    const ds = fmtDate(d);
    const wd = WEEKDAYS[lang][d.getUTCDay()];
    let label = `${wd} ${ds.slice(8, 10)}.${ds.slice(5, 7)}`;
    const works = !isOff(b.master, ds) && masterWorksOn(b.master, ds);
    if (!works) {
      buttons.push(Markup.button.callback(`🚫 ${label}`, "date_off_noop"));
    } else {
      if (i === 0) label = `🔥 ${label}`;
      buttons.push(Markup.button.callback(label, `date_${ds}`));
    }
  }
  const rows = chunk(buttons, 2);
  rows.push([Markup.button.callback(T[lang].btnBack, "back_master")]);
  await show(ctx, T[lang].chooseDate, Markup.inlineKeyboard(rows));
}

async function showTimes(ctx) {
  const lang = langOf(ctx.from.id);
  const b = sess(ctx.from.id).b;
  const slots = freeSlots(b.master, b.date);
  if (!slots.length) {
    return show(
      ctx,
      T[lang].noSlots,
      Markup.inlineKeyboard([
        [Markup.button.callback(T[lang].btnBack, "back_date")],
      ]),
    );
  }
  const rows = chunk(
    slots.map((t) => Markup.button.callback(`🕐 ${t}`, `time_${t}`)),
    3,
  );
  rows.push([Markup.button.callback(T[lang].btnBack, "back_date")]);
  await show(ctx, T[lang].chooseTime(b.date), Markup.inlineKeyboard(rows));
}

async function showConfirm(ctx) {
  const lang = langOf(ctx.from.id);
  const b = sess(ctx.from.id).b;
  const price = barberPrice(b.master, b.service);
  if (price == null) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    return showMastersForService(ctx);
  }
  const text = T[lang].confirm({
    service: getService(b.service)[lang],
    master: masterName(b.master),
    workplace: masterWorkplace(b.master),
    date: b.date,
    time: b.time,
    price: money(price),
  });
  await show(
    ctx,
    text,
    Markup.inlineKeyboard([
      [
        Markup.button.callback(T[lang].btnConfirm, "confirm_yes"),
        Markup.button.callback(T[lang].btnCancel, "confirm_no"),
      ],
    ]),
  );
}

// ---- Actions ----
bot.action("date_off_noop", (ctx) =>
  ctx.answerCbQuery("🚫", { show_alert: false }),
);

bot.action(/^svc_(.+)$/, async (ctx) => {
  const b = sess(ctx.from.id).b || (sess(ctx.from.id).b = {});
  const svcId = ctx.match[1];
  if (!getService(svcId)) return ctx.answerCbQuery();
  if (!mastersForService(svcId).length) {
    const lang = langOf(ctx.from.id);
    return ctx.answerCbQuery(T[lang].noMastersForService, { show_alert: true });
  }
  b.service = svcId;
  await ctx.answerCbQuery();
  await showMastersForService(ctx);
});

bot.action(/^mst_(\d+)$/, async (ctx) => {
  const b = sess(ctx.from.id).b;
  if (!b || !b.service) {
    await ctx.answerCbQuery();
    return startBooking(ctx);
  }
  const masterId = Number(ctx.match[1]);
  const m = getMaster(masterId);
  if (
    !m ||
    m.registered !== true ||
    barberPrice(masterId, b.service) == null ||
    m.approved === false
  ) {
    await ctx.answerCbQuery();
    return showMastersForService(ctx);
  }
  b.master = masterId;
  await ctx.answerCbQuery();
  await showDates(ctx);
});

bot.action(/^date_(\d{4}-\d{2}-\d{2})$/, async (ctx) => {
  const lang = langOf(ctx.from.id);
  const b = sess(ctx.from.id).b;
  if (!b || !b.master) {
    await ctx.answerCbQuery();
    return startBooking(ctx);
  }
  const date = ctx.match[1];
  if (isOff(b.master, date) || !masterWorksOn(b.master, date))
    return ctx.answerCbQuery(T[lang].dayOff, { show_alert: true });
  if (!freeSlots(b.master, date).length)
    return ctx.answerCbQuery(T[lang].noSlots, { show_alert: true });
  b.date = date;
  await ctx.answerCbQuery();
  await showTimes(ctx);
});

bot.action(/^time_(\d{2}:\d{2})$/, async (ctx) => {
  const lang = langOf(ctx.from.id);
  const b = sess(ctx.from.id).b;
  if (!b || !b.master || !b.date) {
    await ctx.answerCbQuery();
    return startBooking(ctx);
  }
  if (!freeSlots(b.master, b.date).includes(ctx.match[1])) {
    await ctx.answerCbQuery(T[lang].slotTaken, { show_alert: true });
    return showTimes(ctx);
  }
  b.time = ctx.match[1];
  await ctx.answerCbQuery();
  await showConfirm(ctx);
});

bot.action("back_service", async (ctx) => {
  await ctx.answerCbQuery();
  await startBooking(ctx);
});
bot.action("back_master", async (ctx) => {
  const b = sess(ctx.from.id).b;
  if (!b || !b.service) {
    await ctx.answerCbQuery();
    return startBooking(ctx);
  }
  await ctx.answerCbQuery();
  await showMastersForService(ctx);
});
bot.action("back_date", async (ctx) => {
  const b = sess(ctx.from.id).b;
  if (!b || !b.master) {
    await ctx.answerCbQuery();
    return startBooking(ctx);
  }
  await ctx.answerCbQuery();
  await showDates(ctx);
});

bot.action("confirm_yes", async (ctx) => {
  const id = ctx.from.id;
  const lang = langOf(id);
  const b = sess(id).b;
  if (!b || !b.service || !b.master || !b.date || !b.time) {
    await ctx.answerCbQuery();
    return startBooking(ctx);
  }

  const price = barberPrice(b.master, b.service);
  const master = getMaster(b.master);
  if (
    price == null ||
    !master ||
    master.registered !== true ||
    master.approved === false ||
    !masterWorksOn(b.master, b.date) ||
    isOff(b.master, b.date)
  ) {
    await ctx.answerCbQuery(T[lang].barberServiceGone, { show_alert: true });
    return showMastersForService(ctx);
  }
  if (!freeSlots(b.master, b.date).includes(b.time)) {
    await ctx.answerCbQuery(T[lang].slotTaken, { show_alert: true });
    delete b.time;
    return showTimes(ctx);
  }

  const booking = {
    id: db.nextId++,
    userId: id,
    service: b.service,
    masterId: b.master,
    date: b.date,
    time: b.time,
    masterName: master.name,
    workplace: master.workplace || "",
    price,
    status: "active",
    reminded: false,
  };
  const diff = localDateTimeMs(b.date, b.time) - Date.now();
  if (diff <= 2 * 3600e3) booking.reminded = true;
  db.bookings.push(booking);
  save();
  sess(id).b = undefined;

  await ctx.answerCbQuery();
  await show(ctx, T[lang].booked);
  await ctx.reply(T[lang].mainMenu, mainMenu(lang, id));

  const user = db.users[id];
  const notice =
    `🔔 <b>Новая запись №${booking.id}</b>\n\n` +
    `👤 ${esc(user.name)}\n📱 ${esc(user.phone)}\n` +
    `💈 ${getService(booking.service).ru}\n` +
    `👨‍🎤 ${esc(masterName(booking.masterId))}` +
    (master && master.workplace ? `\n🏠 ${esc(master.workplace)}` : "") +
    `\n📅 ${booking.date} в ${booking.time}\n` +
    `💰 ${money(booking.price)} сум`;
  await notifyTargets(bookingTargets(master), notice);
});

bot.action("confirm_no", async (ctx) => {
  const id = ctx.from.id;
  const lang = langOf(id);
  sess(id).b = undefined;
  await ctx.answerCbQuery();
  await show(ctx, T[lang].cancelled);
  await ctx.reply(T[lang].mainMenu, mainMenu(lang, id));
});

// ============================ MY BOOKINGS (clients) ============================
async function sendMyBookings(ctx) {
  const id = ctx.from.id;
  const lang = langOf(id);
  const list = db.bookings
    .filter(
      (b) => b.userId === id && b.status === "active" && isUpcomingBooking(b),
    )
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  if (!list.length) return ctx.reply(T[lang].myEmpty);
  for (const b of list) {
    const svc = getService(b.service);
    const price =
      b.price != null
        ? money(b.price)
        : (() => {
            const p = barberPrice(b.masterId, b.service);
            return p != null ? money(p) : "—";
          })();
    await ctx.reply(
      T[lang].myItem({
        id: b.id,
        service: svc ? svc[lang] : "—",
        master: bookingMasterName(b),
        workplace: bookingMasterWorkplace(b),
        date: b.date,
        time: b.time,
        price,
      }),
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback(
              T[lang].btnCancelBooking,
              `cancelbk_${b.id}`,
            ),
          ],
        ]).reply_markup,
      },
    );
  }
}

bot.action(/^cancelbk_(\d+)$/, async (ctx) => {
  const lang = langOf(ctx.from.id);
  const booking = db.bookings.find((b) => b.id === Number(ctx.match[1]));
  if (!booking || booking.userId !== ctx.from.id || booking.status !== "active")
    return ctx.answerCbQuery();
  booking.status = "cancelled";
  save();
  await ctx.answerCbQuery();
  await show(ctx, T[lang].cancelled);

  const master = getMaster(booking.masterId);
  const text = `❌ Клиент отменил запись №${booking.id} (${booking.date} ${booking.time}, ${bookingMasterName(booking)})`;
  await notifyTargets(bookingTargets(master), esc(text));
});

// ============================ START / LANGUAGE / REGISTRATION ============================
bot.start(async (ctx) => {
  const id = ctx.from.id;
  sess(id).state = undefined;
  sess(id).b = undefined;
  const u = db.users[id];
  if (isReg(u)) {
    return ctx.reply(T[u.lang || "ru"].welcome(u.name), {
      parse_mode: "HTML",
      reply_markup: mainMenu(u.lang || "ru", id).reply_markup,
    });
  }
  await ctx.reply(T.ru.chooseLang, langKb());
});

bot.action(/^lang_(ru|uz)$/, async (ctx) => {
  const id = ctx.from.id;
  const lang = ctx.match[1];
  db.users[id] = { ...(db.users[id] || {}), lang };
  save();
  await ctx.answerCbQuery();
  try {
    await ctx.deleteMessage();
  } catch (e) {
    /* ignore */
  }
  if (isReg(db.users[id])) {
    await ctx.reply(T[lang].langSet, mainMenu(lang, id));
  } else {
    sess(id).state = "name";
    await ctx.reply(T[lang].askName, Markup.removeKeyboard());
  }
});

async function finishRegistration(ctx, phone) {
  const id = ctx.from.id;
  const lang = langOf(id);
  db.users[id].phone = phone;
  save();
  sess(id).state = undefined;
  await ctx.reply(T[lang].welcome(db.users[id].name), {
    parse_mode: "HTML",
    reply_markup: mainMenu(lang, id).reply_markup,
  });
}

bot.on("contact", async (ctx) => {
  if (sess(ctx.from.id).state === "phone") {
    if (ctx.message.contact.user_id !== ctx.from.id) {
      return ctx.reply(T[langOf(ctx.from.id)].badPhone);
    }
    await finishRegistration(ctx, ctx.message.contact.phone_number);
  }
});

// ============================ ADMIN ============================
const adminKb = () =>
  Markup.inlineKeyboard([
    [Markup.button.callback("📅 Записи на сегодня", "adm_today")],
    [Markup.button.callback("🗓 Записи на завтра", "adm_tomorrow")],
    [Markup.button.callback("🚫 Выходные мастеров", "adm_dayoff")],
    [Markup.button.callback("📢 Рассылка клиентам", "adm_broadcast")],
  ]);

function dayReport(date, lang = "ru") {
  const list = db.bookings
    .filter((b) => b.status === "active" && b.date === date)
    .sort((a, b) => a.time.localeCompare(b.time));
  if (!list.length)
    return lang === "uz"
      ? `📭 ${date} uchun yozuvlar yo'q.`
      : `📭 На ${date} записей нет.`;
  let text =
    lang === "uz"
      ? `📅 <b>${date} uchun yozuvlar</b>\n`
      : `📅 <b>Записи на ${date}</b>\n`;
  for (const b of list) {
    const u = db.users[b.userId] || {};
    const price =
      b.price != null
        ? `${money(b.price)} ${lang === "uz" ? "so'm" : "сум"}`
        : "—";
    const svc = getService(b.service);
    text += `\n🕐 <b>${b.time}</b> — ${esc(bookingMasterName(b))}\n   💈 ${svc ? svc[lang] : "—"} (${price})\n   👤 ${esc(u.name || "?")}, ${esc(u.phone || "?")}\n`;
  }
  return text;
}

bot.command("admin", async (ctx) => {
  if (!isAdmin(ctx.from.id)) return;
  await ctx.reply("🛠 <b>Панель администратора</b>", {
    parse_mode: "HTML",
    reply_markup: adminKb().reply_markup,
  });
});

bot.command("cancel", async (ctx) => {
  sess(ctx.from.id).state = undefined;
  sess(ctx.from.id).barber = undefined;
  sess(ctx.from.id).b = undefined;
  await ctx.reply("Отменено / Bekor qilindi.");
});

bot.action("adm_today", async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery();
  await ctx.answerCbQuery();
  await ctx.reply(dayReport(fmtDate(dayPlus(0)), langOf(ctx.from.id)), {
    parse_mode: "HTML",
  });
});

bot.action("adm_tomorrow", async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery();
  await ctx.answerCbQuery();
  await ctx.reply(dayReport(fmtDate(dayPlus(1)), langOf(ctx.from.id)), {
    parse_mode: "HTML",
  });
});

bot.action("adm_broadcast", async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery();
  sess(ctx.from.id).state = "broadcast";
  await ctx.answerCbQuery();
  await ctx.reply("✍️ Отправьте текст рассылки (или /cancel для отмены):");
});

bot.action("adm_dayoff", async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery();
  await ctx.answerCbQuery();
  const rows = MASTERS().map((m) => [
    Markup.button.callback(`👨‍🎤 ${m.name}`, `offm_${m.id}`),
  ]);
  if (!rows.length) return ctx.reply("📭 Мастеров нет.");
  await ctx.reply("👨‍🎤 Выберите мастера:", Markup.inlineKeyboard(rows));
});

function dayOffKb(mid) {
  const buttons = [];
  for (let i = 0; i < 14; i++) {
    const ds = fmtDate(dayPlus(i));
    const mark = isOff(mid, ds) ? "🚫" : "✅";
    buttons.push(
      Markup.button.callback(
        `${mark} ${ds.slice(8, 10)}.${ds.slice(5, 7)}`,
        `offd_${mid}_${ds}`,
      ),
    );
  }
  return Markup.inlineKeyboard(chunk(buttons, 3));
}

bot.action(/^offm_(\d+)$/, async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery();
  await ctx.answerCbQuery();
  const mid = Number(ctx.match[1]);
  await show(
    ctx,
    "📅 Нажмите на дату, чтобы поставить или убрать выходной:\n🚫 выходной, ✅ рабочий день",
    dayOffKb(mid),
  );
});

bot.action(/^offd_(\d+)_(\d{4}-\d{2}-\d{2})$/, async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery();
  const mid = Number(ctx.match[1]);
  const date = ctx.match[2];
  toggleOff(mid, date);
  const clients = db.bookings.filter(
    (b) => b.status === "active" && b.masterId === mid && b.date === date,
  ).length;
  await ctx.answerCbQuery(
    clients && isOff(mid, date)
      ? `⚠️ На этот день уже есть записей: ${clients}`
      : "✅",
    { show_alert: !!(clients && isOff(mid, date)) },
  );
  try {
    await ctx.editMessageReplyMarkup(dayOffKb(mid).reply_markup);
  } catch (e) {
    /* ignore */
  }
});

// ============================ BARBER REGISTRATION ============================
const brText = {
  ru: {
    start: "💈 <b>Регистрация мастера</b>\n\nШаг 1/5 — Отправьте ваше имя:",
    askWorkplace: "🏠 Шаг 2/5 — Название барбершопа / места работы:",
    askLocation:
      "📍 Шаг 3/5 — Отправьте адрес / локацию (текстом или геолокацией):",
    askPrices: (svc) =>
      `💰 Шаг 4/5 — Введите цену за услугу:\n<b>${svc}</b> (в сум):`,
    badPrice: "😔 Введите цену целым числом больше нуля:",
    askWorkDays:
      "📅 Шаг 5/5 — Выберите <b>рабочие дни</b> (нажмите, чтобы переключить):",
    askDayOff:
      "🚫 Теперь выберите <b>выходные дни</b> (нажмите, чтобы переключить):",
    done: "✅ <b>Готово!</b> Ваш профиль мастера создан.\nКлиенты смогут выбрать вас при записи.",
    needWorkDay:
      "⚠️ Нужно выбрать хотя бы один рабочий день. Пожалуйста, выберите:",
    btnSave: "💾 Сохранить",
    btnCancel: "❌ Отмена",
    cancelled: "❌ Регистрация отменена.",
    sendLocation: "📍 Отправить локацию",
    skipService: "⏭ Пропустить",
    badWorkplace: "😔 Название слишком короткое. Введите хотя бы 2 символа:",
  },
  uz: {
    start:
      "💈 <b>Usta ro'yxatdan o'tkazish</b>\n\n1/5 qadam — Ismingizni yuboring:",
    askWorkplace: "🏠 2/5 qadam — Barbershop / ish joyi nomi:",
    askLocation: "📍 3/5 qadam — Manzilni yuboring (matn yoki lokatsiya):",
    askPrices: (svc) =>
      `💰 4/5 qadam — Xizmat narxini kiriting:\n<b>${svc}</b> (so'mda):`,
    badPrice: "😔 Narxni noldan katta butun son bilan kiriting:",
    askWorkDays:
      "📅 5/5 qadam — <b>Ish kunlarini</b> tanlang (bosib almashtiring):",
    askDayOff:
      "🚫 Endi <b>dam olish kunlarini</b> tanlang (bosib almashtiring):",
    done: "✅ <b>Tayyor!</b> Usta profili yaratildi.\nMijozlar sizni tanlashi mumkin.",
    needWorkDay: "⚠️ Kamida bitta ish kuni tanlanishi kerak. Iltimos, tanlang:",
    btnSave: "💾 Saqlash",
    btnCancel: "❌ Bekor qilish",
    cancelled: "❌ Ro'yxatdan o'tish bekor qilindi.",
    sendLocation: "📍 Lokatsiyani yuborish",
    skipService: "⏭ O'tkazib yuborish",
    badWorkplace: "😔 Nom juda qisqa. Kamida 2 ta belgi kiriting:",
  },
};

const priceStepKb = (lang, svcIdx) =>
  Markup.inlineKeyboard([
    [Markup.button.callback(brText[lang].skipService, `br_skip_${svcIdx}`)],
  ]);

function weekdayKb(lang, selected, prefix) {
  const btns = [1, 2, 3, 4, 5, 6, 0].map((d) => {
    const on = selected.includes(d);
    return Markup.button.callback(
      `${on ? "✅" : "⬜"} ${WEEK_SHORT[lang][d]}`,
      `${prefix}_${d}`,
    );
  });
  return Markup.inlineKeyboard([
    btns.slice(0, 4),
    btns.slice(4, 7),
    [Markup.button.callback(brText[lang].btnSave, `${prefix}_done`)],
  ]);
}

function resetBarberDraft(id) {
  const s = sess(id);
  s.state = "barber_register";
  s.barber = {
    name: "",
    workplace: "",
    location: "",
    prices: {},
    serviceIdx: 0,
    workDays: [1, 2, 3, 4, 5, 6],
    dayOff: [0],
    step: "name",
    editing: null,
  };
}

bot.command("barberregister", async (ctx) => {
  const id = ctx.from.id;
  const lang = langOf(id);
  resetBarberDraft(id);
  const existing = db.masters.find(
    (m) => m.tgId === id && m.registered === true,
  );
  if (existing) {
    const d = sess(id).barber;
    d.editing = existing.id;
    d.name = existing.name || "";
    d.workplace = existing.workplace || "";
    d.location = existing.location || "";
    d.prices = { ...(existing.prices || {}) };
    d.workDays = [...(existing.workDays || [1, 2, 3, 4, 5, 6])];
    d.dayOff = [...(existing.dayOff || [0])];
    const missing = SERVICES.findIndex((s) => d.prices[s.id] == null);
    d.serviceIdx = missing === -1 ? 0 : missing;
  }
  await ctx.reply(brText[lang].start, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard([
      [Markup.button.callback(brText[lang].btnCancel, "br_cancel")],
    ]).reply_markup,
  });
});

bot.command("myprofile", async (ctx) => {
  const id = ctx.from.id;
  const lang = langOf(id);
  const m = myMaster(id);
  if (!m) return ctx.reply(T[lang].notBarber);
  let msg = `${T[lang].profileTitle}\n\n👨‍🎤 <b>${esc(m.name)}</b>\n`;
  if (m.workplace) msg += `🏠 ${esc(m.workplace)}\n`;
  msg += `📍 ${esc(m.location || "—")}\n\n${T[lang].profilePrices}\n`;
  for (const sv of SERVICES) {
    const p = barberPrice(m.id, sv.id);
    msg += `   ${sv[lang]} — <b>${p != null ? money(p) : "—"}</b> ${p != null ? T[lang].sum : ""}\n`;
  }
  await ctx.reply(msg, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard([
      [Markup.button.callback(T[lang].profileBtnEdit, "prof_edit")],
      [Markup.button.callback(T[lang].menuOrders, "barber_orders")],
    ]).reply_markup,
  });
});

bot.action("barber_orders", async (ctx) => {
  const id = ctx.from.id;
  const lang = langOf(id);
  const m = myMaster(id);
  await ctx.answerCbQuery();
  if (!m) return ctx.reply(T[lang].notBarber);
  await ctx.reply(barberOrdersText(lang, m.id), { parse_mode: "HTML" });
});

bot.action("prof_edit", async (ctx) => {
  const id = ctx.from.id;
  const lang = langOf(id);
  const m = myMaster(id);
  if (!m) {
    await ctx.answerCbQuery();
    return ctx.reply(T[lang].notBarber);
  }
  const rows = SERVICES.map((sv, idx) => {
    const p = barberPrice(m.id, sv.id);
    return [
      Markup.button.callback(
        `${sv[lang]} — ${p != null ? money(p) : "—"}`,
        `prof_set_${idx}`,
      ),
    ];
  });
  await ctx.answerCbQuery();
  await ctx.editMessageText(`${T[lang].profilePrices}\nВыберите услугу:`, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard(rows).reply_markup,
  });
});

bot.action(/^prof_set_(\d+)$/, async (ctx) => {
  const id = ctx.from.id;
  const lang = langOf(id);
  const idx = Number(ctx.match[1]);
  const svc = SERVICES[idx];
  if (!svc) return ctx.answerCbQuery();
  const s = sess(id);
  s.state = "barber_price_edit";
  s.editPriceSvc = svc.id;
  await ctx.answerCbQuery();
  await ctx.reply(brText[lang].askPrices(svc[lang]), { parse_mode: "HTML" });
});

bot.command("mytgid", async (ctx) => {
  const id = ctx.from.id;
  const master = db.masters.find((m) => m.tgId === id);
  let msg;
  if (master) {
    msg = `✅ Ваш Telegram ID привязан к мастеру <b>${esc(master.name)}</b> (id #${master.id}).`;
  } else {
    msg =
      `🆔 Ваш Telegram ID: <code>${id}</code>\n\n` +
      `Если вы мастер и хотите получать уведомления, сообщите этот ID администратору.`;
  }
  await ctx.reply(msg, { parse_mode: "HTML" });
});

bot.action("br_cancel", async (ctx) => {
  const lang = langOf(ctx.from.id);
  sess(ctx.from.id).barber = undefined;
  sess(ctx.from.id).state = undefined;
  await ctx.answerCbQuery();
  try {
    await ctx.editMessageText(brText[lang].cancelled);
  } catch (e) {
    /* ignore */
  }
});

bot.action(/^br_work_(\d)$/, async (ctx) => {
  const s = sess(ctx.from.id);
  if (s.state !== "barber_register") return ctx.answerCbQuery();
  const d = Number(ctx.match[1]);
  const arr = s.barber.workDays;
  s.barber.workDays = arr.includes(d)
    ? arr.filter((x) => x !== d)
    : [...arr, d].sort();
  await ctx.answerCbQuery();
  const lang = langOf(ctx.from.id);
  try {
    await ctx.editMessageReplyMarkup(
      weekdayKb(lang, s.barber.workDays, "br_work").reply_markup,
    );
  } catch (e) {
    /* ignore */
  }
});

bot.action(/^br_off_(\d)$/, async (ctx) => {
  const s = sess(ctx.from.id);
  if (s.state !== "barber_register") return ctx.answerCbQuery();
  const d = Number(ctx.match[1]);
  const arr = s.barber.dayOff;
  s.barber.dayOff = arr.includes(d)
    ? arr.filter((x) => x !== d)
    : [...arr, d].sort();
  await ctx.answerCbQuery();
  const lang = langOf(ctx.from.id);
  try {
    await ctx.editMessageReplyMarkup(
      weekdayKb(lang, s.barber.dayOff, "br_off").reply_markup,
    );
  } catch (e) {
    /* ignore */
  }
});

bot.action(/^br_skip_(\d+)$/, async (ctx) => {
  const s = sess(ctx.from.id);
  if (s.state !== "barber_register") return ctx.answerCbQuery();
  const lang = langOf(ctx.from.id);
  const idx = Number(ctx.match[1]);
  const svc = SERVICES[idx];
  if (!svc) return ctx.answerCbQuery();
  s.barber.serviceIdx = idx + 1;
  await ctx.answerCbQuery();
  if (s.barber.serviceIdx < SERVICES.length) {
    const next = SERVICES[s.barber.serviceIdx];
    return show(
      ctx,
      brText[lang].askPrices(next[lang]),
      priceStepKb(lang, s.barber.serviceIdx),
    );
  }
  s.barber.step = "workdays";
  await show(
    ctx,
    brText[lang].askWorkDays,
    weekdayKb(lang, s.barber.workDays, "br_work"),
  );
});

bot.action("br_work_done", async (ctx) => {
  const s = sess(ctx.from.id);
  if (s.state !== "barber_register") return ctx.answerCbQuery();
  const lang = langOf(ctx.from.id);
  if (!s.barber.workDays.length) {
    return ctx.answerCbQuery(brText[lang].needWorkDay, { show_alert: true });
  }
  s.barber.step = "dayoff";
  await ctx.answerCbQuery();
  try {
    await ctx.editMessageText(brText[lang].askDayOff, {
      parse_mode: "HTML",
      reply_markup: weekdayKb(lang, s.barber.dayOff, "br_off").reply_markup,
    });
  } catch (e) {
    /* ignore */
  }
});

bot.action("br_off_done", async (ctx) => {
  const s = sess(ctx.from.id);
  if (s.state !== "barber_register") return ctx.answerCbQuery();
  const lang = langOf(ctx.from.id);
  const d = s.barber;

  const remaining = d.workDays.filter((x) => !d.dayOff.includes(x));
  if (!remaining.length) {
    return ctx.answerCbQuery(brText[lang].needWorkDay, { show_alert: true });
  }
  d.workDays = remaining;

  const target =
    (d.editing && getMaster(d.editing)) ||
    db.masters.find((m) => m.tgId === ctx.from.id && m.registered === true);

  const payload = {
    name: d.name || (target && target.name) || "—",
    workplace: d.workplace || (target && target.workplace) || "",
    tgId: ctx.from.id,
    location: d.location,
    prices: d.prices,
    workDays: d.workDays,
    dayOff: d.dayOff,
    approved: target ? target.approved !== false : true,
    registered: true,
  };

  let saved;
  if (target) {
    Object.assign(target, payload);
    saved = target;
  } else {
    saved = { id: db.nextMasterId++, ...payload };
    db.masters.push(saved);
  }
  save();

  s.barber = undefined;
  s.state = undefined;
  await ctx.answerCbQuery();
  try {
    await ctx.editMessageText(brText[lang].done, { parse_mode: "HTML" });
  } catch (e) {
    /* ignore */
  }

  // Refresh main menu so the new "📋 Список заказов" button appears immediately
  try {
    await ctx.reply(T[lang].mainMenu, mainMenu(lang, ctx.from.id));
  } catch (e) {
    /* ignore */
  }

  const notice =
    `🆕 <b>${target ? "Обновлён мастер" : "Новый мастер"}</b>\n\n` +
    `👨‍🎤 ${esc(saved.name)}\n🏠 ${esc(saved.workplace || "—")}\n📍 ${esc(saved.location)}\n` +
    `📅 Работает: ${saved.workDays.map((x) => WEEK_SHORT.ru[x]).join(", ") || "—"}\n` +
    `🚫 Выходные: ${saved.dayOff.map((x) => WEEK_SHORT.ru[x]).join(", ") || "—"}\n` +
    `💰 ${SERVICES.map((sv) => `${sv.ru}: ${saved.prices[sv.id] != null ? money(saved.prices[sv.id]) : "—"}`).join(" | ")}\n` +
    `🆔 tg: ${saved.tgId || "—"}`;
  await notifyTargets(CONFIG.ADMIN_IDS, notice);
});

bot.on("location", async (ctx) => {
  const s = sess(ctx.from.id);
  if (s.state !== "barber_register" || s.barber.step !== "location") return;
  const lang = langOf(ctx.from.id);
  const { latitude, longitude } = ctx.message.location;
  s.barber.location = `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
  s.barber.step = "prices";
  const missing = SERVICES.findIndex((sv) => s.barber.prices[sv.id] == null);
  s.barber.serviceIdx = missing === -1 ? 0 : missing;
  const svc = SERVICES[s.barber.serviceIdx];
  await ctx.reply(brText[lang].askPrices(svc[lang]), {
    parse_mode: "HTML",
    reply_markup: priceStepKb(lang, s.barber.serviceIdx).reply_markup,
  });
});

// Admin: list / delete / approve barbers
bot.command("barbers", async (ctx) => {
  if (!isAdmin(ctx.from.id)) return;
  if (!MASTERS().length) return ctx.reply("📭 Мастеров нет.");
  let msg = "👨‍🎤 <b>Мастера:</b>\n";
  for (const m of MASTERS()) {
    const priceLines = SERVICES.map((s) => {
      const p = barberPrice(m.id, s.id);
      return `${s.ru}: ${p != null ? money(p) : "—"}`;
    }).join(", ");
    const status = m.approved === false ? " ⏸ (не одобрен)" : "";
    const reg = m.registered ? " 🆕" : " ⚠️ (не заполнил профиль)";
    msg +=
      `\n<b>#${m.id}</b> ${esc(m.name)}${reg}${status}\n` +
      `   🏠 ${esc(m.workplace || "—")}\n` +
      `   🆔 tg: ${m.tgId || "—"}\n` +
      `   📍 ${esc(m.location || "—")}\n` +
      `   📅 ${(m.workDays || []).map((x) => WEEK_SHORT.ru[x]).join(", ") || "—"}\n` +
      `   🚫 ${(m.dayOff || []).map((x) => WEEK_SHORT.ru[x]).join(", ") || "—"}\n` +
      `   💰 ${priceLines}\n`;
  }
  await ctx.reply(msg, { parse_mode: "HTML" });
});

bot.command("delbarber", async (ctx) => {
  if (!isAdmin(ctx.from.id)) return;
  const arg = (ctx.message.text.split(" ")[1] || "").trim();
  const id = Number(arg);
  const idx = MASTERS().findIndex((m) => m.id === id);
  if (idx === -1)
    return ctx.reply("❌ Мастер не найден. Использование: /delbarber <id>");
  const [m] = db.masters.splice(idx, 1);
  for (const booking of db.bookings) {
    if (booking.masterId !== id) continue;
    booking.masterName = booking.masterName || m.name;
    booking.workplace = booking.workplace || m.workplace || "";
  }
  save();
  await ctx.reply(`🗑 Мастер #${id} (${esc(m.name)}) удалён.`, {
    parse_mode: "HTML",
  });
});

bot.command("approvebarber", async (ctx) => {
  if (!isAdmin(ctx.from.id)) return;
  const arg = (ctx.message.text.split(" ")[1] || "").trim();
  const id = Number(arg);
  const m = getMaster(id);
  if (!m)
    return ctx.reply("❌ Мастер не найден. Использование: /approvebarber <id>");
  m.approved = m.approved === false ? true : false;
  save();
  await ctx.reply(
    `${m.approved ? "✅ Одобрен" : "⏸ Снят с публикации"} мастер #${m.id} (${esc(m.name)}).`,
    { parse_mode: "HTML" },
  );
});

// ============================ TEXT MESSAGES ============================
bot.on("text", async (ctx) => {
  const id = ctx.from.id;
  const text = ctx.message.text.trim();
  const s = sess(id);
  const u = db.users[id];

  // --- barber registration wizard (text steps) ---
  if (s.state === "barber_register") {
    const lang = langOf(id);
    const d = s.barber;

    if (d.step === "name") {
      const name = text.slice(0, 50).trim();
      if (!name) return ctx.reply(brText[lang].start);
      d.name = name;
      d.step = "workplace";
      return ctx.reply(brText[lang].askWorkplace, {
        parse_mode: "HTML",
        reply_markup: Markup.removeKeyboard().reply_markup,
      });
    }

    if (d.step === "workplace") {
      const w = text.slice(0, 80).trim();
      if (w.length < 2) return ctx.reply(brText[lang].badWorkplace);
      d.workplace = w;
      d.step = "location";
      return ctx.reply(brText[lang].askLocation, {
        parse_mode: "HTML",
        reply_markup: Markup.keyboard([
          [Markup.button.locationRequest(brText[lang].sendLocation)],
          [Markup.button.text(brText[lang].btnCancel)],
        ])
          .resize()
          .oneTime().reply_markup,
      });
    }

    if (d.step === "location") {
      const location = text.slice(0, 120).trim();
      if (!location) return ctx.reply(brText[lang].askLocation);
      d.location = location;
      d.step = "prices";
      const missing = SERVICES.findIndex((sv) => d.prices[sv.id] == null);
      d.serviceIdx = missing === -1 ? 0 : missing;
      const svc = SERVICES[d.serviceIdx];
      return ctx.reply(brText[lang].askPrices(svc[lang]), {
        parse_mode: "HTML",
        reply_markup: priceStepKb(lang, d.serviceIdx).reply_markup,
      });
    }

    if (d.step === "prices") {
      if (!/^\d+$/.test(text)) return ctx.reply(brText[lang].badPrice);
      const num = Number(text);
      if (!num || num <= 0) return ctx.reply(brText[lang].badPrice);
      const svc = SERVICES[d.serviceIdx];
      d.prices[svc.id] = num;
      d.serviceIdx++;
      if (d.serviceIdx < SERVICES.length) {
        const next = SERVICES[d.serviceIdx];
        return ctx.reply(brText[lang].askPrices(next[lang]), {
          parse_mode: "HTML",
          reply_markup: priceStepKb(lang, d.serviceIdx).reply_markup,
        });
      }
      d.step = "workdays";
      return ctx.reply(brText[lang].askWorkDays, {
        parse_mode: "HTML",
        reply_markup: weekdayKb(lang, d.workDays, "br_work").reply_markup,
      });
    }

    return ctx.reply(T[lang].typeDuringInline);
  }

  // --- barber price edit (from /myprofile) ---
  if (s.state === "barber_price_edit") {
    const lang = langOf(id);
    const m = myMaster(id);
    if (!m || !s.editPriceSvc) {
      s.state = undefined;
      s.editPriceSvc = undefined;
      return ctx.reply(T[lang].notBarber);
    }
    if (!/^\d+$/.test(text)) return ctx.reply(brText[lang].badPrice);
    const num = Number(text);
    if (!num || num <= 0) return ctx.reply(brText[lang].badPrice);
    m.prices = { ...(m.prices || {}), [s.editPriceSvc]: num };
    save();
    s.state = undefined;
    s.editPriceSvc = undefined;
    return ctx.reply(T[lang].priceSaved);
  }

  // --- client registration steps ---
  if (s.state === "name") {
    const name = text.slice(0, 50).trim();
    if (!name) return ctx.reply(T[langOf(id)].askName);
    db.users[id] = { ...(u || {}), name };
    save();
    s.state = "phone";
    const lang = langOf(id);
    return ctx.reply(
      T[lang].askPhone,
      Markup.keyboard([[Markup.button.contactRequest(T[lang].sendPhone)]])
        .resize()
        .oneTime(),
    );
  }
  if (s.state === "phone") {
    if (!/^\+?[\d\s\-()]{7,20}$/.test(text))
      return ctx.reply(T[langOf(id)].badPhone);
    return finishRegistration(ctx, text);
  }

  // --- admin broadcast ---
  if (s.state === "broadcast" && isAdmin(id)) {
    s.state = undefined;
    let sent = 0;
    for (const uid of Object.keys(db.users)) {
      try {
        await bot.telegram.sendMessage(uid, text);
        sent++;
      } catch (e) {
        const retryAfter = e.response?.parameters?.retry_after;
        if (retryAfter) {
          await new Promise((resolve) =>
            setTimeout(resolve, (retryAfter + 1) * 1000),
          );
          try {
            await bot.telegram.sendMessage(uid, text);
            sent++;
          } catch (retryError) {
            /* blocked or still rate limited */
          }
        }
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    return ctx.reply(`✅ Рассылка отправлена: ${sent} клиентам.`);
  }

  // --- not registered yet ---
  if (!isReg(u)) return ctx.reply(T.ru.chooseLang, langKb());

  // --- main menu ---
  const lang = langOf(id);

  if (isMenu(text, "menuBook")) return startBooking(ctx);
  if (isMenu(text, "menuMy")) return sendMyBookings(ctx);

  if (isMenu(text, "menuOrders")) {
    const m = myMaster(id);
    if (!m) return ctx.reply(T[lang].mainMenu, mainMenu(lang, id));
    return ctx.reply(barberOrdersText(lang, m.id), { parse_mode: "HTML" });
  }

  if (isMenu(text, "menuPrices")) {
    let msg = T[lang].pricesTitle + "\n";
    let any = false;
    for (const m of MASTERS()) {
      if (m.approved === false) continue;
      if (!m.registered) continue;
      const offered = SERVICES.filter((sv) => barberPrice(m.id, sv.id) != null);
      if (!offered.length) continue;
      any = true;
      msg += `\n👨‍🎤 <b>${esc(m.name)}</b>${m.workplace ? ` — ${esc(m.workplace)}` : ""}\n`;
      for (const sv of offered) {
        msg += `   ${sv[lang]} — <b>${money(barberPrice(m.id, sv.id))}</b> ${T[lang].sum}\n`;
      }
    }
    if (!any) msg += "\n" + T[lang].noPricesYet;
    return ctx.reply(msg, { parse_mode: "HTML" });
  }

  if (isMenu(text, "menuContacts"))
    return ctx.reply(T[lang].contacts, { parse_mode: "HTML" });

  if (isMenu(text, "menuLang")) return ctx.reply(T.ru.chooseLang, langKb());

  return ctx.reply(T[lang].mainMenu, mainMenu(lang, id));
});

// ============================ REMINDERS ============================
setInterval(
  async () => {
    try {
      completePastBookings();
      const now = Date.now();
      for (const b of db.bookings) {
        if (b.status !== "active" || b.reminded) continue;
        const diff = localDateTimeMs(b.date, b.time) - now;
        if (diff > 0 && diff <= 2 * 3600e3) {
          const lang = langOf(b.userId);
          const svc = getService(b.service);
          try {
            await bot.telegram.sendMessage(
              b.userId,
              T[lang].reminder({
                time: b.time,
                master: bookingMasterName(b),
                workplace: bookingMasterWorkplace(b),
                service: svc ? svc[lang] : "—",
                price: b.price != null ? money(b.price) : "—",
              }),
              { parse_mode: "HTML" },
            );
            b.reminded = true;
            save();
          } catch (e) {
            /* Retry on the next cycle while the appointment is upcoming. */
          }
        } else if (diff <= 0) {
          b.reminded = true;
          save();
        }
      }
    } catch (err) {
      console.error("Reminder loop error:", err);
    }
  },
  5 * 60 * 1000,
);

// ============================ LAUNCH ============================
bot.catch((err) => console.error("Bot error:", err));

if (!CONFIG.ADMIN_IDS.length) {
  console.warn(
    "⚠️ ADMIN_IDS is empty — no one can use /admin, /barbers, /delbarber, /approvebarber.",
  );
}

bot.launch().catch((e) => {
  console.error("Launch failed:", e);
  process.exit(1);
});
console.log("✅ Bot started");

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
