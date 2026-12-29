import { Directive, ElementRef, Injectable, OnDestroy, OnInit, afterRenderEffect, computed, inject, signal } from '@angular/core';

/** Below this width the desk header has no room for a page's own buttons, so they stay in the page. */
const WIDE = '(min-width: 1100px)';

/** A place in the desk header where one page can put its title and buttons, so staff see one header instead of two. */
@Injectable({ providedIn: 'root' })
export class HeaderSlot {
  readonly element = signal<HTMLElement | null>(null);
  private readonly media = typeof matchMedia === 'function' ? matchMedia(WIDE) : null;
  readonly wide = signal(this.media?.matches ?? false);
  readonly active = computed(() => !!this.element() && this.wide());

  constructor() {
    this.media?.addEventListener('change', e => this.wide.set(e.matches));
  }
}

/** Marks the slot itself, in the desk header. */
@Directive({ selector: '[appHeaderSlot]', standalone: true })
export class HeaderSlotDirective implements OnInit, OnDestroy {
  private readonly slot = inject(HeaderSlot);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  ngOnInit() { this.slot.element.set(this.host); }
  ngOnDestroy() { if (this.slot.element() === this.host) this.slot.element.set(null); }
}

/** Shows its element in the desk header when there is one and room for it, and where it was written otherwise. */
@Directive({ selector: '[appInDeskHeader]', standalone: true })
export class InDeskHeaderDirective implements OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly home = document.createComment('in desk header');

  constructor() {
    const slot = inject(HeaderSlot);
    afterRenderEffect(() => {
      const target = slot.active() ? slot.element() : null;
      if (target) {
        if (this.host.parentNode === target) return;
        if (!this.home.parentNode) this.host.before(this.home);
        target.appendChild(this.host);
      } else if (this.home.parentNode) {
        this.home.after(this.host);
        this.home.remove();
      }
    });
  }

  ngOnDestroy() {
    this.host.remove();
    this.home.remove();
  }
}
