import { Component, OnInit, inject, output, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { Outlet, UpsertOutletRequest } from '../menu/models/menu.models';

@Component({
  selector: 'app-outlet-editor',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './outlet-editor.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: [`
    .outlet-list { list-style: none; padding: 0; margin: 16px 0 0; }
    .outlet-list li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 0; border-top: 1px solid var(--border-hairline); }
    .outlet-list small { display: block; color: var(--ink-muted); }
  `]
})
export class OutletEditorComponent implements OnInit {
  private readonly api = inject(MenuApiService);
  readonly outletsChanged = output<void>();
  readonly outlets = signal<Outlet[]>([]);
  readonly loading = signal(true);
  readonly loaded = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly success = signal<string | null>(null);
  readonly editingId = signal<string | null>(null);
  form: UpsertOutletRequest = { name: '', code: '', isActive: true };

  ngOnInit(): void { void this.load(); }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.outlets.set(await this.api.getOutlets());
      this.loaded.set(true);
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  edit(outlet: Outlet): void {
    this.editingId.set(outlet.id);
    this.form = { name: outlet.name, code: outlet.code ?? '', isActive: outlet.isActive };
    this.success.set(null);
    this.error.set(null);
  }

  reset(): void {
    this.editingId.set(null);
    this.form = { name: '', code: '', isActive: true };
  }

  async save(): Promise<void> {
    if (this.saving() || !this.loaded()) return;
    const name = this.form.name.trim();
    this.error.set(null);
    this.success.set(null);
    if (!name) { this.error.set('Outlet name is required.'); return; }
    const request = { ...this.form, name, code: this.form.code?.trim() || null };
    const id = this.editingId();
    this.saving.set(true);
    try {
      const saved = id ? await this.api.updateOutlet(id, request) : await this.api.createOutlet(request);
      this.outlets.update(items => id ? items.map(item => item.id === id ? saved : item) : [...items, saved]);
      this.reset();
      this.success.set(id ? 'Outlet updated.' : 'Outlet added.');
      this.outletsChanged.emit();
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }
}
