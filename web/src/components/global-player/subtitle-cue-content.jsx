import { Fragment, createElement } from "react";

const INLINE_TAGS = new Set(["b", "i", "u", "ruby", "rt", "span"]);
const OMIT_TAGS = new Set(["script", "style", "iframe", "object", "svg"]);

function renderNode(node, key) {
  if (node.nodeType === 3) return node.textContent;
  if (node.nodeType !== 1) return null;

  const tag = node.nodeName.toLowerCase();
  if (OMIT_TAGS.has(tag)) return null;
  if (tag === "br") return <br key={key} />;

  const children = Array.from(node.childNodes || [], (child, index) => renderNode(child, index));
  if (INLINE_TAGS.has(tag)) return createElement(tag, { key }, ...children);
  return <Fragment key={key}>{children}</Fragment>;
}

export function renderSubtitleCue(cue) {
  let fragment;
  try {
    fragment = cue.getCueAsHTML?.();
  } catch { /* Fall back to parsing cue text below. */ }

  if (!fragment && typeof DOMParser !== "undefined") {
    const parsed = new DOMParser().parseFromString(String(cue.text || ""), "text/html");
    fragment = parsed.body;
  }

  return fragment
    ? Array.from(fragment.childNodes, (node, index) => renderNode(node, index))
    : String(cue.text || "");
}
