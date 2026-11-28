// Tiny helper for building the screen without a UI framework.
//
// Example:
//   el('button', { class: 'btn', onclick: save }, 'Save')
// creates <button class="btn">Save</button> and calls save() when tapped.
//
// Text is always added as plain text (never as HTML), so a project name or
// note containing "<" can never break the page.

type Child = Node | string | null | undefined | false;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);

  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') {
      // e.g. onclick -> listen for "click"
      node.addEventListener(key.slice(2), value as EventListener);
    } else {
      node.setAttribute(key, value === true ? '' : String(value));
    }
  }

  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child); // strings become text, never HTML
  }
  return node;
}
