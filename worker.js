
const CONFIG = {
  projectId: "ronik-follower",
  apiKey: "AIzaSyCl5ItpM_hka6Ff5jAmboL_VfrbP40l7c"
};

const encoder = new TextEncoder();

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...headers
    }
  });
}

function normalizePhone(phone) {
  let value = String(phone || "").replace(/\D/g, "");
  if (value.startsWith("98")) value = "0" + value.slice(2);
  return value;
}

function phoneFromEmail(email) {
  const suffix = "@ronikfollower.com";
  if (!email || !email.endsWith(suffix)) return "";
  return normalizePhone(email.slice(0, -suffix.length));
}

function randomId() {
  return crypto.randomUUID().replace(/-/g, "");
}

function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function encodeValue(value) {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }

  if (typeof value === "boolean") {
    return { booleanValue: value };
  }

  if (typeof value === "number") {
    return Number.isInteger(value)
      ? { integerValue: String(value) }
      : { doubleValue: value };
  }

  if (Array.isArray(value)) {
    return {
      arrayValue: {
        values: value.map(encodeValue)
      }
    };
  }

  if (typeof value === "object") {
    const fields = {};

    for (const [key, item] of Object.entries(value)) {
      fields[key] = encodeValue(item);
    }

    return { mapValue: { fields } };
  }

  return { stringValue: String(value) };
}

function decodeValue(value) {
  if (!value) return null;

  if ("stringValue" in value) return value.stringValue;
  if ("integerValue" in value) return Number(value.integerValue);
  if ("doubleValue" in value) return value.doubleValue;
  if ("booleanValue" in value) return value.booleanValue;
  if ("nullValue" in value) return null;
  if ("timestampValue" in value) return value.timestampValue;

  if ("arrayValue" in value) {
    return (value.arrayValue.values || []).map(decodeValue);
  }

  if ("mapValue" in value) {
    return decodeFields(value.mapValue.fields || {});
  }

  return null;
}

function decodeFields(fields) {
  const result = {};

  for (const [key, value] of Object.entries(fields || {})) {
    result[key] = decodeValue(value);
  }

  return result;
}

function decodeDocument(document) {
  if (!document) return null;

  const id = document.name.split("/").pop();

  return {
    id,
    ...decodeFields(document.fields || {}),
    _updateTime: document.updateTime
  };
}

function documentName(collection, id) {
  return `projects/${CONFIG.projectId}/databases/(default)/documents/${collection}/${id}`;
}

function firestoreUrl(path = "") {
  return `https://firestore.googleapis.com/v1/projects/${CONFIG.projectId}/databases/(default)/documents${path}`;
}

let cachedAccessToken = null;
let tokenExpiresAt = 0;

async function getAccessToken(env) {
  if (cachedAccessToken && Date.now() < tokenExpiresAt - 60000) {
    return cachedAccessToken;
  }

  let account;

  try {
    account = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  } catch {
    throw new Error("تنظیم Firebase Service Account معتبر نیست.");
  }

  if (!account.client_email || !account.private_key) {
    throw new Error("اطلاعات Service Account ناقص است.");
  }

  const now = Math.floor(Date.now() / 1000);

  const header = base64url(
    encoder.encode(JSON.stringify({
      alg: "RS256",
      typ: "JWT"
    }))
  );

  const claim = base64url(
    encoder.encode(JSON.stringify({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/datastore",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600
    }))
  );

  const unsigned = `${header}.${claim}`;

  const pem = account.private_key
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s/g, "");

  const binary = Uint8Array.from(
    atob(pem),
    char => char.charCodeAt(0)
  );

  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    binary,
    {
      name: "RSASSA-PKCS1-v1_5",
      hash: "SHA-256"
    },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    encoder.encode(unsigned)
  );

  const assertion =
    `${unsigned}.${base64url(new Uint8Array(signature))}`;

  const response = await fetch(
    "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion
      })
    }
  );

  const data = await response.json();

  if (!response.ok || !data.access_token) {
    throw new Error("اتصال به سرویس احراز هویت Firebase ناموفق بود.");
  }

  cachedAccessToken = data.access_token;
  tokenExpiresAt = Date.now() +
    Number(data.expires_in || 3600) * 1000;

  return cachedAccessToken;
}

