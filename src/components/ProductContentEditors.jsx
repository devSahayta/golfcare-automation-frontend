// src/components/ProductContentEditors.jsx
//
// Product sidebar on the Products page: view and edit a product's images
// and description. Every change goes to Shopify first (via the backend's
// productContentController.js), then to our copy of the product.

import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import {
  updateProductDescription,
  uploadProductImage,
  updateProductImage,
  deleteProductImage,
} from "../api/products";

const smallBtn =
  "rounded-md border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-40";
const primaryBtn =
  "rounded-lg bg-fairway-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-fairway-700 disabled:opacity-50";
const plainBtn =
  "rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50";

/* ─── HTML clean-up ────────────────────────────────────────────────────── */

// For showing a description: strip anything active.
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

// For saving: keep only plain formatting the store's theme styles itself —
// paragraphs, headings, bold/italic, lists, links, tables, images. Inline
// styles, classes, fonts and colours (from pasting, or from the browser's
// editor) are dropped; unknown tags are unwrapped so their text stays.
const KEEP_TAGS = new Set([
  "P", "BR", "STRONG", "B", "EM", "I", "U", "UL", "OL", "LI", "H2", "H3", "H4",
  "A", "BLOCKQUOTE", "TABLE", "THEAD", "TBODY", "TR", "TH", "TD", "IMG", "HR",
]);
const DROP_TAGS = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "FORM", "VIDEO", "AUDIO", "META", "LINK", "TITLE", "SVG"]);
const KEEP_ATTRS = { A: ["href"], IMG: ["src", "alt", "width", "height"], TD: ["colspan", "rowspan"], TH: ["colspan", "rowspan"] };

function cleanEditorHtml(html) {
  const doc = new DOMParser().parseFromString(`<body>${html || ""}</body>`, "text/html");
  const walk = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.COMMENT_NODE) { child.remove(); continue; }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = child.tagName;
      if (DROP_TAGS.has(tag)) { child.remove(); continue; }
      walk(child);
      if (tag === "DIV") {
        // Browsers' editors make a <div> per line — store paragraphs instead.
        const p = doc.createElement("p");
        while (child.firstChild) p.appendChild(child.firstChild);
        child.replaceWith(p);
        continue;
      }
      if (tag === "H1") {
        const h = doc.createElement("h2");
        while (child.firstChild) h.appendChild(child.firstChild);
        child.replaceWith(h);
        continue;
      }
      if (!KEEP_TAGS.has(tag)) {
        child.replaceWith(...child.childNodes);
        continue;
      }
      const keep = KEEP_ATTRS[tag] || [];
      for (const attr of [...child.attributes]) {
        if (!keep.includes(attr.name.toLowerCase())) child.removeAttribute(attr.name);
      }
      if (tag === "A") {
        const href = child.getAttribute("href") || "";
        if (!/^(https?:|mailto:|\/)/i.test(href.trim())) child.removeAttribute("href");
      }
      if (tag === "IMG" && !/^https?:/i.test(child.getAttribute("src") || "")) child.remove();
    }
  };
  walk(doc.body);
  // Drop empty paragraphs left by the editor (e.g. "<p><br></p>" at the end).
  doc.body.querySelectorAll("p").forEach((p) => {
    if (!p.textContent.trim() && !p.querySelector("img")) p.remove();
  });
  return doc.body.innerHTML.trim();
}

// What saving from this editor would remove from the current description.
function unsupportedContent(html) {
  if (!html) return [];
  const doc = new DOMParser().parseFromString(html, "text/html");
  const found = [];
  if (doc.querySelector("iframe,video,object,embed")) found.push("embedded videos");
  if (doc.querySelector("script,form")) found.push("scripts or forms");
  if (doc.querySelector("[style],font")) found.push("custom colours, fonts and sizes");
  return found;
}

/* ─── Images ───────────────────────────────────────────────────────────── */

