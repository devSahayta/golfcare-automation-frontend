// src/api/productImports.js
import api from "./apiClient";

export const fetchProductImportSummary = () =>
  api.get("/api/product-imports/summary");

export const fetchProductDrafts = (params = {}) =>
  api.get("/api/product-imports/drafts", { params });

export const fetchProductDraft = (id) =>
  api.get(`/api/product-imports/drafts/${id}`);

export const approveProductDraft = (id) =>
  api.post(`/api/product-imports/drafts/${id}/approve`);

export const rejectProductDraft = (id) =>
  api.post(`/api/product-imports/drafts/${id}/reject`);

// Bulk approval runs in the scheduler; these only start/watch/stop it.
export const ACTIVE_BULK_STATUSES = ["QUEUED", "RUNNING"];

// body: { scope: "ALL", imageFilter? } | { scope: "SELECTED", draftIds }
export const startBulkApproval = (body) =>
  api.post("/api/product-imports/bulk-approvals", body);

export const fetchCurrentBulkApproval = () =>
  api.get("/api/product-imports/bulk-approvals/current");

export const cancelBulkApproval = (id) =>
  api.post(`/api/product-imports/bulk-approvals/${id}/cancel`);

export const dismissBulkApproval = (id) =>
  api.post(`/api/product-imports/bulk-approvals/${id}/dismiss`);

export const fetchProductImportBatches = (params = {}) =>
  api.get("/api/product-imports/batches", { params });

export const fetchProductImportBatch = (id) =>
  api.get(`/api/product-imports/batches/${id}`);

// Puts a batch's failed items back in the scheduler's queue.
export const retryFailedImportItems = (id) =>
  api.post(`/api/product-imports/batches/${id}/retry-failed`);

// multipart: file, supplierId, rates (JSON string), defaultBrand (optional)
export const createProductImportBatch = (formData) =>
  api.post("/api/product-imports/batches", formData);
