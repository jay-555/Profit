import { Component, input, output, ChangeDetectionStrategy } from '@angular/core';
@Component({
 selector:'app-page-state', standalone:true,
 template:`<section class="book-card" [attr.aria-busy]="kind() === 'loading'">
 @if (kind() === 'loading') {
 <p role="status">{{ heading() }}</p>
 <div aria-hidden="true" class="skeleton">@for (row of [1,2,3]; track row) { <span></span> }</div>
 } @else {
 <div [attr.role]="kind() === 'error' ? 'alert' : 'status'"><h2>{{ heading() }}</h2><p class="book-note">{{ detail() }}</p></div>
 @if (actionLabel()) { <div class="book-actions"><button type="button" (click)="action.emit()">{{ actionLabel() }}</button></div> }
 }
 </section>`,
 changeDetection: ChangeDetectionStrategy.Eager,
 styles:[`.skeleton{display:grid;gap:10px}.skeleton span{height:36px;border-radius:6px;background:var(--bg-muted,#ece7dc)}`]
})
export class PageStateComponent {
 readonly kind = input.required<'loading'|'error'|'empty'>();
 readonly heading = input.required<string>();
 readonly detail = input('');
 readonly actionLabel = input('');
 readonly action = output<void>();
}
