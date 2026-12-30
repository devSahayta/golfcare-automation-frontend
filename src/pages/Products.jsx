// src/pages/Products.jsx
//
// Catalog browse + bulk status. Filters: status, when the product was
// added to Shopify (Product.shopifyCreatedAt), and supplier — including
// "No real supplier" (linked to nobody, or only to suppliers marked as
// placeholders on the Suppliers page). Selected products, or every
// product matching the filters, can be set to draft/active; that changes
// Shopify too. Up to 25 hand-picked products change straight away; anything
// bigger, and every "all matching" change, is a run the scheduler does
// (ProductStatusRun) — it carries on if this page is closed, and its
// progress shows here for every staff member until someone closes it.
import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import {
  fetchProducts,
  fetchProductById,
  fetchProductShopify,
  setProductsStatus,
  ACTIVE_RUN_STATUSES,
  startProductStatusRun,
  fetchCurrentProductStatusRun,
  cancelProductStatusRun,
  dismissProductStatusRun,
} from "../api/products";
import { fetchSuppliers } from "../api/suppliers";
import PageHeader from "../components/ui/PageHeader";
import DataTable from "../components/ui/DataTable";
import Pagination from "../components/ui/Pagination";
import Badge from "../components/ui/Badge";
import Drawer from "../components/ui/Drawer";
import { ImageManager, DescriptionEditor } from "../components/ProductContentEditors";
import DeleteProductDialog from "../components/DeleteProductDialog";
import { formatDate } from "../lib/format";

// Page size — staff pick it, remembered in this browser. 200 is the backend maximum.
const PAGE_SIZES = [10, 20, 50, 100, 200];
const PAGE_SIZE_KEY = "products.pageSize";
function initialPageSize() {
  const saved = Number(localStorage.getItem(PAGE_SIZE_KEY));
  return PAGE_SIZES.includes(saved) ? saved : 20;
}
const INSTANT_MAX = 25; // POST /api/products/status maximum; bigger selections become a run
const RUN_POLL_MS = 3000;
const RUN_LIST_REFRESH_MS = 15000; // reload the table this often while a run changes products
const RUN_PACE_SECONDS = 1.3; // roughly how long the scheduler takes per product

const AVAIL_VARIANT = {
  IN_STOCK: "positive",
  ON_ORDER: "warning",
  OUT_OF_STOCK: "danger",
  DISCONTINUED: "neutral",
  UNKNOWN: "neutral",
};

const STATUS_VARIANT = { active: "positive", draft: "warning", archived: "neutral" };

const ADDED_OPTIONS = [
  { value: "", label: "Added: any time" },
  { value: "30", label: "Added in last 30 days" },
  { value: "60", label: "Added in last 60 days" },
  { value: "120", label: "Added in last 120 days" },
  { value: "older60", label: "Added over 60 days ago" },
  { value: "older120", label: "Added over 120 days ago" },
];

const CONTENT_OPTIONS = [
  { value: "", label: "Image & description: any" },
  { value: "no_image", label: "No image" },
  { value: "no_description", label: "No description" },
  { value: "none", label: "No image and no description" },
  { value: "both", label: "Has image and description" },
];

const STOCK_OPTIONS = [
  { value: "", label: "Stock: any" },
  { value: "in_stock", label: "In stock" },
  { value: "out_of_stock", label: "Out of stock" },
  { value: "not_tracked", label: "Stock not tracked" },
];

const SORT_OPTIONS = [
  { value: "", label: "Sort: recently synced" },
  { value: "added_desc", label: "Sort: newest added" },
  { value: "added_asc", label: "Sort: oldest added" },
  { value: "stock_desc", label: "Sort: most stock" },
  { value: "stock_asc", label: "Sort: least stock" },
];

function StockCell({ qty }) {
  if (qty === null || qty === undefined) return <span className="text-xs text-gray-400">Not tracked</span>;
  if (qty <= 0) return <span className="font-medium text-red-600">{qty === 0 ? "Out of stock" : qty}</span>;
  return <span className="font-medium text-gray-900">{qty}</span>;
}

const SELECT_CLASS =
  "rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700 focus:border-fairway-400 focus:outline-none focus:ring-1 focus:ring-fairway-400";

function formatCurrency(value) {
  if (value === null || value === undefined) return "—";
  return `₹${Number(value).toLocaleString("en-IN")}`;
}

