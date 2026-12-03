import { useEffect, useRef } from "react";

export const isPhone = () => matchMedia("(max-width:860px), (max-width:960px) and (max-height:480px)").matches;
export const isTouch = () => matchMedia("(pointer:coarse)").matches;

/**
 * The phone's back button closes what is open instead of leaving the app.
 * Each open layer owns one history entry; sync() makes the history match the layers.
 */
type Layer = { close: () => void };
const layers: Layer[] = [];
const depth = () => (history.state?.depth as number | undefined) ?? 0;
let timer: number | undefined;

function sync() {
  if (layers.length < depth()) history.go(layers.length - depth());
  for (let d = depth(); d < layers.length; d++) history.pushState({ depth: d + 1 }, "");
}
const syncSoon = () => { clearTimeout(timer); timer = window.setTimeout(sync, 60); };

window.addEventListener("popstate", () => {
  layers.slice(depth()).reverse().forEach((layer) => layer.close());
  syncSoon(); // a layer that refused to close gets its entry back
});

export function useBackButton(open: boolean, close: () => void) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open || !isPhone()) return;
    const layer = { close: () => latest.current() };
    layers.push(layer);
    syncSoon();
    return () => { layers.splice(layers.indexOf(layer), 1); syncSoon(); };
  }, [open]);
}

/** iPhone draws its keyboard over the page: --kb is how much of the bottom it hides. */
export function trackKeyboard() {
  const view = window.visualViewport;
  if (!view) return;
  const update = () => {
    const hidden = view.scale > 1.01 ? 0 : Math.max(0, window.innerHeight - view.height - view.offsetTop);
    document.documentElement.style.setProperty("--kb", `${Math.round(hidden)}px`);
  };
  view.addEventListener("resize", update);
  view.addEventListener("scroll", update);
  update();
}
