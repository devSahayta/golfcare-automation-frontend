// src/api/products.js
import api from "./apiClient";

export const fetchProducts = (params = {}) =>
  api.get("/api/products", { params });

export const fetchProductById = (id) => api.get(`/api/products/${id}`);

// up to 25 per call: { productIds, status: "draft" | "active" } — changes Shopify too
export const setProductsStatus = (productIds, status) =>
  api.post("/api/products/status", { productIds, status });

// Bulk status runs — done by the scheduler, so they survive closing the page.
// body: { targetStatus, scope: "MATCHING", filters } | { targetStatus, scope: "SELECTED", productIds }
export const ACTIVE_RUN_STATUSES = ["QUEUED", "RUNNING"];

export const startProductStatusRun = (body) =>
  api.post("/api/products/status-runs", body);

export const fetchCurrentProductStatusRun = () =>
  api.get("/api/products/status-runs/current");

export const cancelProductStatusRun = (id) =>
  api.post(`/api/products/status-runs/${id}/cancel`);

export const dismissProductStatusRun = (id) =>
  api.post(`/api/products/status-runs/${id}/dismiss`);

// live from Shopify: images, description, stock per variant, cost (staff only)
export const fetchProductShopify = (id) => api.get(`/api/products/${id}/shopify`);