function SupplierCell({ suppliers }) {
  if (!suppliers || suppliers.length === 0) return <span className="text-xs text-gray-400">None</span>;
  const real = suppliers.filter((s) => !s.isPlaceholder);
  return (
    <span className="flex flex-wrap gap-1">
      {real.map((s) => (
        <span key={s.id} className="text-gray-700">
          {s.name}
        </span>
      ))}
      {suppliers
        .filter((s) => s.isPlaceholder)
        .map((s) => (
          <span key={s.id} className="text-xs text-gray-400" title="Placeholder supplier">
            {s.name}
          </span>
        ))}
    </span>
  );
}

function StatusRunCard({ run, onStop, onClose }) {
  const active = ACTIVE_RUN_STATUSES.includes(run.status);
  const pct = run.totalCount ? Math.round((run.processedCount / run.totalCount) * 100) : 0;
  const label = run.targetStatus === "draft" ? "draft" : "active";
  const left = run.totalCount - run.processedCount;
  const minutesLeft = Math.max(1, Math.round((left * RUN_PACE_SECONDS) / 60));
  let heading;
  if (run.status === "QUEUED") heading = `Waiting to set ${run.totalCount} product(s) to ${label}`;
  else if (run.status === "RUNNING") heading = `Setting ${run.totalCount} product(s) to ${label}`;
  else if (run.status === "CANCELLED") heading = `Stopped: setting products to ${label}`;
  else if (run.status === "FAILED") heading = `Failed: setting products to ${label}`;
  else heading = `Set ${run.changedCount} product(s) to ${label}`;
  return (
    <div className="mb-4 rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-gray-900">
          {heading}
          <span className="ml-2 font-normal text-gray-500">
            · {run.scope === "MATCHING" ? "all matching" : "selected"} · started by {run.requestedBy}
          </span>
        </p>
        {active ? (
          run.cancelRequested ? (
            <span className="text-xs text-gray-500">Stopping…</span>
          ) : (
            <button onClick={onStop} className="text-xs text-gray-500 hover:text-gray-800">
              Stop
            </button>
          )
        ) : (
          <button onClick={onClose} className="text-xs text-gray-500 hover:text-gray-800">
            Close
          </button>
        )}
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-gray-100">
        <div className="h-full bg-fairway-600 transition-all" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-2 text-xs text-gray-500">
        {run.processedCount} / {run.totalCount} done · <span className="text-fairway-700">{run.changedCount} changed</span> ·{" "}
        <span className={run.skippedCount ? "text-gold-600" : ""}>{run.skippedCount} skipped</span> ·{" "}
        <span className={run.failedCount ? "text-red-600" : ""}>{run.failedCount} failed</span>
        {run.status === "RUNNING" && ` · about ${minutesLeft} min left`}
      </p>
      {active && (
        <p className="mt-1 text-xs text-gray-500">
          {run.status === "QUEUED"
            ? "Starts within a few seconds — or once a bulk draft approval that's running has finished."
            : "Runs on the server — you can close this page or keep working."}
        </p>
      )}
      {(run.alreadyCount > 0 || run.pendingDraftCount > 0) && (
        <p className="mt-1 text-xs text-gray-500">
          Left out from the start:
          {run.alreadyCount > 0 && ` ${run.alreadyCount} already ${label}`}
          {run.alreadyCount > 0 && run.pendingDraftCount > 0 && ","}
          {run.pendingDraftCount > 0 && ` ${run.pendingDraftCount} waiting in the approval queue (approve them there)`}.
        </p>
      )}
      {run.skippedCount > 0 && (
        <p className="mt-1 text-xs text-gold-600">
          Skipped: changed by someone else meanwhile, deleted, or waiting in the approval queue.
        </p>
      )}
      {active && run.lastError && <p className="mt-1 text-xs text-gold-600">Retrying after an error: {run.lastError}</p>}
      {run.failures.length > 0 && (
        <ul className="mt-2 max-h-32 space-y-0.5 overflow-y-auto text-xs text-red-600">
          {run.failures.slice(0, 50).map((f) => (
            <li key={f.productId}>
              {f.title || f.productId}: {f.error}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ProductShopifyPanel({ shop, localVariants, product, onImages, onDescription }) {
  const availByShopifyId = new Map(localVariants.map((v) => [v.shopifyVariantId, v.AvailabilityState?.status]));
  const single = !shop.hasVariants ? shop.variants[0] : null;
  const qty = (q) => (q === null || q === undefined ? <span className="text-gray-400">Not tracked</span> : q);
  const money = (v) => (v === null || v === undefined ? <span className="text-gray-400">—</span> : formatCurrency(v));
  return (
    <>
      <ImageManager productId={product.id} productTitle={product.title} images={shop.images} onChange={onImages} />

      {single ? (
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-lg border border-gray-100 p-3">
            <p className="text-xs text-gray-400">Stock</p>
            <p className="mt-1 text-sm font-medium text-gray-900">{qty(single.inventoryQuantity)}</p>
          </div>
          <div className="rounded-lg border border-gray-100 p-3">
            <p className="text-xs text-gray-400">Cost price</p>
            <p className="mt-1 text-sm font-medium text-gray-900">{money(single.cost ?? single.supplierCost)}</p>
            {single.cost === null && single.supplierCost !== null && (
              <p className="text-xs text-gray-400">supplier cost ({single.supplierName})</p>
            )}
          </div>
        </div>
      ) : (
        <div>
          <h3 className="mb-2 text-sm font-medium text-gray-700">
            Variants ({shop.variants.length})
            {shop.totalInventory !== null && <span className="ml-2 font-normal text-gray-500">· {shop.totalInventory} in stock in total</span>}
          </h3>
          <div className="overflow-x-auto rounded-lg border border-gray-100">
            <table className="w-full text-left text-sm">
              <thead className="bg-gray-50 text-xs text-gray-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Variant</th>
                  <th className="px-3 py-2 text-right font-medium">Stock</th>
                  <th className="px-3 py-2 text-right font-medium">Price</th>
                  <th className="px-3 py-2 text-right font-medium">Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {shop.variants.map((v) => (
                  <tr key={v.id}>
                    <td className="px-3 py-2">
                      <p className="text-gray-900">{v.title}</p>
                      <p className="text-xs text-gray-400">
                        {v.sku ? `SKU ${v.sku}` : "No SKU"}
                        {availByShopifyId.get(v.id) && (
                          <Badge className="ml-1" variant={AVAIL_VARIANT[availByShopifyId.get(v.id)] || "neutral"}>
                            {availByShopifyId.get(v.id)}
                          </Badge>
                        )}
                      </p>
                    </td>
                    <td className="px-3 py-2 text-right text-gray-900">{qty(v.inventoryQuantity)}</td>
                    <td className="px-3 py-2 text-right text-gray-600">{formatCurrency(v.price)}</td>
                    <td className="px-3 py-2 text-right text-gray-600" title={v.cost === null && v.supplierCost !== null ? `supplier cost (${v.supplierName})` : undefined}>
                      {money(v.cost ?? v.supplierCost)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <DescriptionEditor productId={product.id} descriptionHtml={shop.descriptionHtml} onSaved={onDescription} />

      <a href={shop.adminUrl} target="_blank" rel="noreferrer" className="inline-block text-xs text-fairway-700 hover:underline">
        Open in Shopify admin ↗
      </a>
    </>
  );
}

export default function Products() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [added, setAdded] = useState("");
  const [supplier, setSupplier] = useState("");
  const [content, setContent] = useState("");
  const [stock, setStock] = useState("");
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [sort, setSort] = useState("");
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);
  const [suppliers, setSuppliers] = useState([]);

  const [selected, setSelected] = useState(() => new Map()); // id -> title
  // The bulk status run (from the server) — going, or finished and not closed yet.
  const [run, setRun] = useState(null);
  const [starting, setStarting] = useState(false);
  const lastRunRef = useRef({ id: null, status: null, processed: 0, refreshedAt: 0 });

  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [shop, setShop] = useState({ loading: false, data: null, error: null });
  const [deletingId, setDeletingId] = useState(null); // product whose delete warning is open

  const debounceRef = useRef(null);
  const running = Boolean(run && ACTIVE_RUN_STATUSES.includes(run.status));

  const filters = {
    search: search || undefined,
    status: status || undefined,
    added: added || undefined,
    supplier: supplier || undefined,
    content: content || undefined,
    stock: stock || undefined,
  };
  const hasFilters = Boolean(search || status || added || supplier || content || stock);

  useEffect(() => {
    fetchSuppliers({ limit: 100 })
      .then((res) => setSuppliers(res.data.items || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetchProducts({ ...filters, sort: sort || undefined, limit: pageSize, offset })
      .then((res) => {
        setItems(res.data.items);
        setTotal(res.data.total);
      })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, status, added, supplier, content, stock, sort, pageSize, offset, refreshTick]);

  // Takes in a freshly fetched run: reloads the table every so often while
  // it changes products and once more when it finishes, and says when it's done.
  function applyRun(next) {
    const now = Date.now();
    const prev = lastRunRef.current;
    const same = next && prev.id === next.id;
    const justFinished = same && ACTIVE_RUN_STATUSES.includes(prev.status) && !ACTIVE_RUN_STATUSES.includes(next.status);
    const progressed = same && next.processedCount !== prev.processed;
    let refreshedAt = same ? prev.refreshedAt : now;
    if (justFinished || (progressed && now - refreshedAt >= RUN_LIST_REFRESH_MS)) {
      setRefreshTick((t) => t + 1);
      refreshedAt = now;
    }
    if (justFinished) {
      const label = next.targetStatus;
      if (next.status === "DONE" && next.failedCount === 0) toast.success(`${next.changedCount} product(s) set to ${label}.`);
      else if (next.status === "DONE") toast.error(`Finished with ${next.failedCount} product(s) that couldn't be changed — see the list above the table.`);
      else if (next.status === "CANCELLED") toast(`Stopped after ${next.changedCount} product(s) set to ${label}.`);
    }
    lastRunRef.current = next
      ? { id: next.id, status: next.status, processed: next.processedCount, refreshedAt }
      : { id: null, status: null, processed: 0, refreshedAt: 0 };
    setRun(next);
  }

  const loadRun = () =>
    fetchCurrentProductStatusRun()
      .then((res) => applyRun(res.data.data))
      // Keep showing the last known state; the next poll tries again.
      .catch(() => {});

  // On opening the page, and every few seconds while a run is going.
  useEffect(() => {
    if (running) {
      const t = setInterval(loadRun, RUN_POLL_MS);
      return () => clearInterval(t);
    }
    if (!run) loadRun();
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  function changeFilter(setter) {
    return (e) => {
      setLoading(true);
      setOffset(0);
      setter(e.target.value);
    };
  }

  function handleSearchChange(value) {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setLoading(true);
      setOffset(0);
      setSearch(value);
    }, 350);
  }

  function handlePageChange(newOffset) {
    setLoading(true);
    setOffset(newOffset);
  }

  function toggle(row) {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(row.id)) next.delete(row.id);
      else next.set(row.id, row.title);
      return next;
    });
  }

  const allVisibleSelected = items.length > 0 && items.every((r) => selected.has(r.id));
  function toggleAllVisible() {
    setSelected((prev) => {
      const next = new Map(prev);
      if (allVisibleSelected) items.forEach((r) => next.delete(r.id));
      else items.forEach((r) => next.set(r.id, r.title));
      return next;
    });
  }

  function confirmText(count, newStatus, approx) {
    const n = approx ? `up to ${count}` : count;
    return newStatus === "draft"
      ? `Set ${n} product(s) to DRAFT?\n\nThey will be hidden from the Shopify store (status changes in Shopify too). You can set them active again later.`
      : `Set ${n} product(s) to ACTIVE?\n\nThey will be published on the Shopify store. Products still waiting in the approval queue are skipped.`;
  }

  // Up to INSTANT_MAX: one request, done straight away.
  async function changeNow(ids, newStatus) {
    setStarting(true);
    try {
      const res = await setProductsStatus(ids, newStatus);
      const results = res.data.results;
      const count = (k) => results.filter((r) => r.result === k).length;
      const failed = results.filter((r) => r.result === "failed");
      const parts = [`${count("changed")} set to ${newStatus}`];
      if (count("unchanged")) parts.push(`${count("unchanged")} already ${newStatus}`);
      if (count("skipped")) parts.push(`${count("skipped")} skipped (waiting in the approval queue)`);
      if (failed.length) {
        const first = failed[0];
        toast.error(`${parts.join(", ")}, ${failed.length} failed — ${selected.get(first.id) || "a product"}: ${first.reason}`, { duration: 8000 });
      } else toast.success(`${parts.join(", ")}.`);
      setSelected(new Map());
      setRefreshTick((t) => t + 1);
    } catch (err) {
      toast.error(err.response?.data?.error || "Couldn't change the status. Try again.");
    } finally {
      setStarting(false);
    }
  }

  // Anything bigger: a run the scheduler does.
  async function startRun(body) {
    setStarting(true);
    try {
      const res = await startProductStatusRun(body);
      const r = res.data.data;
      const left = [];
      if (r.alreadyCount) left.push(`${r.alreadyCount} already ${r.targetStatus}`);
      if (r.pendingDraftCount) left.push(`${r.pendingDraftCount} waiting in the approval queue`);
      toast.success(`Started: ${r.totalCount} product(s) to set to ${r.targetStatus}${left.length ? ` (left out: ${left.join(", ")})` : ""}.`);
      if (body.scope === "SELECTED") setSelected(new Map());
      applyRun(r);
    } catch (err) {
      if (err.response?.status === 409 && err.response.data?.data) applyRun(err.response.data.data);
      toast.error(err.response?.data?.error || "Couldn't start the status change. Try again.");
    } finally {
      setStarting(false);
    }
  }

  function applyToSelected(newStatus) {
    if (!window.confirm(confirmText(selected.size, newStatus))) return;
    const ids = [...selected.keys()];
    if (ids.length <= INSTANT_MAX) changeNow(ids, newStatus);
    else startRun({ targetStatus: newStatus, scope: "SELECTED", productIds: ids });
  }

  function applyToAllMatching(newStatus) {
    if (!window.confirm(confirmText(total, newStatus, true))) return;
    startRun({ targetStatus: newStatus, scope: "MATCHING", filters });
  }

  async function stopRun() {
    if (!run || !window.confirm("Stop this run? Products already changed stay changed.")) return;
    try {
      const res = await cancelProductStatusRun(run.id);
      applyRun(res.data.data);
    } catch (err) {
      toast.error(err.response?.data?.error || "Couldn't stop it. Try again.");
      loadRun();
    }
  }

  async function closeRun() {
    if (!run) return;
    try {
      await dismissProductStatusRun(run.id);
      applyRun(null);
    } catch (err) {
      toast.error(err.response?.data?.error || "Couldn't close it. Try again.");
      loadRun();
    }
  }

  function openProduct(row) {
    setSelectedId(row.id);
    setDetailLoading(true);
    fetchProductById(row.id)
      .then((res) => setDetail(res.data.product))
      .finally(() => setDetailLoading(false));
    setShop({ loading: true, data: null, error: null });
    fetchProductShopify(row.id)
      .then((res) => setShop({ loading: false, data: res.data.data, error: null }))
      .catch((err) => setShop({ loading: false, data: null, error: err.response?.data?.error || "Couldn't load from Shopify." }));
  }

  function closeDrawer() {
    setSelectedId(null);
    setDetail(null);
    setShop({ loading: false, data: null, error: null });
  }

  function handleDeleted(productId) {
    setDeletingId(null);
    closeDrawer();
    setSelected((prev) => {
      if (!prev.has(productId)) return prev;
      const next = new Map(prev);
      next.delete(productId);
      return next;
    });
    setRefreshTick((t) => t + 1);
  }

  async function setOneStatus(newStatus) {
    if (!detail || !window.confirm(confirmText(1, newStatus))) return;
    try {
      const res = await setProductsStatus([detail.id], newStatus);
      const r = res.data.results[0];
      if (r.result === "changed" || r.result === "unchanged") {
        toast.success(`Set to ${newStatus}.`);
        setDetail({ ...detail, status: newStatus });
        setRefreshTick((t) => t + 1);
      } else toast.error(r.reason || "Couldn't change it.");
    } catch (err) {
      toast.error(err.response?.data?.error || "Couldn't change it.");
    }
  }

  const columns = [
    {
      key: "select",
      header: (
        <input
          type="checkbox"
          checked={allVisibleSelected}
          onChange={toggleAllVisible}
          disabled={running}
          aria-label="Select all on this page"
          className="rounded border-gray-300"
        />
      ),
      render: (row) => (
        <input
          type="checkbox"
          checked={selected.has(row.id)}
          onClick={(e) => e.stopPropagation()}
          onChange={() => toggle(row)}
          disabled={running}
          aria-label={`Select ${row.title}`}
          className="rounded border-gray-300"
        />
      ),
    },
    {
      key: "title",
      header: "Product",
      render: (row) => (
        <div className="flex items-center gap-3">
          {row.imageUrls?.[0] ? (
            <img src={row.imageUrls[0]} alt="" className="h-8 w-8 shrink-0 rounded-md object-cover" />
          ) : (
            <span className="h-8 w-8 shrink-0 rounded-md bg-gray-100" />
          )}
          <span>
            <span className="block font-medium text-gray-900">{row.title}</span>
            {(!row.imageUrls?.length || !row.hasDescription) && (
              <span className="text-xs text-gold-600">
                {[!row.imageUrls?.length && "No image", !row.hasDescription && "No description"].filter(Boolean).join(" · ")}
              </span>
            )}
          </span>
        </div>
      ),
    },
    { key: "vendor", header: "Vendor" },
    {
      key: "price",
      header: "Price",
      render: (row) =>
        row.priceMin === row.priceMax
          ? formatCurrency(row.priceMin)
          : `${formatCurrency(row.priceMin)} – ${formatCurrency(row.priceMax)}`,
    },
    { key: "stock", header: "Stock", render: (row) => <StockCell qty={row.totalInventory} /> },
    { key: "suppliers", header: "Supplier", render: (row) => <SupplierCell suppliers={row.suppliers} /> },
    {
      key: "added",
      header: "Added",
      render: (row) => <span className="text-gray-500">{row.shopifyCreatedAt ? formatDate(row.shopifyCreatedAt) : "—"}</span>,
    },
    {
      key: "status",
      header: "Status",
      render: (row) => <Badge variant={STATUS_VARIANT[row.status]}>{row.status}</Badge>,
    },
    {
      key: "variants",
      header: "Variants",
      render: (row) => <span className="text-gray-500">{row._count?.Variant ?? 0}</span>,
    },
  ];

  const btn = "rounded-lg px-3 py-1.5 text-sm font-medium disabled:opacity-50";

  return (
    <div>
      <PageHeader
        title="Products"
        subtitle="Catalog, pricing, and per-variant availability."
        actions={
          <input
            type="text"
            placeholder="Search title, vendor, type…"
            onChange={(e) => handleSearchChange(e.target.value)}
            className="w-full rounded-lg border border-gray-200 px-3.5 py-2 text-sm text-gray-700 placeholder:text-gray-400 focus:border-fairway-400 focus:outline-none focus:ring-1 focus:ring-fairway-400 sm:w-64"
          />
        }
      />

      <div className="mb-4 flex flex-wrap gap-2">
        <select value={status} onChange={changeFilter(setStatus)} className={SELECT_CLASS}>
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="draft">Draft</option>
          <option value="archived">Archived</option>
        </select>
        <select value={added} onChange={changeFilter(setAdded)} className={SELECT_CLASS}>
          {ADDED_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <select value={supplier} onChange={changeFilter(setSupplier)} className={SELECT_CLASS}>
          <option value="">Any supplier</option>
          <option value="none_real">No real supplier (none / placeholder only)</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
              {s.isPlaceholder ? " (placeholder)" : ""}
            </option>
          ))}
        </select>
        <select value={content} onChange={changeFilter(setContent)} className={SELECT_CLASS}>
          {CONTENT_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <select value={stock} onChange={changeFilter(setStock)} className={SELECT_CLASS}>
          {STOCK_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <select value={sort} onChange={changeFilter(setSort)} className={SELECT_CLASS}>
          {SORT_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      {run && <StatusRunCard run={run} onStop={stopRun} onClose={closeRun} />}

      {!running && (selected.size > 0 || (hasFilters && total > 0)) && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm">
          {selected.size > 0 ? (
            <>
              <span className="font-medium text-gray-900">{selected.size} selected</span>
              <button onClick={() => applyToSelected("draft")} disabled={starting} className={`${btn} disabled:opacity-50 bg-gold-600 text-white hover:bg-gold-600/90`}>
                Set as draft
              </button>
              <button onClick={() => applyToSelected("active")} disabled={starting} className={`${btn} disabled:opacity-50 border border-gray-200 bg-white text-gray-700 hover:bg-gray-50`}>
                Set as active
              </button>
              <button onClick={() => setSelected(new Map())} className="text-xs text-gray-500 hover:text-gray-800">
                Clear selection
              </button>
            </>
          ) : (
            <>
              <span className="text-gray-600">All {total} product(s) matching these filters:</span>
              <button onClick={() => applyToAllMatching("draft")} disabled={starting} className={`${btn} disabled:opacity-50 bg-gold-600 text-white hover:bg-gold-600/90`}>
                Set all as draft
              </button>
              <button onClick={() => applyToAllMatching("active")} disabled={starting} className={`${btn} disabled:opacity-50 border border-gray-200 bg-white text-gray-700 hover:bg-gray-50`}>
                Set all as active
              </button>
            </>
          )}
        </div>
      )}

      <DataTable
        columns={columns}
        rows={items}
        loading={loading}
        onRowClick={openProduct}
        emptyTitle="No products found"
        emptyDescription={hasFilters ? "Try different filters." : "Products sync in from Shopify."}
      />

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm text-gray-500">
          Show
          <select
            value={pageSize}
            onChange={(e) => {
              const n = Number(e.target.value);
              localStorage.setItem(PAGE_SIZE_KEY, String(n));
              setLoading(true);
              setOffset(0);
              setPageSize(n);
            }}
            className={SELECT_CLASS}
          >
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          per page · {total} product(s)
        </label>
        <div className="flex-1">
          <Pagination total={total} limit={pageSize} offset={offset} onPageChange={handlePageChange} />
        </div>
      </div>

      <Drawer open={!!selectedId} onClose={closeDrawer} title={detail?.title || "Loading…"} subtitle={detail?.vendor}>
        {detailLoading || !detail ? (
          <div className="space-y-3">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="h-6 animate-pulse rounded bg-gray-100" />
            ))}
          </div>
        ) : (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-gray-100 p-3">
                <p className="text-xs text-gray-400">Status</p>
                <Badge className="mt-1" variant={STATUS_VARIANT[detail.status]}>
                  {detail.status}
                </Badge>
              </div>
              <div className="rounded-lg border border-gray-100 p-3">
                <p className="text-xs text-gray-400">Price range</p>
                <p className="mt-1 text-sm text-gray-800">
                  {formatCurrency(detail.priceMin)} – {formatCurrency(detail.priceMax)}
                </p>
              </div>
              <div className="rounded-lg border border-gray-100 p-3">
                <p className="text-xs text-gray-400">Added to Shopify</p>
                <p className="mt-1 text-sm text-gray-800">{detail.shopifyCreatedAt ? formatDate(detail.shopifyCreatedAt) : "—"}</p>
              </div>
              <div className="flex items-center rounded-lg border border-gray-100 p-3">
                {detail.status === "active" ? (
                  <button onClick={() => setOneStatus("draft")} className={`${btn} bg-gold-600 text-white hover:bg-gold-600/90`}>
                    Set as draft
                  </button>
                ) : (
                  <button onClick={() => setOneStatus("active")} className={`${btn} bg-fairway-700 text-white hover:bg-fairway-800`}>
                    Set as active
                  </button>
                )}
              </div>
            </div>

            {shop.loading && <div className="h-64 animate-pulse rounded-lg bg-gray-100" />}
            {shop.error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-600">{shop.error}</p>}
            {shop.data && (
              <ProductShopifyPanel
                shop={shop.data}
                localVariants={detail.Variant || []}
                product={detail}
                onImages={(images) => {
                  setShop((cur) => ({ ...cur, data: { ...cur.data, images } }));
                  setRefreshTick((t) => t + 1); // "no image" filter / list thumbnails
                }}
                onDescription={(descriptionHtml) => {
                  setShop((cur) => ({ ...cur, data: { ...cur.data, descriptionHtml } }));
                  setRefreshTick((t) => t + 1);
                }}
              />
            )}

            <div className="rounded-lg border border-red-100 p-3">
              <p className="text-sm font-medium text-gray-900">Delete product</p>
              <p className="mt-0.5 text-xs text-gray-500">Removes it from Shopify and Golf Care OS permanently. You'll see a warning first.</p>
              <button
                onClick={() => setDeletingId(detail.id)}
                className={`${btn} mt-2 border border-red-200 bg-white text-red-600 hover:bg-red-50`}
              >
                Delete product…
              </button>
            </div>
          </div>
        )}
      </Drawer>

      {deletingId && (
        <DeleteProductDialog productId={deletingId} onClose={() => setDeletingId(null)} onDeleted={() => handleDeleted(deletingId)} />
      )}
    </div>
  );
}
