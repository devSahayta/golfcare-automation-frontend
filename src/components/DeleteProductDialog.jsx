// src/components/DeleteProductDialog.jsx
//
// Products page — "Delete product" warning. Loads what deleting the product
// would take with it (backend GET /api/products/:id/delete-check), spells it
// out, and only deletes once staff type DELETE. Deleting removes the product
// from Shopify permanently, then from Golf Care OS.

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { fetchProductDeleteCheck, deleteProduct } from "../api/products";

export default function DeleteProductDialog({ productId, onClose, onDeleted }) {
  const [impact, setImpact] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [typed, setTyped] = useState("");
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    fetchProductDeleteCheck(productId)
      .then((res) => setImpact(res.data.data))
      .catch((err) => setLoadError(err.response?.data?.error || "Couldn't load the product."));
  }, [productId]);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && !deleting && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deleting, onClose]);

  async function confirmDelete() {
    setDeleting(true);
    try {
      await deleteProduct(productId);
      toast.success(impact.notInShopify ? `"${impact.title}" deleted.` : `"${impact.title}" deleted from Shopify.`);
      onDeleted();
    } catch (err) {
      toast.error(err.response?.data?.error || "Couldn't delete the product. Nothing was changed.");
      setDeleting(false);
    }
  }

  const points = [];
  if (impact) {
    if (impact.notInShopify) {
      points.push("This was never in Shopify (a leftover test row) — it is only removed from Golf Care OS. This can't be undone.");
    } else {
      points.push("It is removed from the Shopify store permanently — this can't be undone.");
      if (impact.status === "active") points.push("It is live on the store right now; customers won't find it any more.");
    }
    if (impact.totalInventory > 0) points.push(`Shopify shows ${impact.totalInventory} in stock.`);
    if (impact.variantCount > 1) points.push(`All ${impact.variantCount} variants are deleted with it.`);
    if (impact.supplierNames.length) points.push(`Linked to ${impact.supplierNames.join(", ")} — those supplier links are removed.`);
    if (impact.offerCount) points.push(`${impact.offerCount} offer(s) on this product are deleted too.`);
    if (impact.imageSubmissionCount) points.push(`${impact.imageSubmissionCount} supplier image submission(s) are deleted too.`);
    if (impact.pendingImportDraft) points.push("It is waiting in the import approval queue — that draft is marked rejected.");
    points.push("Past orders keep their details.");
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={() => !deleting && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-product-title"
        className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="delete-product-title" className="text-base font-semibold text-red-700">
          Delete this product?
        </h2>
        {loadError && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-600">{loadError}</p>}
        {!impact && !loadError && <div className="mt-3 h-24 animate-pulse rounded-lg bg-gray-100" />}
        {impact && (
          <>
            <p className="mt-2 text-sm font-medium text-gray-900">{impact.title}</p>
            <ul className="mt-3 space-y-1.5 text-sm text-gray-700">
              {points.map((p) => (
                <li key={p} className="flex gap-2">
                  <span className="text-red-500">•</span>
                  <span>{p}</span>
                </li>
              ))}
            </ul>
            {impact.status === "active" && !impact.notInShopify && (
              <p className="mt-3 rounded-lg bg-gold-300/20 px-3 py-2 text-xs text-gray-700">
                To only hide it from the store, use “Set as draft” instead — that can be undone.
              </p>
            )}
            <label className="mt-4 block text-sm text-gray-700">
              Type <span className="font-mono font-semibold">DELETE</span> to confirm
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoFocus
                disabled={deleting}
                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500/30"
              />
            </label>
          </>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button
            onClick={onClose}
            disabled={deleting}
            className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={confirmDelete}
            disabled={!impact || typed.trim() !== "DELETE" || deleting}
            className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
          >
            {deleting ? "Deleting…" : "Delete permanently"}
          </button>
        </div>
      </div>
    </div>
  );
}
