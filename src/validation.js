"use strict";

function validateOrderInput(body) {
  const input = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const errors = {};

  const customerName =
    typeof input.customerName === "string" ? input.customerName.trim() : "";
  const itemName = typeof input.itemName === "string" ? input.itemName.trim() : "";

  const rawQuantity = input.quantity;
  const parsedQuantity =
    rawQuantity === "" || rawQuantity === null || rawQuantity === undefined
      ? NaN
      : Number(rawQuantity);

  if (!customerName) {
    errors.customerName = "Enter the customer name.";
  } else if (customerName.length > 100) {
    errors.customerName = "Customer name must be 100 characters or fewer.";
  }

  if (!itemName) {
    errors.itemName = "Enter the item name.";
  } else if (itemName.length > 120) {
    errors.itemName = "Item name must be 120 characters or fewer.";
  }

  if (!Number.isInteger(parsedQuantity) || parsedQuantity < 1 || parsedQuantity > 10000) {
    errors.quantity = "Enter a whole number between 1 and 10,000.";
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors, value: null };
  }

  return {
    valid: true,
    errors: {},
    value: {
      customerName,
      itemName,
      quantity: parsedQuantity,
    },
  };
}

function parseOrderIdPayload(body) {
  let payload = body;

  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload);
    } catch {
      return { valid: false, orderId: null };
    }
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { valid: false, orderId: null };
  }

  const rawId = payload.orderId ?? payload.id;
  if (rawId === undefined || rawId === null || rawId === "") {
    return { valid: false, orderId: null };
  }

  const numericId = Number(rawId);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    return { valid: false, orderId: null };
  }

  return { valid: true, orderId: numericId };
}

module.exports = { validateOrderInput, parseOrderIdPayload };
