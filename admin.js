const firebaseConfig = {
  apiKey: "AIzaSyCl5ItpM_hka6Ff5jAmboL_VfrbP40l7c",
  authDomain: "ronik-follower.firebaseapp.com",
  projectId: "ronik-follower",
  storageBucket: "ronik-follower.firebasestorage.app",
  messagingSenderId: "1003073367837",
  appId: "1:1003073367837:web:fd6cb1d0c75fa2b3007bf4"
};

const API_URL = "https://ronik-follower.amydymahan0916.workers.dev";

firebase.initializeApp(firebaseConfig);

const auth = firebase.auth();

const $ = id => document.getElementById(id);

function normalizePhone(phone) {
  let value = phone.replace(/\D/g, "");
  if (value.startsWith("98")) value = "0" + value.slice(2);
  return value;
}

function phoneEmail(phone) {
  return normalizePhone(phone) + "@ronikfollower.com";
}

function money(value) {
  return Number(value || 0).toLocaleString("fa-IR") + " تومان";
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function message(text, error = false) {
  $("adminMessage").textContent = text;
  $("adminMessage").style.color = error ? "#ff6262" : "#00d68f";
}

async function request(path, options = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error("ابتدا وارد حساب مدیر شوید.");

  const token = await user.getIdToken();

  const response = await fetch(API_URL + path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + token,
      ...(options.headers || {})
    }
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "خطا در ارتباط با سرور");
  }

  return data;
}

function showLogin() {
  $("adminLogin").hidden = false;
  $("adminPanel").hidden = true;
}

function showPanel() {
  $("adminLogin").hidden = true;
  $("adminPanel").hidden = false;
}

$("adminLoginForm").addEventListener("submit", async event => {
  event.preventDefault();

  const phone = normalizePhone($("adminPhone").value);
  const password = $("adminPassword").value;

  if (!/^09\d{9}$/.test(phone)) {
    $("adminLoginMessage").textContent = "شماره موبایل معتبر نیست.";
    return;
  }

  try {
    $("adminLoginMessage").textContent = "در حال بررسی...";

    await auth.signInWithEmailAndPassword(phoneEmail(phone), password);

    const result = await request("/admin/me");

    if (!result.admin) {
      await auth.signOut();
      throw new Error("این حساب دسترسی مدیریت ندارد.");
    }

    $("adminLoginMessage").textContent = "";
    showPanel();
    await loadDashboard();

  } catch (error) {
    $("adminLoginMessage").textContent = error.message || "ورود ناموفق بود.";
  }
});

auth.onAuthStateChanged(async user => {
  if (!user) {
    showLogin();
    return;
  }

  try {
    const result = await request("/admin/me");

    if (!result.admin) {
      await auth.signOut();
      showLogin();
      return;
    }

    showPanel();
    await loadDashboard();

  } catch (error) {
    showLogin();
    $("adminLoginMessage").textContent = error.message;
  }
});

$("adminLogout").addEventListener("click", async () => {
  await auth.signOut();
  showLogin();
});

$("adminMenuBtn")?.addEventListener("click", () => {
  $("adminNavigation").classList.toggle("open");
});

async function loadDashboard() {
  try {
    const data = await request("/admin/dashboard");

    $("totalUsers").textContent = Number(data.totalUsers || 0).toLocaleString("fa-IR");
    $("totalOrders").textContent = Number(data.totalOrders || 0).toLocaleString("fa-IR");
    $("totalSales").textContent = money(data.totalSales);
    $("pendingOrders").textContent = Number(data.pendingOrders || 0).toLocaleString("fa-IR");

    await Promise.all([
      loadUsers(),
      loadOrders(),
      loadServices()
    ]);

  } catch (error) {
    message(error.message, true);
  }
}

async function loadUsers() {
  try {
    const data = await request("/admin/users");
    const users = data.users || [];

    $("usersList").innerHTML = users.length
      ? users.map(user => `
        <div class="service-card">
          <h3>${escapeHTML(user.name || "کاربر")}</h3>
          <p>شماره تماس: ${escapeHTML(user.phone)}</p>
          <p>موجودی: ${money(user.balance)}</p>
          <p>تاریخ ثبت‌نام: ${escapeHTML(user.createdAt || "-")}</p>
        </div>
      `).join("")
      : "کاربری ثبت نشده است.";

  } catch (error) {
    $("usersList").textContent = error.message;
  }
}

