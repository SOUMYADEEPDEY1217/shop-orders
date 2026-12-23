(function () {
  "use strict";

  const AUTO_REFRESH_MS = 4000;
  const THEME_STORAGE_KEY = "shop-orders-theme";

  const form = document.getElementById("order-form");
  const submitBtn = document.getElementById("submit-btn");
  const refreshBtn = document.getElementById("refresh-btn");
  const themeToggle = document.getElementById("theme-toggle");
  const themeIcon = document.getElementById("theme-icon");
  const themeLabel = document.getElementById("theme-label");
  const syncText = document.getElementById("sync-text");

  const formErrorCount = document.getElementById("form-error-count");
  const formBanner = document.getElementById("form-banner");
  const ordersBanner = document.getElementById("orders-banner");
  const ordersBody = document.getElementById("orders-tbody");
  const orderCount = document.getElementById("order-count");

  const statTotal = document.getElementById("stat-total");
  const statPending = document.getElementById("stat-pending");
  const statProcessed = document.getElementById("stat-processed");

  const searchInput = document.getElementById("search-input");
  const statusFilter = document.getElementById("status-filter");

  const fields = {
    customerName: document.getElementById("customerName"),
    itemName: document.getElementById("itemName"),
    quantity: document.getElementById("quantity"),
  };

  let allOrders = [];
  let submittedOnce = false;
  let isFetching = false;
  let hasLoadedOnce = false;
  let lastRenderKey = "";

  /* Theme */
  function getPreferredTheme() {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "light" || saved === "dark") return saved;
    } catch {
      // Ignore storage restrictions
    }
    return window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }

  function applyTheme(theme) {
    const isDark = theme === "dark";
    document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
    themeToggle.setAttribute("aria-pressed", String(isDark));
    themeIcon.textContent = isDark ? "☀" : "☾";
    themeLabel.textContent = isDark ? "Light" : "Dark";
  }

  applyTheme(getPreferredTheme());

  themeToggle.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme");
    const next = current === "dark" ? "light" : "dark";
    applyTheme(next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage restrictions
    }
  });

  /* Validation */
  function validateField(name, rawValue) {
    if (name === "customerName") {
      const value = rawValue.trim();
      if (!value) return "Enter the customer name.";
      if (value.length > 100) return "Customer name must be 100 characters or fewer.";
      return "";
    }
    if (name === "itemName") {
      const value = rawValue.trim();
      if (!value) return "Enter the item name.";
      if (value.length > 120) return "Item name must be 120 characters or fewer.";
      return "";
    }
    if (name === "quantity") {
      const trimmed = rawValue.trim();
      const num = trimmed === "" ? NaN : Number(trimmed);
      if (!Number.isInteger(num) || num < 1 || num > 10000) {
        return "Enter a whole number between 1 and 10,000.";
      }
      return "";
    }
    return "";
  }

  function showFieldError(name, message) {
    const input = fields[name];
    const errorEl = document.getElementById(`${name}-error`);
    if (!input || !errorEl) return;

    if (message) {
      input.setAttribute("aria-invalid", "true");
      errorEl.textContent = message;
    } else {
      input.removeAttribute("aria-invalid");
      errorEl.textContent = "";
    }
  }

  function updateErrorSummary(errors) {
    const count = Object.values(errors).filter(Boolean).length;
    formErrorCount.textContent =
      count === 0 ? "" : count === 1 ? "1 field to fix" : `${count} fields to fix`;
  }

  function validateAll() {
    const errors = {
      customerName: validateField("customerName", fields.customerName.value),
      itemName: validateField("itemName", fields.itemName.value),
      quantity: validateField("quantity", fields.quantity.value),
    };
    Object.entries(errors).forEach(([name, msg]) => showFieldError(name, msg));
    updateErrorSummary(errors);
    return errors;
  }

  function showBanner(el, type, message) {
    el.className = `banner banner-${type}`;
    el.textContent = message;
    el.hidden = false;
  }

  function hideBanner(el) {
    el.hidden = true;
    el.textContent = "";
  }

  /* Safe DOM helpers (no innerHTML) */
  function createStateRow(message, showSpinner) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 6;
    cell.className = "state-cell";

    const box = document.createElement("div");
    box.className = "state-box";

    if (showSpinner) {
      const spinner = document.createElement("span");
      spinner.className = "spinner";
      spinner.setAttribute("aria-hidden", "true");
      box.appendChild(spinner);
    }

    const label = document.createElement("span");
    label.textContent = message;
    box.appendChild(label);

    cell.appendChild(box);
    row.appendChild(cell);
    return row;
  }

  function formatDate(value) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function updateSummary(orders) {
    let pending = 0;
    let processed = 0;
    orders.forEach((order) => {
      if (order.status === "processed") processed += 1;
      else pending += 1;
    });

    statTotal.textContent = String(orders.length);
    statPending.textContent = String(pending);
    statProcessed.textContent = String(processed);
  }

  function getFilteredOrders() {
    const query = searchInput.value.trim().toLowerCase();
    const filter = statusFilter.value;

    return allOrders.filter((order) => {
      if (filter !== "all" && order.status !== filter) {
        return false;
      }
      if (!query) return true;

      const idText = String(order.id);
      const customer = String(order.customerName || "").toLowerCase();
      const item = String(order.itemName || "").toLowerCase();
      return idText.includes(query) || customer.includes(query) || item.includes(query);
    });
  }

  function renderOrders(force) {
    const filtered = getFilteredOrders();
    const renderKey = JSON.stringify({
      q: searchInput.value.trim().toLowerCase(),
      f: statusFilter.value,
      rows: filtered.map((o) => [o.id, o.customerName, o.itemName, o.quantity, o.status, o.createdAt]),
    });

    updateSummary(allOrders);

    if (allOrders.length === 0) {
      orderCount.textContent = "0 orders";
    } else if (filtered.length === allOrders.length) {
      orderCount.textContent =
        allOrders.length === 1 ? "1 order" : `${allOrders.length} orders`;
    } else {
      orderCount.textContent = `Showing ${filtered.length} of ${allOrders.length} orders`;
    }

    if (!force && renderKey === lastRenderKey) {
      return;
    }
    lastRenderKey = renderKey;

    if (!hasLoadedOnce) {
      ordersBody.replaceChildren(createStateRow("Loading orders…", true));
      return;
    }

    if (allOrders.length === 0) {
      ordersBody.replaceChildren(
        createStateRow("No orders yet. Add your first order using the form.", false)
      );
      return;
    }

    if (filtered.length === 0) {
      ordersBody.replaceChildren(
        createStateRow("No orders match your search or status filter.", false)
      );
      return;
    }

    const fragment = document.createDocumentFragment();
    filtered.forEach((order) => {
      const row = document.createElement("tr");

      const idCell = document.createElement("td");
      idCell.className = "tabular cell-muted";
      idCell.textContent = `#${order.id}`;

      const customerCell = document.createElement("td");
      customerCell.className = "cell-strong";
      customerCell.textContent = String(order.customerName || "");

      const itemCell = document.createElement("td");
      itemCell.textContent = String(order.itemName || "");

      const qtyCell = document.createElement("td");
      qtyCell.className = "tabular";
      qtyCell.textContent = String(order.quantity ?? "");

      const statusCell = document.createElement("td");
      const badge = document.createElement("span");
      const status = order.status === "processed" ? "processed" : "pending";
      badge.className = `status-badge status-${status}`;
      const dot = document.createElement("span");
      dot.className = "status-dot";
      dot.setAttribute("aria-hidden", "true");
      const statusText = document.createElement("span");
      statusText.textContent = status;
      badge.append(dot, statusText);
      statusCell.appendChild(badge);

      const createdCell = document.createElement("td");
      createdCell.className = "cell-muted tabular";
      createdCell.textContent = formatDate(order.createdAt);

      row.append(idCell, customerCell, itemCell, qtyCell, statusCell, createdCell);
      fragment.appendChild(row);
    });

    ordersBody.replaceChildren(fragment);
  }

  function isUserTyping() {
    const active = document.activeElement;
    return (
      active === fields.customerName ||
      active === fields.itemName ||
      active === fields.quantity ||
      active === searchInput
    );
  }

  function updateSyncTimestamp() {
    const now = new Date().toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    syncText.textContent = `Updated ${now}`;
  }

  async function loadOrders(options = {}) {
    const silent = Boolean(options.silent);
    if (isFetching) return;
    if (silent && document.hidden) return;

    isFetching = true;
    if (!silent) {
      refreshBtn.disabled = true;
      hideBanner(ordersBanner);
    }

    try {
      const res = await fetch("/api/orders", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Unable to load orders.");
      }

      hasLoadedOnce = true;
      allOrders = Array.isArray(data.orders) ? data.orders : [];
      hideBanner(ordersBanner);
      renderOrders(false);
      updateSyncTimestamp();
    } catch (err) {
      hasLoadedOnce = true;
      if (!silent) {
        showBanner(ordersBanner, "error", err.message || "Unable to load orders.");
      } else {
        syncText.textContent = "Sync paused (retrying)";
      }
      if (allOrders.length === 0) {
        ordersBody.replaceChildren(
          createStateRow("Could not load orders. Try refreshing.", false)
        );
      }
    } finally {
      isFetching = false;
      if (!silent) {
        refreshBtn.disabled = false;
      }
    }
  }

  /* Events */
  Object.entries(fields).forEach(([name, input]) => {
    input.addEventListener("input", () => {
      if (!submittedOnce) return;
      const msg = validateField(name, input.value);
      showFieldError(name, msg);
      updateErrorSummary({
        customerName: validateField("customerName", fields.customerName.value),
        itemName: validateField("itemName", fields.itemName.value),
        quantity: validateField("quantity", fields.quantity.value),
      });
    });
  });

  searchInput.addEventListener("input", () => renderOrders(true));
  statusFilter.addEventListener("change", () => renderOrders(true));
  refreshBtn.addEventListener("click", () => loadOrders({ silent: false }));

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submittedOnce = true;
    hideBanner(formBanner);

    const errors = validateAll();
    const firstInvalid = ["customerName", "itemName", "quantity"].find((k) => errors[k]);
    if (firstInvalid) {
      fields[firstInvalid].focus();
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Saving order…";

    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: fields.customerName.value.trim(),
          itemName: fields.itemName.value.trim(),
          quantity: Number(fields.quantity.value),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        if (data.errors && typeof data.errors === "object") {
          Object.entries(data.errors).forEach(([k, msg]) => showFieldError(k, msg));
          updateErrorSummary(data.errors);
        }
        showBanner(formBanner, "error", data.error || "Unable to place order.");
        return;
      }

      form.reset();
      submittedOnce = false;
      updateErrorSummary({});
      Object.keys(fields).forEach((k) => showFieldError(k, ""));

      if (data.queued === false) {
        showBanner(
          formBanner,
          "warning",
          data.warning || `Order #${data.order.id} saved as pending, but queueing failed.`
        );
      } else {
        showBanner(
          formBanner,
          "success",
          `Order #${data.order.id} saved as pending and queued for processing.`
        );
      }

      await loadOrders({ silent: true });
    } catch {
      showBanner(formBanner, "error", "Network error while placing order. Please try again.");
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Place order";
    }
  });

  // Auto-refresh every 4 seconds without disturbing typing or form focus.
  window.setInterval(() => {
    if (isUserTyping() && searchInput === document.activeElement) {
      // Still refresh orders data silently without touching search input focus.
      loadOrders({ silent: true });
      return;
    }
    if (submitBtn.disabled) return;
    loadOrders({ silent: true });
  }, AUTO_REFRESH_MS);

  loadOrders({ silent: false });
})();
