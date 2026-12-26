import { TestBed } from '@angular/core/testing';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { OutletEditorComponent } from './outlet-editor.component';
import { Outlet } from '../menu/models/menu.models';

describe('OutletEditorComponent', () => {
  const outlet: Outlet = { id: '1', tenantId: 't', name: 'Main', code: null, isActive: false, createdAt: '', updatedAt: '' };
  function setup() {
    const api = jasmine.createSpyObj<MenuApiService>('MenuApiService', ['getOutlets', 'createOutlet', 'updateOutlet']);
    api.getOutlets.and.resolveTo([outlet]);
    TestBed.configureTestingModule({ imports: [OutletEditorComponent], providers: [{ provide: MenuApiService, useValue: api }] });
    const fixture = TestBed.createComponent(OutletEditorComponent);
    return { api, fixture, component: fixture.componentInstance };
  }

  it('loads outlets and preserves inactive status when editing', async () => {
    const { api, component } = setup();
    await component.load();
    component.edit(outlet);
    component.form.name = ' Main hall ';
    api.updateOutlet.and.resolveTo({ ...outlet, name: 'Main hall' });
    await component.save();
    expect(api.updateOutlet).toHaveBeenCalledWith('1', { name: 'Main hall', code: null, isActive: false });
    expect(component.outlets()[0].name).toBe('Main hall');
    expect(component.editingId()).toBeNull();
  });

  it('creates an active outlet and notifies the parent', async () => {
    const { api, component } = setup();
    await component.load();
    const changed = jasmine.createSpy('changed');
    component.outletsChanged.subscribe(changed);
    component.form.name = 'Terrace';
    api.createOutlet.and.resolveTo({ ...outlet, id: '2', name: 'Terrace', isActive: true });
    await component.save();
    expect(api.createOutlet).toHaveBeenCalledWith({ name: 'Terrace', code: null, isActive: true });
    expect(component.outlets().length).toBe(2);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('rejects whitespace and retains the form on API failure', async () => {
    const { api, component } = setup();
    await component.load();
    component.form.name = '  ';
    await component.save();
    expect(api.createOutlet).not.toHaveBeenCalled();
    component.form.name = 'Terrace';
    api.createOutlet.and.rejectWith(new Error('Duplicate code'));
    await component.save();
    expect(component.error()).toBe('Duplicate code');
    expect(component.form.name).toBe('Terrace');
    expect(component.saving()).toBeFalse();
  });

  it('supports retry after a failed initial load', async () => {
    const { api, component } = setup();
    api.getOutlets.and.rejectWith(new Error('Unavailable'));
    await component.load();
    expect(component.loaded()).toBeFalse();
    expect(component.error()).toBe('Unavailable');
    api.getOutlets.and.resolveTo([]);
    await component.load();
    expect(component.loaded()).toBeTrue();
    expect(component.outlets()).toEqual([]);
  });
});