const MAX_UPLOAD_BYTES = 3.8 * 1024 * 1024; // backend allows 4 MB
const MAX_DIMENSION = 2400;

// Shrink a big photo in the browser before uploading (Shopify shows at most
// ~2048px anyway). GIFs are left alone so animations survive.
async function prepareImage(file) {
  if (file.type === "image/gif") return file;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file; // not decodable here — let the backend judge it
  }
  const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= MAX_UPLOAD_BYTES) return file;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  const keepPng = file.type === "image/png";
  if (!keepPng) {
    ctx.fillStyle = "#ffffff"; // JPEG has no transparency
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const toBlob = (type, q) => new Promise((r) => canvas.toBlob(r, type, q));
  let blob = keepPng ? await toBlob("image/png") : null;
  let type = "image/png";
  if (!blob || blob.size > MAX_UPLOAD_BYTES) {
    type = "image/jpeg";
    for (const q of [0.9, 0.82, 0.72, 0.6]) {
      blob = await toBlob(type, q);
      if (blob && blob.size <= MAX_UPLOAD_BYTES) break;
    }
  }
  const name = file.name.replace(/\.[^.]+$/, "") + (type === "image/png" ? ".png" : ".jpg");
  return new File([blob], name, { type });
}

function errorText(err, fallback) {
  return err.response?.data?.error || fallback;
}