async function firestoreRequest(env, path, options = {}) {
  const token = await getAccessToken(env);

  const response = await fetch(firestoreUrl(path), {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });

  const text = await response.text();

  let data = {};

  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }

  if (!response.ok) {
    const error = new Error(
      data.error?.message || "خطا در ارتباط با Firebase"
    );

    error.status = response.status;
    throw error;
  }

  return data;
}

async function getDocument(env, collection, id) {
  try {
    const data = await firestoreRequest(
      env,
      `/${collection}/${encodeURIComponent(id)}`
    );

    return decodeDocument(data);
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

async function listDocuments(env, collection) {
  let result = [];
  let pageToken = "";

  for (let page = 0; page < 5; page++) {
    const params = new URLSearchParams({
      pageSize: "1000"
    });

    if (pageToken) {
      params.set("pageToken", pageToken);
    }

    const data = await firestoreRequest(
      env,
      `/${collection}?${params.toString()}`
    );

    result = result.concat(
      (data.documents || []).map(decodeDocument)
    );

    pageToken = data.nextPageToken || "";

    if (!pageToken) break;
  }

  return result;
}

function createWrite(collection, id, fields) {
  return {
    update: {
      name: documentName(collection, id),
      fields: Object.fromEntries(
        Object.entries(fields).map(([key, value]) => [
          key,
          encodeValue(value)
        ])
      )
    },
    currentDocument: {
      exists: false
    }
  };
}

function updateWrite(collection, id, fields, updateTime) {
  return {
    update: {
      name: documentName(collection, id),
      fields: Object.fromEntries(
        Object.entries(fields).map(([key, value]) => [
          key,
          encodeValue(value)
        ])
      )
    },
    updateMask: {
      fieldPaths: Object.keys(fields)
    },
    currentDocument: {
      updateTime
    }
  };
}

async function commitWrites(env, writes) {
  return firestoreRequest(env, ":commit", {
    method: "POST",
    body: JSON.stringify({ writes })
  });
}

async function authenticate(request, env) {
  const authorization =
    request.headers.get("Authorization") || "";

  const token = authorization.startsWith("Bearer ")
    ? authorization.slice(7)
    : "";

  if (!token) {
    throw new Error("ابتدا وارد حساب شوید.");
  }

  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${CONFIG.apiKey}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        idToken: token
      })
    }
  );

  const data = await response.json();
  const account = data.users?.[0];

  if (!response.ok || !account) {
    throw new Error("نشست کاربری معتبر نیست. دوباره وارد شوید.");
  }

  const phone = phoneFromEmail(account.email);

  if (!/^09\d{9}$/.test(phone)) {
    throw new Error("شماره حساب معتبر نیست.");
  }

  return {
    uid: account.localId,
    phone,
    name: account.displayName || "کاربر رونیک"
  };
}

function isAdmin(user, env) {
  const adminPhone = normalizePhone(env.ADMIN_PHONE);

  return Boolean(
    adminPhone &&
    user.phone === adminPhone
  );
}

async function ensureUser(env, user) {
  let profile = await getDocument(
    env,
    "users",
    user.uid
  );

  if (profile) return profile;

  const now = new Date().toISOString();

  const fields = {
    uid: user.uid,
    name: user.name,
    phone: user.phone,
    balance: 0,
    createdAt: now,
    updatedAt: now
  };

  try {
    await commitWrites(env, [
      createWrite("users", user.uid, fields)
    ]);
  } catch {
    // احتمال ساخت هم‌زمان پروفایل توسط درخواست دیگر
  }

  profile = await getDocument(
    env,
    "users",
    user.uid
  );

  if (!profile) {
    throw new Error("ساخت پروفایل کاربری ناموفق بود.");
  }

  return profile;
}

