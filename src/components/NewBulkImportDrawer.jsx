// src/components/NewBulkImportDrawer.jsx
//
// Staff-started bulk import: pick a supplier, upload their catalog/price
// list, set Golf Care's margin/GST rates. The backend creates the same
// ProductImportBatch the WhatsApp supplier agent creates, and the
// scheduler processes it the same way — parse the file, skip products
// already in the store, research and draft the new ones into the
// Approval queue.

import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import Drawer from "./ui/Drawer";
import { fetchSuppliers } from "../api/suppliers";
import { createProductImportBatch } from "../api/productImports";

const ACCEPT = ".pdf,.xlsx,.docx";
const CATEGORY_SUGGESTIONS = [
  "Apparel",
  "Gloves",
  "Headwear",
  "Shoes",
  "Accessories",
  "Bags",
  "Balls",
  "Drivers",
  "Fairway Woods",
  "Hybrids",
  "Irons",
  "Wedges",
  "Putters",
];

const inputClass =
  "w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 focus:border-fairway-400 focus:outline-none focus:ring-1 focus:ring-fairway-400 disabled:bg-gray-50";

function emptyRule() {
  return { brand: "", category: "", marginPercent: "", gstPercent: "" };
}

function isBlank(v) {
  return v === "" || v === null || v === undefined;
}

