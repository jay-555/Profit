import { Component, inject } from '@angular/core';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
@Component({
 selector: 'app-outlet-context-selector', standalone: true,
 template: `<div class="desk-header-side" style="min-width:0;flex-wrap:wrap">
 <label for="context-outlet">Outlet</label>
 <select id="context-outlet" class="desk-input" style="max-width:180px" [value]="context.selected()?.id ?? ''" [disabled]="context.loading() || context.blocked()" (change)="context.choose($any($event.target).value)">
 <option value="">Select outlet</option>
 @for (item of context.choices(); track item.id) { <option [value]="item.id">{{item.name}}</option> }
 </select>
 @if (context.error()) { <button type="button" (click)="context.reload()" [disabled]="context.blocked() || context.loading()">Retry outlets</button> }
 @if (context.blocked()) { <span class="book-note">Finish current edits first</span> }
 </div>`
})
export class OutletContextSelectorComponent { readonly context = inject(OutletSelectionService); }
