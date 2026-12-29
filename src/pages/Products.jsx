// src/pages/Products.jsx
//
// Catalog browse + bulk status. Filters: status, when the product was
// added to Shopify (Product.shopifyCreatedAt), and supplier — including
// "No real supplier" (linked to nobody, or only to suppliers marked as
// placeholders on the Suppliers page). Selected products, or every
// product matching the filters, can be set to draft/active; that changes
// Shopify too. Runs in chunks of 25 from this page with a progress bar.
import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { fetchProducts, fetchProductById, fetchProductShopify, fetchMatchingProductIds, setProductsStatus } from "../api/products";
import { fetchSuppliers } from "../api/suppliers";
import PageHeader from "../components/ui/PageHeader";
import DataTable from "../components/ui/DataTable";
import Pagination from "../components/ui/Pagination";
import Badge from "../components/ui/Badge";
import Drawer from "../components/ui/Drawer";
import { formatDate } from "../lib/format";

// Page size — staff pick it, remembered in this browser. 200 is the backend maximum.
const PAGE_SIZES = [10, 20, 50, 100, 200];
const PAGE_SIZE_KEY = "products.pageSize";
function initialPageSize() {
  const saved = Number(localStorage.getItem(PAGE_SIZE_KEY));
  return PAGE_SIZES.includes(saved) ? saved : 20;
}
const CHUNK = 25; // backend maximum per request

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

// Shopify descriptions are our own store's HTML, but strip anything active anyway.
function safeHtml(html) {
  if (!html) return "";
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script,style,iframe,object,embed,form").forEach((n) => n.remove());
  doc.querySelectorAll("*").forEach((n) => {
    for (const attr of [...n.attributes]) {
      if (/^on/i.test(attr.name) || /^\s*javascript:/i.test(attr.value)) n.removeAttribute(attr.name);
    }
  });
  return doc.body.innerHTML;
}

