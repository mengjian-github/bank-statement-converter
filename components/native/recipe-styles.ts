// The site's own visual recipe, written by the design stage and owned by the
// site's engineer from then on. PageRenderer links it in every page's <head>.
// The page's geometry is the platform's layout kit (app/frame.css); the site's
// look is this recipe and the styles its engineer writes. Rules that fetch,
// execute or cover the page are not allowed in it.
export const recipeStyles: string = ":root{--background:#10243a;--surface:#f4efe4;--text:#10243a;--accent:#9c2b2b;--secondary:#5c6b7a;--heading-font:\"Newsreader\",Georgia,serif;--font:\"Source Sans 3\",\"Noto Sans SC\",sans-serif;--ink:#1c1915;--paper:#f7f1e6;--field:#fffdf8;--line:#c9bfb0;--agree:#1f6b45;--gap:#9c2b2b;--space:8px;--content:1120px;--measure:72ch}html,body{margin:0;background:var(--background);color:var(--paper);font-family:var(--font);font-size:18px;line-height:1.6}body{color:var(--ink)}h1,h2,h3{font-family:var(--heading-font);font-weight:600;letter-spacing:0;text-wrap:balance}p,li{text-wrap:pretty}a:focus-visible,button:focus-visible,input:focus-visible{outline:3px solid var(--accent);outline-offset:2px}@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}";