async function sendTelegram(env, message) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    return;
  }

  try {
    await fetch(
      `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          chat_id: env.TELEGRAM_CHAT_ID,
          text: message,
          disable_web_page_preview: true
        })
      }
    );
  } catch (error) {
    console.error("Telegram error:", error);
  }
}

function escapeText(value) {
  return String(value ?? "").replace(/[<>&]/g, "");
}

// -------------------- خدمات عمومی --------------------

async function getServices(env) {
  const services = await listDocuments(env, "services");

  return json({
    services: services
      .filter(service => service.active === true)
      .map(({ _updateTime, ...service }) => service)
  });
}

// -------------------- پروفایل مشتری --------------------

async function userProfile(env, user) {
  const profile = await ensureUser(env, user);

  const [orders, transactions, announcements] =
    await Promise.all([
      listDocuments(env, "orders"),
      listDocuments(env, "transactions"),
      listDocuments(env, "announcements")
    ]);

  return json({
    balance: profile.balance || 0,

    orders: orders
      .filter(item => item.userId === user.uid)
      .sort((a, b) =>
        String(b.createdAt).localeCompare(String(a.createdAt))
      ),

    transactions: transactions
      .filter(item => item.userId === user.uid)
      .sort((a, b) =>
        String(b.createdAt).localeCompare(String(a.createdAt))
      ),

    announcements: announcements
      .sort((a, b) =>
        String(b.createdAt).localeCompare(String(a.createdAt))
      )
  });
}

// -------------------- ثبت سفارش --------------------

async function createOrder(env, user, request) {
  const body = await request.json();

  const serviceId = String(body.serviceId || "");
  const link = String(body.link || "").trim();
  const quantity = Number(body.quantity);

  if (
    !serviceId ||
    !link ||
    !Number.isSafeInteger(quantity) ||
    quantity <= 0
  ) {
    return json({
      error: "اطلاعات سفارش معتبر نیست."
    }, 400);
  }

  let parsedLink;

  try {
    parsedLink = new URL(link);
  } catch {
    return json({
      error: "لینک واردشده معتبر نیست."
    }, 400);
  }

  if (!["http:", "https:"].includes(parsedLink.protocol)) {
    return json({
      error: "لینک معتبر نیست."
    }, 400);
  }

  const [profile, service] = await Promise.all([
    ensureUser(env, user),
    getDocument(env, "services", serviceId)
  ]);

  if (!service || service.active !== true) {
    return json({
      error: "این خدمت فعال نیست."
    }, 404);
  }

  if (
    quantity < Number(service.min || 1) ||
    quantity > Number(service.max || 1000000)
  ) {
    return json({
      error: `تعداد سفارش باید بین ${service.min} و ${service.max} باشد.`
    }, 400);
  }

  const price = Number(service.price);

  if (!Number.isSafeInteger(price) || price <= 0) {
    return json({
      error: "قیمت خدمت معتبر نیست."
    }, 400);
  }

  // قیمت هر ۱۰۰۰ عدد، به تومان
  const amount = Math.ceil(price * quantity / 1000);

  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return json({
      error: "مبلغ سفارش معتبر نیست."
    }, 400);
  }

  const balance = Number(profile.balance || 0);

  if (balance < amount) {
    return json({
      error: "موجودی کیف پول کافی نیست."
    }, 400);
  }

  const orderId = randomId();
  const transactionId = randomId();
  const now = new Date().toISOString();

  const order = {
    userId: user.uid,
    phone: user.phone,
    userName: user.name,
    serviceId,
    serviceName: service.name,
    quantity,
    link,
    amount,
    status: "pending",
    createdAt: now,
    updatedAt: now
  };

  const transaction = {
    userId: user.uid,
    phone: user.phone,
    amount: -amount,
    type: "order",
    description: `پرداخت سفارش ${service.name}`,
    orderId,
    createdAt: now
  };

  try {
    await commitWrites(env, [
      updateWrite(
        "users",
        user.uid,
        {
          balance: balance - amount,
          updatedAt: now
        },
        profile._updateTime
      ),

      createWrite("orders", orderId, order),

      createWrite(
        "transactions",
        transactionId,
        transaction
      )
    ]);
  } catch (error) {
    console.error("Order commit error:", error);

    return json({
      error: "ثبت سفارش انجام نشد. دوباره تلاش کنید."
    }, 409);
  }

  await sendTelegram(
    env,
    "🛒 سفارش جدید رونیک فالوور\n\n" +
    `👤 نام: ${escapeText(user.name)}\n` +
    `📱 شماره: ${user.phone}\n` +
    `📦 خدمت: ${escapeText(service.name)}\n` +
    `🔢 تعداد: ${quantity}\n` +
    `💰 مبلغ: ${amount.toLocaleString("fa-IR")} تومان\n` +
    `🔗 لینک: ${link}\n` +
    `🆔 کد سفارش: ${orderId}`
  );

  return json({
    success: true,
    message: "سفارش با موفقیت ثبت شد.",
    orderId,
    amount,
    balance: balance - amount
  });
}

// -------------------- داشبورد مدیریت --------------------

async function adminDashboard(env) {
  const [users, orders] = await Promise.all([
    listDocuments(env, "users"),
    listDocuments(env, "orders")
  ]);

  return json({
    totalUsers: users.length,
    totalOrders: orders.length,

    totalSales: orders
      .filter(order => order.status === "completed")
      .reduce(
        (sum, order) => sum + Number(order.amount || 0),
        0
      ),

    pendingOrders: orders.filter(
      order => order.status === "pending"
    ).length
  });
}

async function adminUsers(env, url) {
  const search = normalizePhone(
    url.searchParams.get("search") || ""
  );

  const users = await listDocuments(env, "users");

  return json({
    users: users
      .filter(user =>
        !search || String(user.phone || "").includes(search)
      )
      .map(({ _updateTime, ...user }) => user)
  });
}

async function adminOrders(env) {
  const orders = await listDocuments(env, "orders");

  orders.sort((a, b) =>
    String(b.createdAt).localeCompare(String(a.createdAt))
  );

  return json({ orders });
}

// -------------------- تغییر وضعیت سفارش --------------------

async function updateOrderStatus(env, id, request) {
  const body = await request.json();
  const status = String(body.status || "");

  const allowed = [
    "pending",
    "processing",
    "completed",
    "rejected"
  ];

  if (!allowed.includes(status)) {
    return json({
      error: "وضعیت سفارش معتبر نیست."
    }, 400);
  }

  const order = await getDocument(env, "orders", id);

  if (!order) {
    return json({
      error: "سفارش پیدا نشد."
    }, 404);
  }

  if (
    order.status === "completed" ||
    order.status === "rejected"
  ) {
    return json({
      error: "این سفارش قبلاً تعیین تکلیف شده است."
    }, 409);
  }

  const now = new Date().toISOString();

  if (status === "rejected") {
    const profile = await getDocument(
      env,
      "users",
      order.userId
    );

    if (!profile) {
      return json({
        error: "پروفایل صاحب سفارش پیدا نشد."
      }, 404);
    }

    const refund = Number(order.amount || 0);
    const newBalance = Number(profile.balance || 0) + refund;
    const transactionId = randomId();

    try {
      await commitWrites(env, [
        updateWrite(
          "orders",
          id,
          {
            status: "rejected",
            updatedAt: now
          },
          order._updateTime
        ),

        updateWrite(
          "users",
          order.userId,
          {
            balance: newBalance,
            updatedAt: now
          },
          profile._updateTime
        ),

        createWrite(
          "transactions",
          transactionId,
          {
            userId: order.userId,
            phone: order.phone,
            amount: refund,
            type: "refund",
            description: `بازگشت مبلغ سفارش ${order.serviceName}`,
            orderId: id,
            createdAt: now
          }
        )
      ]);
    } catch (error) {
      console.error("Refund error:", error);

      return json({
        error: "رد سفارش یا بازگشت وجه انجام نشد. دوباره تلاش کنید."
      }, 409);
    }

    return json({
      success: true,
      message: "سفارش رد شد و مبلغ به کیف پول برگشت."
    });
  }

  try {
    await commitWrites(env, [
      updateWrite(
        "orders",
        id,
        {
          status,
          updatedAt: now
        },
        order._updateTime
      )
    ]);
  } catch {
    return json({
      error: "تغییر وضعیت انجام نشد. دوباره تلاش کنید."
    }, 409);
  }

  return json({
    success: true,
    message: "وضعیت سفارش تغییر کرد."
  });
}

// -------------------- مدیریت خدمات --------------------

async function adminCreateService(env, request) {
  const body = await request.json();

  const name = String(body.name || "").trim();
  const category = String(body.category || "").trim();
  const description = String(body.description || "").trim();

  const price = Number(body.price);
  const min = Number(body.min);
  const max = Number(body.max);

  if (
    !name ||
    !category ||
    !Number.isSafeInteger(price) ||
    price <= 0 ||
    !Number.isSafeInteger(min) ||
    min <= 0 ||
    !Number.isSafeInteger(max) ||
    max < min
  ) {
    return json({
      error: "اطلاعات خدمت معتبر نیست."
    }, 400);
  }

  const id = randomId();
  const now = new Date().toISOString();

  await commitWrites(env, [
    createWrite("services", id, {
      name,
      category,
      description,
      price,
      min,
      max,
      active: true,
      createdAt: now,
      updatedAt: now
    })
  ]);

  return json({
    success: true,
    message: "خدمت اضافه شد.",
    id
  });
}

async function adminUpdateService(env, id, request) {
  const body = await request.json();

  const service = await getDocument(env, "services", id);

  if (!service) {
    return json({
      error: "خدمت پیدا نشد."
    }, 404);
  }

  const updates = {};

  if (typeof body.active === "boolean") {
    updates.active = body.active;
  }

  if (body.name !== undefined) {
    const name = String(body.name).trim();

    if (!name) {
      return json({
        error: "نام خدمت معتبر نیست."
      }, 400);
    }

    updates.name = name;
  }

  if (body.price !== undefined) {
    const price = Number(body.price);

    if (!Number.isSafeInteger(price) || price <= 0) {
      return json({
        error: "قیمت معتبر نیست."
      }, 400);
    }

    updates.price = price;
  }

  if (body.min !== undefined) {
    updates.min = Number(body.min);
  }

  if (body.max !== undefined) {
    updates.max = Number(body.max);
  }

  if (body.category !== undefined) {
    updates.category = String(body.category).trim();
  }

  if (body.description !== undefined) {
    updates.description = String(body.description).trim();
  }

  if (
    updates.min !== undefined &&
    (!Number.isSafeInteger(updates.min) || updates.min <= 0)
  ) {
    return json({
      error: "حداقل تعداد معتبر نیست."
    }, 400);
  }

  if (
    updates.max !== undefined &&
    (!Number.isSafeInteger(updates.max) || updates.max <= 0)
  ) {
    return json({
      error: "حداکثر تعداد معتبر نیست."
    }, 400);
  }

  const finalMin = updates.min ?? service.min;
  const finalMax = updates.max ?? service.max;

  if (finalMax < finalMin) {
    return json({
      error: "حداکثر سفارش نمی‌تواند کمتر از حداقل باشد."
    }, 400);
  }

  updates.updatedAt = new Date().toISOString();

  await commitWrites(env, [
    updateWrite(
      "services",
      id,
      updates,
      service._updateTime
    )
  ]);

  return json({
    success: true,
    message: "خدمت به‌روزرسانی شد."
  });
}

// -------------------- مدیریت کیف پول --------------------

async function adminWalletAdjust(env, request) {
  const body = await request.json();

  const phone = normalizePhone(body.phone);
  const amount = Number(body.amount);
  const operation = String(body.operation || "");
  const reason = String(body.reason || "").trim();

  if (
    !/^09\d{9}$/.test(phone) ||
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    !["add", "subtract"].includes(operation) ||
    !reason
  ) {
    return json({
      error: "اطلاعات تغییر کیف پول معتبر نیست."
    }, 400);
  }

  const users = await listDocuments(env, "users");

  const user = users.find(
    item => normalizePhone(item.phone) === phone
  );

  if (!user) {
    return json({
      error: "کاربری با این شماره پیدا نشد."
    }, 404);
  }

  const currentBalance = Number(user.balance || 0);

  const newBalance = operation === "add"
    ? currentBalance + amount
    : currentBalance - amount;

  if (!Number.isSafeInteger(newBalance) || newBalance < 0) {
    return json({
      error: "موجودی کاربر برای این کاهش کافی نیست."
    }, 400);
  }

  const now = new Date().toISOString();
  const transactionId = randomId();

  const signedAmount = operation === "add"
    ? amount
    : -amount;

  try {
    await commitWrites(env, [
      updateWrite(
        "users",
        user.id,
        {
          balance: newBalance,
          updatedAt: now
        },
        user._updateTime
      ),

      createWrite(
        "transactions",
        transactionId,
        {
          userId: user.uid || user.id,
          phone,
          amount: signedAmount,
          type: "admin_adjustment",
          description: reason,
          createdAt: now
        }
      )
    ]);
  } catch {
    return json({
      error: "تغییر موجودی انجام نشد. دوباره تلاش کنید."
    }, 409);
  }

  return json({
    success: true,
    message: "کیف پول با موفقیت تغییر کرد.",
    balance: newBalance
  });
}

// -------------------- اطلاعیه همگانی --------------------

async function adminAnnouncement(env, request) {
  const body = await request.json();

  const title = String(body.title || "").trim();
  const message = String(body.message || "").trim();

  if (!title || !message) {
    return json({
      error: "عنوان و متن اطلاعیه الزامی است."
    }, 400);
  }

  const id = randomId();

  await commitWrites(env, [
    createWrite(
      "announcements",
      id,
      {
        title,
        message,
        audience: "all",
        createdAt: new Date().toISOString()
      }
    )
  ]);

  return json({
    success: true,
    message: "اطلاعیه برای همه کاربران منتشر شد."
  });
}

// -------------------- مسیریابی --------------------

async function handleRequest(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (method === "GET" && path === "/health") {
    return json({
      worker: "online",
      firebase: "configured"
    });
  }

  if (method === "GET" && path === "/services") {
    return getServices(env);
  }

  const user = await authenticate(request, env);

  if (method === "GET" && path === "/user/profile") {
    return userProfile(env, user);
  }

  if (method === "POST" && path === "/orders") {
    return createOrder(env, user, request);
  }

  if (path.startsWith("/admin/")) {
    if (!isAdmin(user, env)) {
      return json({
        error: "شما دسترسی مدیریت ندارید."
      }, 403);
    }

    if (method === "GET" && path === "/admin/me") {
      return json({ admin: true });
    }

    if (method === "GET" && path === "/admin/dashboard") {
      return adminDashboard(env);
    }

    if (method === "GET" && path === "/admin/users") {
      return adminUsers(env, url);
    }

    if (method === "GET" && path === "/admin/orders") {
      return adminOrders(env);
    }

    if (method === "GET" && path === "/admin/services") {
      const services = await listDocuments(env, "services");
      return json({ services });
    }

    if (method === "POST" && path === "/admin/services") {
      return adminCreateService(env, request);
    }

    if (method === "POST" && path === "/admin/wallet/adjust") {
      return adminWalletAdjust(env, request);
    }

    if (method === "POST" && path === "/admin/announcements") {
      return adminAnnouncement(env, request);
    }

    const orderMatch = path.match(/^\/admin\/orders\/([^/]+)$/);

    if (method === "PATCH" && orderMatch) {
      return updateOrderStatus(
        env,
        decodeURIComponent(orderMatch[1]),
        request
      );
    }

    const serviceMatch = path.match(/^\/admin\/services\/([^/]+)$/);

    if (method === "PATCH" && serviceMatch) {
      return adminUpdateService(
        env,
        decodeURIComponent(serviceMatch[1]),
        request
      );
    }
  }

  return json({
    error: "مسیر موردنظر پیدا نشد."
  }, 404);
}

// -------------------- ورودی اصلی Worker --------------------

export default {
  async fetch(request, env) {
    const allowedOrigins = String(env.ALLOWED_ORIGINS || "")
      .split(",")
      .map(item => item.trim())
      .filter(Boolean);

    const origin = request.headers.get("Origin") || "";
    const originAllowed =
      !origin || allowedOrigins.includes(origin);

    const corsHeaders = {
      "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Vary": "Origin"
    };

    if (origin && originAllowed) {
      corsHeaders["Access-Control-Allow-Origin"] = origin;
    }

    if (request.method === "OPTIONS") {
      if (!originAllowed) {
        return new Response(null, { status: 403 });
      }

      return new Response(null, {
        status: 204,
        headers: corsHeaders
      });
    }

    if (!originAllowed) {
      return json({
        error: "Origin مجاز نیست."
      }, 403);
    }

    try {
      const response = await handleRequest(request, env);

      const headers = new Headers(response.headers);

      for (const [key, value] of Object.entries(corsHeaders)) {
        headers.set(key, value);
      }

      return new Response(response.body, {
        status: response.status,
        headers
      });
    } catch (error) {
      console.error("Worker error:", error);

      return json({
        error: error.message || "خطای داخلی سرور"
      }, 500, corsHeaders);
    }
  }
};
