// The selling funnel's one delegate (platform-owned: the build writes it from FUNNEL_RUNTIME_SOURCE;
// this working copy holds a faithful local copy so plain `npm run build` compiles — the build check
// writes its own fresh one, and the marks and event names are the contract's).
export function installShipsiteFunnel(track) {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  if (window.__shipsiteFunnel) return false;
  window.__shipsiteFunnel = true;
  const seen = new WeakSet();
  const read = (el) => {
    if (!el || seen.has(el)) return;
    seen.add(el);
    const paywall = el.getAttribute?.("data-shipsite-paywall");
    if (paywall !== null) {
      const props = {};
      const where = el.getAttribute("data-shipsite-paywall-where") || paywall;
      if (where) props.where = where;
      const offer = el.getAttribute("data-shipsite-offer");
      if (offer) props.offer = offer;
      const variant = el.getAttribute("data-variant");
      if (variant) props.variant = variant;
      track("paywall_shown", props);
    }
    const cta = el.getAttribute?.("data-shipsite-cta");
    if (cta !== null) {
      const props = { moment: cta };
      const offer = el.getAttribute("data-shipsite-offer");
      if (offer) props.offer = offer;
      const product = el.getAttribute("data-product");
      if (product) props.product = product;
      const variant = el.getAttribute("data-variant");
      if (variant) props.variant = variant;
      el.addEventListener("click", () => track("cta_click", props), { once: false });
    }
  };
  const scan = (root) => {
    if (!root || !root.querySelectorAll) { read(root); return; }
    read(root);
    root.querySelectorAll("[data-shipsite-paywall],[data-shipsite-cta]").forEach(read);
  };
  scan(document.body || document.documentElement);
  new MutationObserver((changes) => {
    for (const change of changes) {
      change.addedNodes.forEach((node) => { if (node.nodeType === 1) scan(node); });
      if (change.type === "attributes" && change.target?.nodeType === 1) read(change.target);
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-shipsite-paywall", "data-shipsite-cta"] });
  return true;
}
