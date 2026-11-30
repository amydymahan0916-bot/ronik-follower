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
const db = firebase.firestore();

auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);

const $ = id => document.getElementById(id);

function normalizePhone(phone) {
  let value = phone.replace(/\D/g, "");
  if (value.startsWith("98")) value = "0" + value.slice(2);
  return value;
}

function phoneEmail(phone) {
  return normalizePhone(phone) + "@ronikfollower.com";
}

function showMessage(message, error = false) {
  const element = $("authMessage");
  if (!element) return;
  element.textContent = message;
  element.style.color = error ? "#ff6262" : "#00d68f";
}

function formatMoney(amount) {
  return Number(amount || 0).toLocaleString("fa-IR") + " تومان";
}

function showTab(tabId) {
  $("loginForm").hidden = tabId !== "loginForm";
  $("registerForm").hidden = tabId !== "registerForm";

  document.querySelectorAll(".auth-tab").forEach(button => {
    button.classList.toggle("active", button.dataset.tab === tabId);
  });
}

document.querySelectorAll(".auth-tab").forEach(button => {
  button.addEventListener("click", () => showTab(button.dataset.tab));
});

$("menuBtn")?.addEventListener("click", () => {
  $("navigation").classList.toggle("open");
});

document.querySelectorAll("#navigation a").forEach(link => {
  link.addEventListener("click", () => {
    $("navigation").classList.remove("open");
  });
});

$("registerForm").addEventListener("submit", async event => {
  event.preventDefault();

  const name = $("registerName").value.trim();
  const phone = normalizePhone($("registerPhone").value);
  const password = $("registerPassword").value;
  const confirm = $("confirmPassword").value;

  if (!/^09\d{9}$/.test(phone)) {
    return showMessage("شماره موبایل معتبر نیست.", true);
  }

  if (password.length < 10) {
    return showMessage("رمز عبور باید حداقل ۱۰ کاراکتر باشد.", true);
  }

  if (password !== confirm) {
    return showMessage("رمزهای عبور یکسان نیستند.", true);
  }

  try {
    showMessage("در حال ساخت حساب...");

    const result = await auth.createUserWithEmailAndPassword(
      phoneEmail(phone),
      password
    );

    await result.user.updateProfile({ displayName: name });

    showMessage("حساب شما با موفقیت ساخته شد.");
    $("registerForm").reset();

  } catch (error) {
    const message = error.code === "auth/email-already-in-use"
      ? "این شماره قبلاً ثبت‌نام کرده است."
      : error.code === "auth/weak-password"
      ? "رمز عبور ضعیف است."
      : "ثبت‌نام انجام نشد: " + error.message;

    showMessage(message, true);
  }
});

$("loginForm").addEventListener("submit", async event => {
  event.preventDefault();

  const phone = normalizePhone($("loginPhone").value);
  const password = $("loginPassword").value;

  if (!/^09\d{9}$/.test(phone)) {
    return showMessage("شماره موبایل معتبر نیست.", true);
  }

  try {
    showMessage("در حال ورود...");

    await auth.signInWithEmailAndPassword(
      phoneEmail(phone),
      password
    );

    showMessage("با موفقیت وارد شدید.");

  } catch (error) {
    showMessage("شماره موبایل یا رمز عبور اشتباه است.", true);
  }
});

$("logoutBtn").addEventListener("click", async () => {
  try {
    await auth.signOut();
    showMessage("از حساب خارج شدید.");
    location.href = "#home";
  } catch {
    showMessage("خروج انجام نشد.", true);
  }
});

auth.onAuthStateChanged(async user => {
  if (!user) {
    $("profileName").textContent = "کاربر رونیک";
    $("profilePhone").textContent = "برای مشاهده اطلاعات وارد حساب شوید";
    $("walletBalance").textContent = formatMoney(0);
    return;
  }

  const phone = user.email.replace("@ronikfollower.com", "");

  $("profileName").textContent = user.displayName || "کاربر رونیک";
  $("profilePhone").textContent = phone;
  $("authMessage").textContent = "";
  $("walletBalance").textContent = "در حال دریافت...";

  await loadAccountData(user);
});

