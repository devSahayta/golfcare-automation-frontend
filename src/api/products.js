// src/api/products.js
import api from "./apiClient";

export const fetchProducts = (params = {}) =>
  api.get("/api/products", { params });

export const fetchProductById = (id) => api.get(`/api/products/${id}`);

// ids of every product matching the same filters as fetchProducts (bulk actions)
export const fetchMatchingProductIds = (params = {}) =>
  api.get("/api/products/ids", { params });

// up to 25 per call: { productIds, status: "draft" | "active" } — changes Shopify too
export const setProductsStatus = (productIds, status) =>
  api.post("/api/products/status", { productIds, status });

// live from Shopify: images, description, stock per variant, cost (staff only)
export const fetchProductShopify = (id) => api.get(`/api/products/${id}/shopify`);
