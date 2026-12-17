import {Directive, ElementRef, inject, OnDestroy, AfterViewInit} from '@angular/core';

@Directive({selector:'[appWaiterTools]', standalone:true})
export class WaiterToolsDirective implements AfterViewInit, OnDestroy {
  private readonly tools = inject(ElementRef<HTMLElement>).nativeElement;
  private observer?: ResizeObserver;
  private readonly update = () => {
    const workspace = this.tools.parentElement;
    if (!workspace) return;
    const height = this.tools.offsetHeight;
    const viewport = window.visualViewport?.height ?? window.innerHeight;
    // Keep enough room for the focused field when the software keyboard opens.
    const pinned = height > 0 && height <= viewport * 0.4;
    this.tools.classList.toggle('in-flow', !pinned);
    const offset = pinned && getComputedStyle(this.tools).position === 'sticky' ? height + 12 : 12;
    workspace.style.setProperty('--waiter-clearance', offset + 'px');
  };

  ngAfterViewInit() {
    this.observer = new ResizeObserver(this.update);
    this.observer.observe(this.tools);
    window.visualViewport?.addEventListener('resize', this.update);
    window.addEventListener('resize', this.update);
    this.update();
  }

  ngOnDestroy() {
    this.observer?.disconnect();
    window.visualViewport?.removeEventListener('resize', this.update);
    window.removeEventListener('resize', this.update);
    this.tools.parentElement?.style.removeProperty('--waiter-clearance');
  }
}
