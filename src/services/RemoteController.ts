export type RemoteAction =
  | 'UP'
  | 'DOWN'
  | 'LEFT'
  | 'RIGHT'
  | 'ENTER'
  | 'BACK'
  | 'RED'     // EPG
  | 'GREEN'   // Favorite
  | 'YELLOW'  // Search / Info
  | 'BLUE'    // Settings
  | 'CH_UP'
  | 'CH_DOWN'
  | 'PLAY'
  | 'PAUSE'
  | 'PLAY_PAUSE'
  | 'FAST_FORWARD'
  | 'REWIND'
  | 'STOP'
  | 'NUMBER'
  | 'GUIDE'
  | 'INFO';

export interface RemoteEvent {
  action: RemoteAction;
  numberKey?: number;
  originalEvent: KeyboardEvent;
  stopDefaultNavigation?: () => void;
  readonly defaultPrevented?: boolean;
  stopPropagation?: () => void;
  readonly propagationStopped?: boolean;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [tabindex]:not([tabindex="-1"]), a[href], input:not([disabled]):not([type="hidden"]):not([type="file"]), select:not([disabled]), textarea:not([disabled]), .tv-focusable:not([disabled]), .tv-card-focus:not([disabled])';

function isFocusableCandidate(el: HTMLElement): boolean {
  if ((el as HTMLButtonElement | HTMLInputElement).disabled) return false;
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return false;
  if (el.tagName === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    if (type === 'hidden' || type === 'file') return false;
  }
  if (el.classList.contains('hidden')) return false;
  return true;
}

export class RemoteController {
  private listeners: ((event: RemoteEvent) => void)[] = [];
  private currentFocused: HTMLElement | null = null;
  private lastVisualFocused: HTMLElement | null = null;