export default function NewBulkImportDrawer({ open, onClose, onCreated }) {
  const [suppliers, setSuppliers] = useState(null);
  const [supplierId, setSupplierId] = useState("");
  const [file, setFile] = useState(null);
  const [defaultRate, setDefaultRate] = useState({ marginPercent: "", gstPercent: "" });
  const [rules, setRules] = useState([]);
  const [defaultBrand, setDefaultBrand] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open || suppliers) return;
    fetchSuppliers({ isActive: "true", limit: 200 })
      .then((res) => {
        const items = (res.data.items || []).slice().sort((a, b) => a.name.localeCompare(b.name));
        setSuppliers(items);
      })
      .catch(() => setSuppliers([]));
  }, [open, suppliers]);

  const supplier = useMemo(() => (suppliers || []).find((s) => s.id === supplierId) || null, [suppliers, supplierId]);
  const brands = useMemo(() => (supplier?.brands || []).slice().sort((a, b) => a.localeCompare(b)), [supplier]);

  function reset() {
    setSupplierId("");
    setFile(null);
    setDefaultRate({ marginPercent: "", gstPercent: "" });
    setRules([]);
    setDefaultBrand("");
    setError(null);
  }

  function close() {
    if (submitting) return;
    reset();
    onClose();
  }

  function updateRule(i, field, value) {
    setRules((prev) => prev.map((r, idx) => (idx === i ? { ...r, [field]: value } : r)));
  }

  // Builds the rateRules array the scheduler's resolveRate() reads. The
  // default row (no brand, no category) is optional: without it, anything
  // that matches no specific rule is held back as "Needs margin/GST".
  function buildRates() {
    const out = [];
    const hasDefault = !isBlank(defaultRate.marginPercent) || !isBlank(defaultRate.gstPercent);
    if (hasDefault) {
      if (isBlank(defaultRate.marginPercent) || isBlank(defaultRate.gstPercent)) {
        return { error: "Fill in both margin and GST for the default rate, or leave both empty." };
      }
      out.push({ marginPercent: Number(defaultRate.marginPercent), gstPercent: Number(defaultRate.gstPercent) });
    }
    for (const r of rules) {
      const empty = !r.brand && !r.category.trim() && isBlank(r.marginPercent) && isBlank(r.gstPercent);
      if (empty) continue;
      if (!r.brand && !r.category.trim()) {
        return { error: "Each extra rate needs a brand or a category (or both)." };
      }
      if (isBlank(r.marginPercent) || isBlank(r.gstPercent)) {
        const label = [r.brand, r.category.trim()].filter(Boolean).join(" / ");
        return { error: `Fill in margin and GST for ${label}.` };
      }
      out.push({
        ...(r.brand && { brand: r.brand }),
        ...(r.category.trim() && { category: r.category.trim() }),
        marginPercent: Number(r.marginPercent),
        gstPercent: Number(r.gstPercent),
      });
    }
    if (out.length === 0) return { error: "Add a default rate, or at least one rate for a brand or category." };
    return { rates: out };
  }

  async function submit(e) {
    e.preventDefault();
    setError(null);
    if (!supplierId) return setError("Choose a supplier.");
    if (!file) return setError("Attach the supplier's catalog or price list.");
    const { rates, error: rateError } = buildRates();
    if (rateError) return setError(rateError);

    const fd = new FormData();
    fd.append("file", file);
    fd.append("supplierId", supplierId);
    fd.append("rates", JSON.stringify(rates));
    if (defaultBrand) fd.append("defaultBrand", defaultBrand);

    setSubmitting(true);
    try {
      const res = await createProductImportBatch(fd);
      toast.success(`Import started for ${supplier?.name || "supplier"}. Progress shows under Import batches.`);
      reset();
      onCreated(res.data.data);
    } catch (err) {
      setError(err.response?.data?.error || "Couldn't start the import. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const noBrands = supplier && brands.length === 0;

  return (
    <Drawer
      open={open}
      onClose={close}
      title="New bulk import"
      subtitle="Add a supplier's catalog or price list to the store"
    >
      <form onSubmit={submit} className="space-y-6">
        <div>
          <label className="mb-1 block text-xs font-medium text-gray-500">Supplier</label>
          <select
            value={supplierId}
            onChange={(e) => {
              setSupplierId(e.target.value);
              setRules((prev) => prev.map((r) => ({ ...r, brand: "" })));
              setDefaultBrand("");
            }}
            disabled={submitting || !suppliers}
            className={inputClass}
          >
            <option value="">{suppliers ? "Choose a supplier…" : "Loading suppliers…"}</option>
            {(suppliers || []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.brands?.length || 0} brands)
              </option>
            ))}
          </select>
          {supplier && !noBrands && (
            <p className="mt-1.5 text-xs text-gray-400">
              Brands: {brands.join(", ")}. Products of any other brand are held back for review.
            </p>
          )}
          {noBrands && (
            <p className="mt-1.5 rounded-lg bg-gold-300/20 p-2 text-xs text-gold-600">
              This supplier has no brands assigned. Assign their brands on the Suppliers page first.
            </p>
          )}
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-gray-500">Catalog or price list</label>
          <input
            type="file"
            accept={ACCEPT}
            disabled={submitting}
            onChange={(e) => setFile(e.target.files?.[0] || null)}
            className="block w-full text-sm text-gray-600 file:mr-3 file:rounded-lg file:border-0 file:bg-fairway-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-fairway-800 hover:file:bg-fairway-100"
          />
          <p className="mt-1.5 text-xs text-gray-400">
            PDF, Excel (.xlsx) or Word (.docx), up to 25MB. For Excel, the first sheet is read and its first row should be
            the column headings.
          </p>
        </div>

        <div>
          <p className="mb-1 text-xs font-medium text-gray-500">Margin and GST</p>
          <div className="rounded-lg border border-gray-100 p-3">
            <p className="mb-2 text-xs text-gray-500">Default — everything not matched by a rate below</p>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min="0"
                max="95"
                step="0.1"
                placeholder="Margin %"
                value={defaultRate.marginPercent}
                disabled={submitting}
                onChange={(e) => setDefaultRate((d) => ({ ...d, marginPercent: e.target.value }))}
                className={inputClass}
              />
              <input
                type="number"
                min="0"
                max="28"
                step="0.1"
                placeholder="GST %"
                value={defaultRate.gstPercent}
                disabled={submitting}
                onChange={(e) => setDefaultRate((d) => ({ ...d, gstPercent: e.target.value }))}
                className={inputClass}
              />
            </div>
          </div>

          {rules.map((r, i) => (
            <div key={i} className="mt-2 rounded-lg border border-gray-100 p-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs text-gray-500">Rate for a brand and/or category</p>
                <button
                  type="button"
                  onClick={() => setRules((prev) => prev.filter((_, idx) => idx !== i))}
                  disabled={submitting}
                  className="text-xs text-gray-400 hover:text-red-600"
                >
                  Remove
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={r.brand}
                  disabled={submitting || !supplier}
                  onChange={(e) => updateRule(i, "brand", e.target.value)}
                  className={inputClass}
                >
                  <option value="">Any brand</option>
                  {brands.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
                <input
                  list="bulk-import-categories"
                  placeholder="Any category"
                  value={r.category}
                  disabled={submitting}
                  onChange={(e) => updateRule(i, "category", e.target.value)}
                  className={inputClass}
                />
                <input
                  type="number"
                  min="0"
                  max="95"
                  step="0.1"
                  placeholder="Margin %"
                  value={r.marginPercent}
                  disabled={submitting}
                  onChange={(e) => updateRule(i, "marginPercent", e.target.value)}
                  className={inputClass}
                />
                <input
                  type="number"
                  min="0"
                  max="28"
                  step="0.1"
                  placeholder="GST %"
                  value={r.gstPercent}
                  disabled={submitting}
                  onChange={(e) => updateRule(i, "gstPercent", e.target.value)}
                  className={inputClass}
                />
              </div>
            </div>
          ))}
          <datalist id="bulk-import-categories">
            {CATEGORY_SUGGESTIONS.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>

          <button
            type="button"
            onClick={() => setRules((prev) => [...prev, emptyRule()])}
            disabled={submitting}
            className="mt-2 text-sm font-medium text-fairway-700 hover:text-fairway-900 disabled:opacity-50"
          >
            + Add a rate for a brand or category
          </button>
          <p className="mt-1.5 text-xs text-gray-400">
            Categories are matched against the section headings in the file (e.g. Apparel, Gloves, Headwear). The most
            specific rate wins. Products that match no rate are held back as “Needs margin/GST”.
          </p>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-gray-500">Whole file is one brand (optional)</label>
          <select
            value={defaultBrand}
            disabled={submitting || !supplier}
            onChange={(e) => setDefaultBrand(e.target.value)}
            className={inputClass}
          >
            <option value="">No — the file names the brands</option>
            {brands.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-xs text-gray-400">
            Only used for products where the file itself doesn't say the brand.
          </p>
        </div>

        <p className="rounded-lg bg-blue-50 p-3 text-xs text-blue-700">
          Products already in the store, or already waiting for approval, are skipped. Each new product is researched
          online (about ₹1–2 each) and lands in the Approval queue — nothing goes live until it's approved. A large file
          can take a few hours. The supplier is not messaged.
        </p>

        {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-600">{error}</p>}

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={close}
            disabled={submitting}
            className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || noBrands}
            className="rounded-lg bg-fairway-700 px-4 py-2 text-sm font-medium text-white hover:bg-fairway-800 disabled:opacity-50"
          >
            {submitting ? "Uploading…" : "Start import"}
          </button>
        </div>
      </form>
    </Drawer>
  );
}
