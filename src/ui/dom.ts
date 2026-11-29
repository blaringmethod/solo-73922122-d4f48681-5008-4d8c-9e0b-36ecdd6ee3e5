/** 极简 DOM 构造助手，避免引入框架。 */
export type Attrs = {
  class?: string;
  text?: string;
  title?: string;
  disabled?: boolean;
  type?: string;
  ariaLabel?: string;
  value?: string;
  placeholder?: string;
  role?: string;
};

export type Child = Node | string | null | undefined | false | Child[];

function appendChildren(el: HTMLElement, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) {
      appendChildren(el, child);
    } else if (typeof child === 'string') {
      el.appendChild(document.createTextNode(child));
    } else {
      el.appendChild(child);
    }
  }
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs.class) el.className = attrs.class;
  if (attrs.text !== undefined) el.textContent = attrs.text;
  if (attrs.title) el.title = attrs.title;
  if (el instanceof HTMLButtonElement) {
    // 所有按钮显式声明为普通按钮，避免默认 submit 行为吞掉点击
    el.type = attrs.type === 'submit' ? 'submit' : 'button';
  }
  if (attrs.disabled !== undefined && el instanceof HTMLButtonElement) {
    el.disabled = attrs.disabled;
  }
  if (el instanceof HTMLInputElement) {
    if (attrs.type) el.type = attrs.type;
    if (attrs.value !== undefined) el.value = attrs.value;
    if (attrs.placeholder) el.placeholder = attrs.placeholder;
  }
  if (attrs.ariaLabel) el.setAttribute('aria-label', attrs.ariaLabel);
  if (attrs.role) el.setAttribute('role', attrs.role);
  appendChildren(el, children);
  return el;
}

export function on(
  el: HTMLElement,
  event: string,
  handler: (e: Event) => void,
): HTMLElement {
  el.addEventListener(event, handler);
  return el;
}