  constructor() {
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleFocusIn = this.handleFocusIn.bind(this);
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.handleKeyDown, true);
      window.addEventListener('focusin', this.handleFocusIn, true);
    }
  }

  destroy() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.handleKeyDown, true);
      window.removeEventListener('focusin', this.handleFocusIn, true);
    }
    this.listeners = [];
  }

  subscribe(listener: (event: RemoteEvent) => void, prepend = false) {
    if (prepend) {
      this.listeners.unshift(listener);
    } else {
      this.listeners.push(listener);
    }
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  /**
   * Track which element received focus and update visual highlight
   */
  private handleFocusIn(e: FocusEvent) {
    const target = e.target as HTMLElement | null;
    if (target && target !== document.body) {
      this.currentFocused = target;
      this.applyVisualFocus(target);
    }
  }

  /**
   * O(1) visual focus highlight without DOM querySelectorAll traversal
   */
  applyVisualFocus(target: HTMLElement) {
    if (this.lastVisualFocused === target) return;
    if (this.lastVisualFocused) {
      this.lastVisualFocused.classList.remove('is-focused');
    }
    target.classList.add('is-focused');
    this.lastVisualFocused = target;
  }

  /**
   * Clear any tracked DOM focus highlight when a custom virtual-pane view takes over
   */
  clearVisualFocus() {
    if (this.lastVisualFocused) {
      this.lastVisualFocused.classList.remove('is-focused');
      this.lastVisualFocused = null;
    }
    this.currentFocused = null;
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body && active.tagName !== 'INPUT' && active.tagName !== 'TEXTAREA') {
      try {
        active.blur();
      } catch (_) {}
    }
  }

  /**
   * Directly dispatch simulated remote button clicks (from on-screen remote or touch)
   */
  emitSimulated(action: RemoteAction, numberKey?: number) {
    const fakeEvent = new KeyboardEvent('keydown', { key: action });
    let defaultPrevented = false;
    let propagationStopped = false;
    const remoteEvent: RemoteEvent = {
      action,
      numberKey,
      originalEvent: fakeEvent,
      stopDefaultNavigation: () => {
        defaultPrevented = true;
      },
      get defaultPrevented() {
        return defaultPrevented;
      },
      stopPropagation: () => {
        propagationStopped = true;
      },
      get propagationStopped() {
        return propagationStopped;
      },
    };

    const listenersSnapshot = [...this.listeners];
    for (let i = 0; i < listenersSnapshot.length; i++) {
      listenersSnapshot[i](remoteEvent);
      if (propagationStopped) {
        break;
      }
    }

    if (!defaultPrevented) {
      if (action === 'UP' || action === 'DOWN' || action === 'LEFT' || action === 'RIGHT') {
        this.navigate(action);
      } else if (action === 'ENTER') {
        this.triggerEnter();
      }
    }
  }

  private focusWinner(winner: HTMLElement) {
    // Batch all geometry reads BEFORE mutating focus/classes so Chromium performs zero layout thrashing
    const prev = document.activeElement as HTMLElement | null;
    const r = winner.getBoundingClientRect();
    const scrollParent = winner.closest<HTMLElement>('[data-tv-pane="content"], .overflow-y-auto');
    const pr = scrollParent ? scrollParent.getBoundingClientRect() : null;

    if (prev && prev !== winner && (prev.tagName === 'INPUT' || prev.tagName === 'TEXTAREA')) {
      try {
        prev.blur();
      } catch (_) {}
    }

    if (
      !winner.hasAttribute('tabindex') &&
      winner.tagName !== 'BUTTON' &&
      winner.tagName !== 'INPUT' &&
      winner.tagName !== 'SELECT' &&
      winner.tagName !== 'TEXTAREA' &&
      winner.tagName !== 'A'
    ) {
      winner.setAttribute('tabindex', '0');
    }

    this.currentFocused = winner;
    this.applyVisualFocus(winner);
    try {
      winner.focus({ preventScroll: true });
    } catch (_) {
      winner.focus();
    }

    // Instant deterministic scroll adjustment (avoids slow smooth-scroll animations on rapid D-pad repeats)
    if (scrollParent && pr) {
      const margin = 16;
      if (r.top < pr.top + margin) {
        scrollParent.scrollTop = Math.max(0, scrollParent.scrollTop - (pr.top + margin - r.top));
      } else if (r.bottom > pr.bottom - margin) {
        scrollParent.scrollTop += r.bottom - (pr.bottom - margin);
      }
    } else if (
      r.top < 0 ||
      r.bottom > window.innerHeight ||
      r.left < 0 ||
      r.right > window.innerWidth
    ) {
      try {
        winner.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'nearest' });
      } catch (_) {
        winner.scrollIntoView(false);
      }
    }
  }

  /**
   * Pane-aware, single-pass 2D Spatial Directional Navigation
   * Smoothly navigates buttons, inputs, and scrollable Settings panels.
   */
  navigate(direction: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT') {
    const activeEl = document.activeElement as HTMLElement | null;
    const current =
      activeEl && activeEl !== document.body && document.body.contains(activeEl)
        ? activeEl
        : this.currentFocused && document.body.contains(this.currentFocused)
        ? this.currentFocused
        : null;

    if (!current) {
      this.focusInitialElement();
      return;
    }

    // If modal is open, scope focus within that modal
    const modal = document.querySelector<HTMLElement>(
      '[role="dialog"], .tv-modal-container, div[class*="fixed inset-0"][class*="z-50"]'
    );
    const rootScope = modal || document.body;

    // Check if current element belongs to a dedicated pane (e.g. Settings sidebar vs Settings content)
    const currentPane = current.closest<HTMLElement>('[data-tv-pane]');
    const paneType = currentPane?.getAttribute('data-tv-pane');

    // Special case 1: Pressing RIGHT from a left sidebar pane jumps into the top-left primary control of the content pane
    if (paneType === 'sidebar' && direction === 'RIGHT') {
      const contentPane = rootScope.querySelector<HTMLElement>('[data-tv-pane="content"]');
      if (contentPane) {
        const primaryEl = contentPane.querySelector<HTMLElement>('[data-tv-primary-focus="true"]');
        if (primaryEl && isFocusableCandidate(primaryEl)) {
          const pr = primaryEl.getBoundingClientRect();
          if (pr.width > 0 && pr.height > 0) {
            this.focusWinner(primaryEl);
            return;
          }
        }

        const contentNodes = contentPane.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
        let bestEntry: HTMLElement | null = null;
        let bestEntryScore = Infinity;
        for (let i = 0; i < contentNodes.length; i++) {
          const el = contentNodes[i];
          if (!isFocusableCandidate(el)) continue;
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && r.top >= 0 && r.top < window.innerHeight) {
            const entryScore = r.top * 2.5 + r.left * 0.8;
            if (entryScore < bestEntryScore) {
              bestEntryScore = entryScore;
              bestEntry = el;
            }
          }
        }
        if (bestEntry) {
          this.focusWinner(bestEntry);
          return;
        }
      }
    }

    // Determine search container:
    // - UP / DOWN inside a [data-tv-pane] stays strictly inside that pane
    // - LEFT / RIGHT inside [data-tv-pane="content"] searches inside content first, then falls back to sidebar on LEFT
    const searchScope =
      currentPane && (direction === 'UP' || direction === 'DOWN' || paneType === 'content' || paneType === 'sidebar')
        ? currentPane
        : rootScope;

    const nodeList = searchScope.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
    if (nodeList.length === 0) return;

    const curRect = current.getBoundingClientRect();
    const curCx = curRect.left + curRect.width * 0.5;
    const curCy = curRect.top + curRect.height * 0.5;

    let bestCandidate: HTMLElement | null = null;
    let bestScore = Infinity;

    let fallbackCandidate: HTMLElement | null = null;
    let fallbackScore = Infinity;

    for (let i = 0; i < nodeList.length; i++) {
      const cand = nodeList[i];
      if (cand === current || !isFocusableCandidate(cand)) continue;

      const rect = cand.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;

      const candCx = rect.left + rect.width * 0.5;
      const candCy = rect.top + rect.height * 0.5;

      let dPrimary = 0;
      let dSecondary = 0;
      let isDirectional = false;

      switch (direction) {
        case 'UP': {
          const overlapX = Math.max(0, Math.min(curRect.right, rect.right) - Math.max(curRect.left, rect.left));
          if (rect.bottom <= curRect.top + 12 || (overlapX > 0 && candCy < curCy - 6)) {
            isDirectional = true;
            dPrimary = Math.max(0, curRect.top - rect.bottom);
            dSecondary = overlapX > 0 ? 0 : Math.min(Math.abs(curRect.left - rect.right), Math.abs(rect.left - curRect.right));
          }
          break;
        }
        case 'DOWN': {
          const overlapX = Math.max(0, Math.min(curRect.right, rect.right) - Math.max(curRect.left, rect.left));
          if (rect.top >= curRect.bottom - 12 || (overlapX > 0 && candCy > curCy + 6)) {
            isDirectional = true;
            dPrimary = Math.max(0, rect.top - curRect.bottom);
            dSecondary = overlapX > 0 ? 0 : Math.min(Math.abs(curRect.left - rect.right), Math.abs(rect.left - curRect.right));
          }
          break;
        }
        case 'LEFT': {
          const overlapY = Math.max(0, Math.min(curRect.bottom, rect.bottom) - Math.max(curRect.top, rect.top));
          if (rect.right <= curRect.left + 12 || (overlapY > 0 && candCx < curCx - 6)) {
            if (paneType === 'content' && overlapY <= 0 && Math.abs(candCy - curCy) > 36) {
              isDirectional = false;
            } else {
              isDirectional = true;
              dPrimary = Math.max(0, curRect.left - rect.right);
              dSecondary = overlapY > 0 ? 0 : Math.min(Math.abs(curRect.top - rect.bottom), Math.abs(rect.top - curRect.bottom));
            }
          }
          break;
        }
        case 'RIGHT': {
          const overlapY = Math.max(0, Math.min(curRect.bottom, rect.bottom) - Math.max(curRect.top, rect.top));
          if (rect.left >= curRect.right - 12 || (overlapY > 0 && candCx > curCx + 6)) {
            if (paneType === 'content' && overlapY <= 0 && Math.abs(candCy - curCy) > 36) {
              isDirectional = false;
            } else {
              isDirectional = true;
              dPrimary = Math.max(0, rect.left - curRect.right);
              dSecondary = overlapY > 0 ? 0 : Math.min(Math.abs(curRect.top - rect.bottom), Math.abs(rect.top - curRect.bottom));
            }
          }
          break;
        }
      }

      if (isDirectional) {
        const score =
          direction === 'UP' || direction === 'DOWN'
            ? dPrimary * 3.5 + dSecondary * 0.45
            : dPrimary + dSecondary * 2.2;
        if (score < bestScore) {
          bestScore = score;
          bestCandidate = cand;
        }
      } else if (!bestCandidate && paneType !== 'content' && paneType !== 'sidebar') {
        const dx = candCx - curCx;
        const dy = candCy - curCy;
        let inSector = false;
        if (direction === 'UP' && dy < -5) inSector = true;
        else if (direction === 'DOWN' && dy > 5) inSector = true;
        else if (direction === 'LEFT' && dx < -5) inSector = true;
        else if (direction === 'RIGHT' && dx > 5) inSector = true;

        if (inSector) {
          const distSq = dx * dx + dy * dy;
          if (distSq < fallbackScore) {
            fallbackScore = distSq;
            fallbackCandidate = cand;
          }
        }
      }
    }

    const winner = bestCandidate || fallbackCandidate;

    if (winner) {
      this.focusWinner(winner);
      return;
    }

    // Special case 2: Pressing LEFT at the left edge of [data-tv-pane="content"] returns to the active item in [data-tv-pane="sidebar"]
    if (paneType === 'content' && direction === 'LEFT') {
      const sidebarPane = rootScope.querySelector<HTMLElement>('[data-tv-pane="sidebar"]');
      if (sidebarPane) {
        const activeSidebarBtn =
          sidebarPane.querySelector<HTMLElement>('[data-tv-active="true"]') ||
          sidebarPane.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
        if (activeSidebarBtn && isFocusableCandidate(activeSidebarBtn)) {
          this.focusWinner(activeSidebarBtn);
          return;
        }
      }
    }
  }

  /**
   * Triggers click/activation on currently focused element or sets initial focus
   */
  triggerEnter(): void {
    const active = (document.activeElement as HTMLElement) || this.currentFocused;
    if (active && active !== document.body) {
      if (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') {
        active.focus();
      } else {
        active.click();
      }
    } else {
      this.focusInitialElement();
    }
  }

  /**
   * Automatically sets focus on the initial active item ([data-tv-autofocus] or active tab)
   */
  focusInitialElement(): HTMLElement | null {
    const modal = document.querySelector<HTMLElement>(
      '[role="dialog"], .tv-modal-container, div[class*="fixed inset-0"][class*="z-50"]'
    );
    const container = modal || document.body;

    // Fast path 1: check explicit [data-tv-autofocus="true"]
    const autoFocusEl = container.querySelector<HTMLElement>('[data-tv-autofocus="true"]');
    if (autoFocusEl && isFocusableCandidate(autoFocusEl)) {
      const r = autoFocusEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        this.focusWinner(autoFocusEl);
        return autoFocusEl;
      }
    }

    // Fast path 2: check [data-tv-active="true"]
    const activeEl = container.querySelector<HTMLElement>('[data-tv-active="true"]');
    if (activeEl && isFocusableCandidate(activeEl)) {
      const r = activeEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        this.focusWinner(activeEl);
        return activeEl;
      }
    }

    const nodeList = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
    let preferred: HTMLElement | null = null;
    let firstVisible: HTMLElement | null = null;

    for (let i = 0; i < nodeList.length; i++) {
      const el = nodeList[i];
      if (!isFocusableCandidate(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (!firstVisible) firstVisible = el;
      if (el.classList.contains('bg-[var(--tv-accent)]')) {
        preferred = el;
        break;
      }
    }

    const target = preferred || firstVisible;
    if (target) {
      this.focusWinner(target);
      return target;
    }
    return null;
  }

  private handleKeyDown(e: KeyboardEvent) {
    const code = e.keyCode || e.which;
    const active = document.activeElement as HTMLElement | null;
    const isTextInput =
      !!active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA');

    if (isTextInput) {
      if (code === 37 || code === 39) {
        return;
      }
      if (code === 8 || (code >= 48 && code <= 90) || (code >= 96 && code <= 111) || code >= 186) {
        if (code !== 461 && code !== 403 && code !== 404 && code !== 405 && code !== 406) {
          return;
        }
      }
      if (code === 13) {
        return;
      }
    }

    let action: RemoteAction | null = null;
    let numberKey: number | undefined;

    switch (code) {
      // D-Pad
      case 38: // Up
        action = 'UP';
        break;
      case 40: // Down
        action = 'DOWN';
        break;
      case 37: // Left
        action = 'LEFT';
        break;
      case 39: // Right
        action = 'RIGHT';
        break;

      // OK / Enter
      case 13:
        action = 'ENTER';
        break;

      // WebOS Return / Back / Esc
      case 461: // webOS Back
      case 10009: // Tizen / SmartTV Back
      case 27: // Escape
      case 8: // Backspace (when not in text input)
        action = 'BACK';
        break;

      // Color Keys
      case 403: // Red
      case 112: // F1
        action = 'RED';
        break;
      case 404: // Green
      case 113: // F2
        action = 'GREEN';
        break;
      case 405: // Yellow
      case 114: // F3
        action = 'YELLOW';
        break;
      case 406: // Blue
      case 115: // F4
        action = 'BLUE';
        break;

      // Channel Step
      case 33: // PageUp
      case 427: // webOS ChUp
        action = 'CH_UP';
        break;
      case 34: // PageDown
      case 428: // webOS ChDown
        action = 'CH_DOWN';
        break;

      // Media Keys
      case 415: // Play
        action = 'PLAY';
        break;
      case 19: // Pause
        action = 'PAUSE';
        break;
      case 179: // Play/Pause
      case 32: // Space
        if (isTextInput && code === 32) return;
        action = 'PLAY_PAUSE';
        break;
      case 413: // Stop
        action = 'STOP';
        break;
      case 417: // FF
        action = 'FAST_FORWARD';
        break;
      case 412: // RW
        action = 'REWIND';
        break;

      // Guide / Info
      case 458: // Guide
        action = 'GUIDE';
        break;
      case 457: // Info
        action = 'INFO';
        break;

      default:
        // Number keys 0-9
        if (code >= 48 && code <= 57) {
          action = 'NUMBER';
          numberKey = code - 48;
        } else if (code >= 96 && code <= 105) {
          action = 'NUMBER';
          numberKey = code - 96;
        }
        break;
    }

    if (action) {
      if (['UP', 'DOWN', 'LEFT', 'RIGHT', 'BACK', 'CH_UP', 'CH_DOWN', 'PLAY_PAUSE'].includes(action)) {
        e.preventDefault();
      }

      let defaultPrevented = false;
      let propagationStopped = false;
      const remoteEvent: RemoteEvent = {
        action: action!,
        numberKey,
        originalEvent: e,
        stopDefaultNavigation: () => {
          defaultPrevented = true;
        },
        get defaultPrevented() {
          return defaultPrevented;
        },
        stopPropagation: () => {
          propagationStopped = true;
        },
        get propagationStopped() {
          return propagationStopped;
        },
      };

      const listenersSnapshot = [...this.listeners];
      for (let i = 0; i < listenersSnapshot.length; i++) {
        listenersSnapshot[i](remoteEvent);
        if (propagationStopped) {
          break;
        }
      }

      if (!defaultPrevented) {
        if (action === 'UP' || action === 'DOWN' || action === 'LEFT' || action === 'RIGHT') {
          this.navigate(action);
        } else if (action === 'ENTER') {
          this.triggerEnter();
        }
      }
    }
  }
}

export const globalRemote = new RemoteController();