function ImageGallery({ images }) {
  const [active, setActive] = useState(0);
  if (!images || images.length === 0) {
    return <div className="flex h-40 items-center justify-center rounded-lg bg-gray-50 text-sm text-gray-400">No image in Shopify</div>;
  }
  const main = images[Math.min(active, images.length - 1)];
  return (
    <div>
      <img src={main.src} alt={main.alt} className="h-64 w-full rounded-lg border border-gray-100 bg-white object-contain" />
      {images.length > 1 && (
        <div className="mt-2 flex gap-2 overflow-x-auto">
          {images.map((im, i) => (
            <button
              key={im.src}
              onClick={() => setActive(i)}
              className={`h-14 w-14 shrink-0 overflow-hidden rounded-md border ${i === active ? "border-fairway-600" : "border-gray-200"}`}
            >
              <img src={im.src} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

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

function ProgressCard({ run, onClose }) {
  const pct = run.total ? Math.round((run.done / run.total) * 100) : 0;
  const running = run.done < run.total && !run.stopped;
  return (
    <div className="mb-4 rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-gray-900">
          {running ? "Setting" : "Set"} {run.total} product(s) to {run.status === "draft" ? "draft" : "active"}
          {run.stopped && " (stopped)"}
        </p>
        {running ? (
          <button onClick={run.stop} className="text-xs text-gray-500 hover:text-gray-800">
            Stop
          </button>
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
        {run.done} / {run.total} done · <span className="text-fairway-700">{run.changed} changed</span> ·{" "}
        {run.unchanged} already {run.status} · <span className="text-gold-600">{run.skipped} skipped</span> ·{" "}
        <span className={run.failed.length ? "text-red-600" : ""}>{run.failed.length} failed</span>
        {running && " — keep this page open until it finishes."}
      </p>
      {run.skipped > 0 && (
        <p className="mt-1 text-xs text-gold-600">Skipped products are waiting in the approval queue — approve them there instead.</p>
      )}
      {run.failed.length > 0 && (
        <ul className="mt-2 max-h-32 space-y-0.5 overflow-y-auto text-xs text-red-600">
          {run.failed.slice(0, 50).map((f) => (
            <li key={f.id}>
              {f.title || f.id}: {f.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ProductShopifyPanel({ shop, localVariants }) {
  const availByShopifyId = new Map(localVariants.map((v) => [v.shopifyVariantId, v.AvailabilityState?.status]));
  const single = !shop.hasVariants ? shop.variants[0] : null;
  const qty = (q) => (q === null || q === undefined ? <span className="text-gray-400">Not tracked</span> : q);
  const money = (v) => (v === null || v === undefined ? <span className="text-gray-400">—</span> : formatCurrency(v));
  return (
    <>
      <ImageGallery images={shop.images} />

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

      <div>
        <h3 className="mb-2 text-sm font-medium text-gray-700">Description</h3>
        {shop.descriptionHtml ? (
          <div
            className="space-y-2 text-sm leading-relaxed text-gray-700 [&_li]:ml-4 [&_li]:list-disc [&_strong]:font-medium [&_strong]:text-gray-900"
            dangerouslySetInnerHTML={{ __html: safeHtml(shop.descriptionHtml) }}
          />
        ) : (
          <p className="text-sm text-gray-400">No description in Shopify.</p>
        )}
      </div>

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
  const [run, setRun] = useState(null);
  const stopRef = useRef(false);

  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [shop, setShop] = useState({ loading: false, data: null, error: null });

  const debounceRef = useRef(null);
  const running = run && run.done < run.total && !run.stopped;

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

  useEffect(() => {
    if (!running) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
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

  async function runStatusChange(ids, titles, newStatus) {
    stopRef.current = false;
    const state = {
      status: newStatus,
      total: ids.length,
      done: 0,
      changed: 0,
      unchanged: 0,
      skipped: 0,
      failed: [],
      stopped: false,
      stop: () => {
        stopRef.current = true;
      },
    };
    setRun({ ...state });
    for (let i = 0; i < ids.length; i += CHUNK) {
      if (stopRef.current) {
        state.stopped = true;
        break;
      }
      const chunk = ids.slice(i, i + CHUNK);
      try {
        const res = await setProductsStatus(chunk, newStatus);
        for (const r of res.data.results) {
          if (r.result === "changed") state.changed++;
          else if (r.result === "unchanged") state.unchanged++;
          else if (r.result === "skipped") state.skipped++;
          else state.failed.push({ id: r.id, title: titles?.get(r.id), reason: r.reason });
        }
      } catch (err) {
        const reason = err.response?.data?.error || "Request failed";
        chunk.forEach((id) => state.failed.push({ id, title: titles?.get(id), reason }));
      }
      state.done = Math.min(ids.length, i + chunk.length);
      setRun({ ...state });
    }
    setRun({ ...state });
    setSelected(new Map());
    setRefreshTick((t) => t + 1);
    if (state.failed.length) toast.error(`${state.failed.length} product(s) couldn't be changed.`);
    else toast.success(`${state.changed} product(s) set to ${newStatus}.`);
  }

  function confirmText(count, newStatus) {
    return newStatus === "draft"
      ? `Set ${count} product(s) to DRAFT?\n\nThey will be hidden from the Shopify store (status changes in Shopify too). You can set them active again later.`
      : `Set ${count} product(s) to ACTIVE?\n\nThey will be published on the Shopify store. Products still waiting in the approval queue are skipped.`;
  }

  function applyToSelected(newStatus) {
    if (!window.confirm(confirmText(selected.size, newStatus))) return;
    runStatusChange([...selected.keys()], selected, newStatus);
  }

  async function applyToAllMatching(newStatus) {
    try {
      const res = await fetchMatchingProductIds(filters);
      const { ids, total: n, capped } = res.data;
      if (ids.length === 0) return toast("No products match these filters.");
      const extra = capped ? `\n\nOnly the first ${ids.length} of ${n} will be changed — run it again for the rest.` : "";
      if (!window.confirm(confirmText(ids.length, newStatus) + extra)) return;
      runStatusChange(ids, null, newStatus);
    } catch (err) {
      toast.error(err.response?.data?.error || "Couldn't load the matching products.");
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

      {run && <ProgressCard run={run} onClose={() => setRun(null)} />}

      {!running && (selected.size > 0 || (hasFilters && total > 0)) && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm">
          {selected.size > 0 ? (
            <>
              <span className="font-medium text-gray-900">{selected.size} selected</span>
              <button onClick={() => applyToSelected("draft")} className={`${btn} bg-gold-600 text-white hover:bg-gold-600/90`}>
                Set as draft
              </button>
              <button onClick={() => applyToSelected("active")} className={`${btn} border border-gray-200 bg-white text-gray-700 hover:bg-gray-50`}>
                Set as active
              </button>
              <button onClick={() => setSelected(new Map())} className="text-xs text-gray-500 hover:text-gray-800">
                Clear selection
              </button>
            </>
          ) : (
            <>
              <span className="text-gray-600">All {total} product(s) matching these filters:</span>
              <button onClick={() => applyToAllMatching("draft")} className={`${btn} bg-gold-600 text-white hover:bg-gold-600/90`}>
                Set all as draft
              </button>
              <button onClick={() => applyToAllMatching("active")} className={`${btn} border border-gray-200 bg-white text-gray-700 hover:bg-gray-50`}>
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
            {shop.data && <ProductShopifyPanel shop={shop.data} localVariants={detail.Variant || []} />}
          </div>
        )}
      </Drawer>
    </div>
  );
}
