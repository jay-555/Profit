import { ChangeDetectionStrategy, Component, ElementRef, HostListener, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { NOTIFICATION_GROUPS, NotificationGroup, NotificationItem, NotificationService } from '../../core/notifications/notification.service';
import { SOUNDS, SoundName } from '../../core/notifications/notification-sounds';
import { ToastService } from './toast.service';

const TESTS: readonly { sound: SoundName; label: string }[] = [
  { sound: 'order', label: 'New order' }, { sound: 'kitchen', label: 'Kitchen ticket' }, { sound: 'ready', label: 'Food ready' },
  { sound: 'cancel', label: 'Cancellation' }, { sound: 'billing', label: 'Billing' }, { sound: 'soft', label: 'Other' }
];

export function ago(createdAt: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(createdAt)) / 60_000));
  if (minutes < 1) return 'now';
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`;
}

/** The bell at the top of every page, the list behind it, the pop-up cards and each person's sound choices. */
@Component({
  selector: 'app-notification-center',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './notification-center.component.html',
  styleUrl: './notification-center.component.css'
})
export class NotificationCenterComponent {
  readonly alerts = inject(NotificationService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly groups = NOTIFICATION_GROUPS;
  readonly tests = TESTS.filter(test => test.sound in SOUNDS);
  readonly open = signal(false);
  readonly tab = signal<'alerts' | 'settings'>('alerts');
  readonly now = signal(Date.now());
  readonly permission = signal(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);

  toggle(event: Event): void {
    event.stopPropagation();
    this.tab.set('alerts');
    this.now.set(Date.now());
    this.open.update(open => !open);
  }

  @HostListener('document:click', ['$event'])
  closeFromOutside(event: Event): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) this.open.set(false);
  }

  @HostListener('document:keydown.escape')
  close(): void {
    this.open.set(false);
  }

  age(item: NotificationItem): string {
    return ago(item.createdAt, this.now());
  }

  view(item: NotificationItem): void {
    this.open.set(false);
    void this.alerts.markRead([item.id]);
    void this.router.navigateByUrl(item.link);
  }

  setVolume(value: string): void {
    this.save({ ...this.alerts.settings(), volume: Number(value) });
    this.alerts.sounds.play('soft', Number(value));
  }

  setMuted(muted: boolean): void {
    this.save({ ...this.alerts.settings(), muted });
  }

  setGroup(group: NotificationGroup, choice: 'sound' | 'popup', on: boolean): void {
    const settings = this.alerts.settings();
    this.save({ ...settings, groups: { ...settings.groups, [group]: { ...settings.groups[group], [choice]: on } } });
  }

  async test(sound: SoundName): Promise<void> {
    await this.alerts.sounds.unlock();
    this.alerts.sounds.play(sound, this.alerts.settings().volume);
  }

  async allowSystemNotifications(): Promise<void> {
    if (typeof Notification !== 'undefined') this.permission.set(await Notification.requestPermission());
  }

  private save(settings: ReturnType<NotificationService['settings']>): void {
    void this.alerts.saveSettings(settings).then(saved => {
      if (!saved) this.toast.error('Your alert settings could not be saved. Check your connection and try again.');
    });
  }
}