async function loadOrders() {
  try {
    const data = await request("/admin/orders");
    const orders = data.orders || [];

    $("ordersList").innerHTML = orders.length
      ? orders.map(order => `
        <div class="service-card">
          <h3>${escapeHTML(order.serviceName || "سفارش")}</h3>
          <p>کاربر: ${escapeHTML(order.phone || "-")}</p>
          <p>تعداد: ${Number(order.quantity || 0).toLocaleString("fa-IR")}</p>
          <p>لینک: <a href="${escapeHTML(order.link || "#")}" target="_blank" rel="noopener">مشاهده لینک</a></p>
          <p>مبلغ: ${money(order.amount)}</p>
          <p>وضعیت: ${escapeHTML(order.status || "-")}</p>
          <button class="primary-btn" onclick="updateOrder('${escapeHTML(order.id)}','processing')">شروع انجام</button>
          <button class="primary-btn" onclick="updateOrder('${escapeHTML(order.id)}','completed')">تکمیل سفارش</button>
          <button class="logout-btn" onclick="updateOrder('${escapeHTML(order.id)}','rejected')">رد سفارش</button>
        </div>
      `).join("")
      : "سفارشی وجود ندارد.";

  } catch (error) {
    $("ordersList").textContent = error.message;
  }
}

async function updateOrder(id, status) {
  try {
    await request("/admin/orders/" + encodeURIComponent(id), {
      method: "PATCH",
      body: JSON.stringify({ status })
    });

    message("وضعیت سفارش تغییر کرد.");
    await loadOrders();
    await loadDashboard();

  } catch (error) {
    message(error.message, true);
  }
}

$("serviceForm").addEventListener("submit", async event => {
  event.preventDefault();

  const service = {
    name: $("serviceName").value.trim(),
    category: $("serviceCategory").value.trim(),
    description: $("serviceDescription").value.trim(),
    price: Number($("servicePrice").value),
    min: Number($("serviceMin").value),
    max: Number($("serviceMax").value)
  };

  if (service.price <= 0 || service.min <= 0 || service.max < service.min) {
    return message("اطلاعات قیمت یا تعداد معتبر نیست.", true);
  }

  try {
    await request("/admin/services", {
      method: "POST",
      body: JSON.stringify(service)
    });

    $("serviceForm").reset();
    message("خدمت اضافه شد.");
    await loadServices();

  } catch (error) {
    message(error.message, true);
  }
});

async function loadServices() {
  try {
    const data = await request("/admin/services");
    const services = data.services || [];

    $("adminServicesList").innerHTML = services.length
      ? services.map(service => `
        <div class="service-card">
          <h3>${escapeHTML(service.name)}</h3>
          <p>دسته‌بندی: ${escapeHTML(service.category)}</p>
          <p>قیمت هر ۱۰۰۰ عدد: ${money(service.price)}</p>
          <p>وضعیت: ${service.active ? "فعال" : "غیرفعال"}</p>
          <button class="logout-btn" onclick="toggleService('${escapeHTML(service.id)}',${!service.active})">
            ${service.active ? "غیرفعال کردن" : "فعال کردن"}
          </button>
        </div>
      `).join("")
      : "خدمتی ثبت نشده است.";

  } catch (error) {
    $("adminServicesList").textContent = error.message;
  }
}

async function toggleService(id, active) {
  try {
    await request("/admin/services/" + encodeURIComponent(id), {
      method: "PATCH",
      body: JSON.stringify({ active })
    });

    message("وضعیت خدمت تغییر کرد.");
    await loadServices();

  } catch (error) {
    message(error.message, true);
  }
}

$("walletForm").addEventListener("submit", async event => {
  event.preventDefault();

  const phone = normalizePhone($("walletPhone").value);
  const amount = Number($("walletAmount").value);
  const operation = $("walletOperation").value;
  const reason = $("walletReason").value.trim();

  if (!/^09\d{9}$/.test(phone) || amount <= 0 || !reason) {
    return message("اطلاعات واردشده معتبر نیست.", true);
  }

  try {
    const result = await request("/admin/wallet/adjust", {
      method: "POST",
      body: JSON.stringify({ phone, amount, operation, reason })
    });

    message(result.message || "کیف پول با موفقیت تغییر کرد.");
    $("walletForm").reset();
    await loadUsers();
    await loadDashboard();

  } catch (error) {
    message(error.message, true);
  }
});

$("announcementForm").addEventListener("submit", async event => {
  event.preventDefault();

  const title = $("announcementTitle").value.trim();
  const content = $("announcementMessage").value.trim();

  if (!title || !content) {
    return message("عنوان و متن اطلاعیه را وارد کنید.", true);
  }

  try {
    const result = await request("/admin/announcements", {
      method: "POST",
      body: JSON.stringify({ title, message: content, audience: "all" })
    });

    message(result.message || "اطلاعیه منتشر شد.");
    $("announcementForm").reset();

  } catch (error) {
    message(error.message, true);
  }
});

$("userSearch").addEventListener("input", async event => {
  const query = normalizePhone(event.target.value);

  try {
    const data = await request("/admin/users?search=" + encodeURIComponent(query));
    const users = data.users || [];

    $("usersList").innerHTML = users.length
      ? users.map(user => `
        <div class="service-card">
          <h3>${escapeHTML(user.name || "کاربر")}</h3>
          <p>شماره تماس: ${escapeHTML(user.phone)}</p>
          <p>موجودی: ${money(user.balance)}</p>
        </div>
      `).join("")
      : "کاربری پیدا نشد.";

  } catch (error) {
    $("usersList").textContent = error.message;
  }
});