async function apiRequest(path, options = {}) {
  const user = auth.currentUser;

  if (!user) throw new Error("ابتدا وارد حساب شوید.");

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

async function loadAccountData(user) {
  try {
    const data = await apiRequest("/user/profile");

    $("walletBalance").textContent = formatMoney(data.balance);
    renderOrders(data.orders || []);
    renderTransactions(data.transactions || []);
    renderAnnouncements(data.announcements || []);

  } catch (error) {
    $("walletBalance").textContent = "دریافت اطلاعات ناموفق بود";
    console.error(error);
  }
}

function renderOrders(orders) {
  const container = $("ordersList");

  if (!orders.length) {
    container.textContent = "هنوز سفارشی ثبت نکرده‌اید.";
    return;
  }

  container.innerHTML = orders.map(order => `
    <div class="service-card">
      <h3>${escapeHTML(order.serviceName || "سفارش")}</h3>
      <p>تعداد: ${Number(order.quantity || 0).toLocaleString("fa-IR")}</p>
      <p>وضعیت: ${escapeHTML(order.status || "در انتظار")}</p>
      <p>مبلغ: ${formatMoney(order.amount)}</p>
    </div>
  `).join("");
}

function renderTransactions(items) {
  const container = $("transactionsList");

  if (!items.length) {
    container.textContent = "تراکنشی وجود ندارد.";
    return;
  }

  container.innerHTML = items.map(item => `
    <div class="service-card">
      <p>${escapeHTML(item.description || "تراکنش کیف پول")}</p>
      <p>${formatMoney(item.amount)}</p>
    </div>
  `).join("");
}

function renderAnnouncements(items) {
  const container = $("announcementsList");

  if (!items.length) {
    container.textContent = "اعلانی برای نمایش وجود ندارد.";
    return;
  }

  container.innerHTML = items.map(item => `
    <div class="service-card">
      <h3>${escapeHTML(item.title || "اطلاعیه رونیک فالوور")}</h3>
      <p>${escapeHTML(item.message || "")}</p>
    </div>
  `).join("");
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

async function loadServices() {
  const container = $("servicesList");

  try {
    const data = await fetch(API_URL + "/services").then(response => {
      if (!response.ok) throw new Error("خطا در دریافت خدمات");
      return response.json();
    });

    const services = data.services || [];

    if (!services.length) {
      container.innerHTML = '<div class="empty-state">در حال حاضر خدمتی موجود نیست.</div>';
      return;
    }

    container.innerHTML = services.map(service => `
      <article class="service-card">
        <h3>${escapeHTML(service.name)}</h3>
        <p>${escapeHTML(service.description || "")}</p>
        <div class="service-price">${formatMoney(service.price)}</div>
        <p>قیمت به ازای هر ۱۰۰۰ عدد</p>
        <button class="primary-btn" onclick="startOrder('${escapeHTML(service.id)}')">
          ثبت سفارش
        </button>
      </article>
    `).join("");

  } catch (error) {
    container.innerHTML = '<div class="empty-state">دریافت خدمات با خطا مواجه شد.</div>';
  }
}

async function startOrder(serviceId) {
  if (!auth.currentUser) {
    location.href = "#login";
    showMessage("برای ثبت سفارش ابتدا وارد حساب شوید.", true);
    return;
  }

  const link = prompt("لینک پست یا صفحه موردنظر را وارد کنید:");
  if (!link) return;

  const quantity = Number(prompt("تعداد موردنظر را وارد کنید:"));

  if (!Number.isInteger(quantity) || quantity <= 0) {
    alert("تعداد واردشده معتبر نیست.");
    return;
  }

  try {
    const result = await apiRequest("/orders", {
      method: "POST",
      body: JSON.stringify({ serviceId, link, quantity })
    });

    alert(result.message || "سفارش با موفقیت ثبت شد.");
    await loadAccountData(auth.currentUser);

  } catch (error) {
    alert(error.message);
  }
}

loadServices();
