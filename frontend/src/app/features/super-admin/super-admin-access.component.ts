import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AdminRestaurantsService } from '../../core/admin/admin-restaurants.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { AdminAccess, AdminAccessChange } from '../../core/models/admin.models';
import { ModalComponent } from '../../shared/ui/modal.component';
import {
  ACTION_KEYS, AdminFeature, FEATURES, FEATURE_GROUPS, MENU_PREVIEW, PRESETS,
  countOn, describeActions, toggleAction, toggleFeature
} from './admin-features';

@Component({
  selector: 'app-super-admin-access',
  standalone: true,
  imports: [DatePipe, FormsModule, RouterLink, ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './super-admin-access.component.html',
  styleUrl: './super-admin-access.component.css'
})
export class SuperAdminAccessComponent implements OnInit {
  private readonly service = inject(AdminRestaurantsService);
  private readonly membershipId = inject(ActivatedRoute).snapshot.paramMap.get('membershipId') ?? '';
  private readonly page: ElementRef<HTMLElement> = inject(ElementRef);

  readonly groups = FEATURE_GROUPS;
  readonly presets = PRESETS;
  readonly featureCount = FEATURES.length;

  readonly access = signal<AdminAccess | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly saved = signal(false);
  readonly error = signal('');
  readonly tab = signal<'features' | 'history'>('features');
  readonly reviewing = signal(false);
  readonly reason = signal('');
  readonly opened = signal<ReadonlySet<string>>(new Set());
  readonly draft = signal<ReadonlySet<string>>(new Set());

  private readonly current = computed(() => new Set(this.access()?.admin.permissions ?? []));
  readonly turningOn = computed(() => ACTION_KEYS.filter(key => this.draft().has(key) && !this.current().has(key)));
  readonly turningOff = computed(() => ACTION_KEYS.filter(key => !this.draft().has(key) && this.current().has(key)));
  readonly changed = computed(() => this.turningOn().length + this.turningOff().length);
  readonly onList = computed(() => describeActions(new Set(this.turningOn()), () => false));
  readonly offList = computed(() => describeActions(new Set(this.turningOff()), item => countOn(item, this.draft()) === 0));

  readonly firstName = computed(() => this.access()?.admin.name.trim().split(/\s+/)[0] || 'this admin');
  readonly isAdminRole = computed(() => ['owner', 'admin'].includes(this.access()?.admin.role ?? ''));
  readonly roleLabel = computed(() => {
    const role = this.access()?.admin.role;
    return role === 'owner' ? 'Primary admin' : role === 'admin' ? 'Admin' : 'Staff';
  });
  readonly featuresOn = computed(() => FEATURES.filter(item => countOn(item, this.draft()) > 0).length);
  readonly menu = computed(() => MENU_PREVIEW.map(group => ({
    name: group.name,
    pages: group.pages.map(page => ({ name: page.name, open: page.needs.every(key => this.draft().has(key)) }))
  })));
  /** Nobody at the restaurant can undo this, so it is said before saving. */
  readonly risk = computed(() => {
    const access = this.access();
    if (!access?.onlyActiveOwner) return '';
    const off = this.turningOff();
    const lost = [off.includes('members:read') || off.includes('members:manage') ? 'Team' : '', off.includes('tenant:manage') ? 'Setup' : '']
      .filter(Boolean);
    if (!lost.length) return '';
    return `${this.firstName()} is the only primary admin at ${access.admin.tenantName}. Without ${lost.join(' and ')}, `
      + 'there may be nobody at the restaurant who can manage this. You can switch it back on here.';
  });

  async ngOnInit(): Promise<void> {
    await this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      this.show(await this.service.getAdminAccess(this.membershipId));
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  count(item: AdminFeature): number {
    return countOn(item, this.draft());
  }

  countLabel(item: AdminFeature): string {
    const count = this.count(item);
    return count === 0 ? 'Off' : count === item.actions.length ? 'On' : `${count} of ${item.actions.length}`;
  }

  isPreset(keys: ReadonlySet<string>): boolean {
    return ACTION_KEYS.every(key => keys.has(key) === this.draft().has(key));
  }

  switchFeature(item: AdminFeature): void {
    this.edit(toggleFeature(item, this.draft()));
  }

  switchAction(item: AdminFeature, key: string): void {
    this.edit(toggleAction(item, key, this.draft()));
  }

  edit(draft: ReadonlySet<string>): void {
    this.draft.set(draft);
    this.saved.set(false);
  }

  toggleOpen(item: AdminFeature): void {
    const next = new Set(this.opened());
    if (!next.delete(item.name)) next.add(item.name);
    this.opened.set(next);
  }

  discard(): void {
    this.draft.set(this.current());
  }

  startReview(): void {
    this.error.set('');
    this.reviewing.set(true);
  }

  async save(): Promise<void> {
    if (this.saving() || !this.changed()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      const changes = Object.fromEntries([
        ...this.turningOn().map(key => [key, true] as const),
        ...this.turningOff().map(key => [key, false] as const)
      ]);
      this.show(await this.service.updateAdminAccess(this.membershipId, changes, this.reason().trim() || null));
      this.reason.set('');
      this.reviewing.set(false);
      this.saved.set(true);
      this.page.nativeElement.scrollIntoView();
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  historyText(change: AdminAccessChange): string {
    const list = (verb: string, keys: string[]) => {
      const text = describeActions(new Set(keys), () => false).join('; ');
      return text ? `${verb} ${text}` : '';
    };
    return [list('Turned off', change.turnedOff), list('Turned on', change.turnedOn)].filter(Boolean).join('. ');
  }

  @HostListener('window:beforeunload', ['$event'])
  warnBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.changed()) event.preventDefault();
  }

  private show(access: AdminAccess): void {
    this.access.set(access);
    this.draft.set(this.current());
  }
}