export function ImageGallery({ images }) {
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
              key={im.id || im.src}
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

// Gallery, plus an edit mode: add (upload), delete, make main, move left/right.
export function ImageManager({ productId, productTitle, images, onChange }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(null); // text of what's happening
  const fileRef = useRef(null);

  async function run(label, fn, okText) {
    setBusy(label);
    try {
      const res = await fn();
      onChange(res.data.data.images);
      if (okText) toast.success(okText);
    } catch (err) {
      toast.error(errorText(err, "Couldn't change the image. Try again."));
    } finally {
      setBusy(null);
    }
  }

  async function addFiles(fileList) {
    const files = [...fileList].filter((f) => f.type.startsWith("image/"));
    if (fileRef.current) fileRef.current.value = "";
    if (!files.length) return toast.error("Choose image files (JPG, PNG, WebP or GIF).");
    let added = 0;
    for (const [i, f] of files.entries()) {
      setBusy(`Uploading ${i + 1} of ${files.length}…`);
      try {
        const ready = await prepareImage(f);
        if (ready.size > 4 * 1024 * 1024) {
          toast.error(`${f.name}: still bigger than 4 MB after shrinking — use a smaller image.`);
          continue;
        }
        const res = await uploadProductImage(productId, ready, productTitle);
        onChange(res.data.data.images);
        added++;
      } catch (err) {
        toast.error(`${f.name}: ${errorText(err, "upload failed")}`);
      }
    }
    setBusy(null);
    if (added) toast.success(`${added} image(s) added in Shopify.`);
  }

  function remove(im) {
    const usedBy = im.variantIds.length
      ? `\n\nIt is the picture for ${im.variantIds.length} variant(s); they'll have no own picture after this.`
      : "";
    if (!window.confirm(`Delete this image from the product in Shopify?${usedBy}`)) return;
    run("Deleting…", () => deleteProductImage(productId, im.id), "Image deleted.");
  }

  const move = (im, position) => run("Saving…", () => updateProductImage(productId, im.id, { position }));

  return (
    <div>
      {!editing ? (
        <>
          <ImageGallery images={images} />
          <button onClick={() => setEditing(true)} className={`${smallBtn} mt-2`}>
            {images.length ? "Edit images" : "Add images"}
          </button>
        </>
      ) : (
        <div className="rounded-lg border border-gray-200 p-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-medium text-gray-700">Images ({images.length})</p>
            <button onClick={() => setEditing(false)} disabled={Boolean(busy)} className="text-xs text-gray-500 hover:text-gray-800 disabled:opacity-40">
              Done
            </button>
          </div>
          {images.length === 0 && <p className="mb-2 text-sm text-gray-400">No images yet.</p>}
          <div className="grid grid-cols-3 gap-2">
            {images.map((im, i) => (
              <div key={im.id} className="rounded-md border border-gray-100 p-1">
                <div className="relative">
                  <img src={im.src} alt={im.alt} className="h-24 w-full rounded bg-white object-contain" />
                  {i === 0 && (
                    <span className="absolute left-1 top-1 rounded bg-fairway-600 px-1.5 py-0.5 text-[10px] font-medium text-white">Main</span>
                  )}
                  {im.variantIds.length > 0 && (
                    <span className="absolute bottom-1 left-1 rounded bg-white/90 px-1 text-[10px] text-gray-600">
                      {im.variantIds.length} variant(s)
                    </span>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  <button title="Move left" onClick={() => move(im, i)} disabled={Boolean(busy) || i === 0} className={smallBtn}>
                    ←
                  </button>
                  <button title="Move right" onClick={() => move(im, i + 2)} disabled={Boolean(busy) || i === images.length - 1} className={smallBtn}>
                    →
                  </button>
                  {i > 0 && (
                    <button title="Make main image" onClick={() => move(im, 1)} disabled={Boolean(busy)} className={smallBtn}>
                      Main
                    </button>
                  )}
                  <button title="Delete" onClick={() => remove(im)} disabled={Boolean(busy)} className={`${smallBtn} text-red-600`}>
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-3">
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              multiple
              className="hidden"
              onChange={(e) => addFiles(e.target.files)}
            />
            <button onClick={() => fileRef.current?.click()} disabled={Boolean(busy)} className={primaryBtn}>
              Add images
            </button>
            <span className="text-xs text-gray-500">{busy || "JPG, PNG, WebP or GIF. Big photos are shrunk before upload."}</span>
          </div>
        </div>
      )}
    </div>
  );
}

/* ─── Description ──────────────────────────────────────────────────────── */

const TOOLS = [
  { label: "B", title: "Bold", cmd: "bold", className: "font-bold" },
  { label: "I", title: "Italic", cmd: "italic", className: "italic" },
  { label: "Heading", title: "Heading", cmd: "formatBlock", arg: "H3" },
  { label: "Text", title: "Normal text", cmd: "formatBlock", arg: "P" },
  { label: "• List", title: "Bullet list", cmd: "insertUnorderedList" },
  { label: "1. List", title: "Numbered list", cmd: "insertOrderedList" },
  { label: "Link", title: "Add link", cmd: "createLink" },
  { label: "Unlink", title: "Remove link", cmd: "unlink" },
  { label: "Clear", title: "Clear formatting", cmd: "removeFormat" },
];

export function DescriptionEditor({ productId, descriptionHtml, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [htmlMode, setHtmlMode] = useState(false);
  const [htmlText, setHtmlText] = useState("");
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const editorRef = useRef(null);
  const lost = editing ? unsupportedContent(descriptionHtml) : [];

  // Fill the editable area once when editing starts / switching back from HTML.
  useEffect(() => {
    if (editing && !htmlMode && editorRef.current) {
      editorRef.current.innerHTML = safeHtml(htmlText);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, htmlMode]);

  function start() {
    setHtmlText(descriptionHtml || "");
    setHtmlMode(false);
    setDirty(false);
    setEditing(true);
  }

  function cancel() {
    if (dirty && !window.confirm("Discard your changes to the description?")) return;
    setEditing(false);
  }

  function currentHtml() {
    return htmlMode ? htmlText : editorRef.current?.innerHTML || "";
  }

  function toggleHtml() {
    const html = cleanEditorHtml(currentHtml());
    setHtmlText(htmlMode ? htmlText : html);
    setHtmlMode(!htmlMode);
  }

  function tool(t) {
    editorRef.current?.focus();
    if (t.cmd === "createLink") {
      const url = window.prompt("Link address (https://…)", "https://");
      if (!url || !/^(https?:|mailto:)/i.test(url.trim())) return;
      document.execCommand("createLink", false, url.trim());
    } else {
      document.execCommand(t.cmd, false, t.arg);
    }
    setDirty(true);
  }

  // Pasting from a website or Word brings its own styling — keep only the structure.
  function onPaste(e) {
    const html = e.clipboardData.getData("text/html");
    const text = e.clipboardData.getData("text/plain");
    e.preventDefault();
    if (html) document.execCommand("insertHTML", false, cleanEditorHtml(html));
    else document.execCommand("insertText", false, text);
    setDirty(true);
  }

  async function save() {
    const html = cleanEditorHtml(currentHtml());
    setSaving(true);
    try {
      const res = await updateProductDescription(productId, html);
      onSaved(res.data.data.descriptionHtml);
      toast.success(html ? "Description saved in Shopify." : "Description cleared in Shopify.");
      setEditing(false);
    } catch (err) {
      toast.error(errorText(err, "Couldn't save the description. Try again."));
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-medium text-gray-700">Description</h3>
          <button onClick={start} className={smallBtn}>
            {descriptionHtml ? "Edit description" : "Add description"}
          </button>
        </div>
        {descriptionHtml ? (
          <div
            className="space-y-2 text-sm leading-relaxed text-gray-700 [&_a]:text-fairway-700 [&_a]:underline [&_h2]:font-medium [&_h3]:font-medium [&_li]:ml-4 [&_ol>li]:list-decimal [&_ul>li]:list-disc [&_strong]:font-medium [&_strong]:text-gray-900"
            dangerouslySetInnerHTML={{ __html: safeHtml(descriptionHtml) }}
          />
        ) : (
          <p className="text-sm text-gray-400">No description in Shopify.</p>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-gray-200 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-1">
        {!htmlMode &&
          TOOLS.map((t) => (
            <button
              key={t.label}
              title={t.title}
              // keep the text selection in the editor when clicking a tool
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => tool(t)}
              className={`${smallBtn} ${t.className || ""}`}
            >
              {t.label}
            </button>
          ))}
        <button onClick={toggleHtml} className={`${smallBtn} ml-auto`}>
          {htmlMode ? "Back to editor" : "Edit HTML"}
        </button>
      </div>
      {lost.length > 0 && (
        <p className="mb-2 rounded bg-gold-300/20 px-2 py-1 text-xs text-gold-600">
          Saving here removes {lost.join(", ")} from this description. To keep them, edit it in Shopify admin instead.
        </p>
      )}
      {htmlMode ? (
        <textarea
          value={htmlText}
          onChange={(e) => {
            setHtmlText(e.target.value);
            setDirty(true);
          }}
          rows={14}
          className="w-full rounded-md border border-gray-200 p-2 font-mono text-xs"
        />
      ) : (
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          onInput={() => setDirty(true)}
          onPaste={onPaste}
          className="min-h-[12rem] max-h-[28rem] overflow-y-auto rounded-md border border-gray-200 p-3 text-sm leading-relaxed text-gray-700 focus:outline-none focus:ring-2 focus:ring-fairway-600/30 [&_a]:text-fairway-700 [&_a]:underline [&_h2]:text-base [&_h2]:font-semibold [&_h3]:font-semibold [&_li]:ml-5 [&_ol]:list-decimal [&_p]:mb-2 [&_ul]:list-disc"
        />
      )}
      <div className="mt-3 flex items-center gap-2">
        <button onClick={save} disabled={saving} className={primaryBtn}>
          {saving ? "Saving…" : "Save to Shopify"}
        </button>
        <button onClick={cancel} disabled={saving} className={plainBtn}>
          Cancel
        </button>
        <span className="text-xs text-gray-500">Goes live on the store straight away if the product is active.</span>
      </div>
    </div>
  );
}
