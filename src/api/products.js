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

// Edit a product's description and images — changes Shopify, then our copy.
export const updateProductDescription = (id, descriptionHtml) =>
  api.put(`/api/products/${id}/description`, { descriptionHtml });

export const uploadProductImage = (id, file, alt) => {
  const form = new FormData();
  form.append("file", file);
  if (alt) form.append("alt", alt);
  return api.post(`/api/products/${id}/images`, form);
};

// body: { position?, alt? } — position 1 makes it the main image
export const updateProductImage = (id, imageId, body) =>
  api.put(`/api/products/${id}/images/${imageId}`, body);

export const deleteProductImage = (id, imageId) =>
  api.delete(`/api/products/${id}/images/${imageId}`);

// Delete — what it would take with it (for the warning), then the delete
// itself: permanent, in Shopify too.
export const fetchProductDeleteCheck = (id) => api.get(`/api/products/${id}/delete-check`);

export const deleteProduct = (id) => api.delete(`/api/products/${id}`, { data: { confirm: "DELETE" } });
