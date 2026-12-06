import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DiningFloor } from '../../core/models/dining-setup.models';
import { DiningSetupService } from '../../core/tenant/dining-setup.service';
import { TableSetupComponent } from './table-setup.component';

describe('TableSetupComponent', () => {
  let fixture: ComponentFixture<TableSetupComponent>;
  let dining: jasmine.SpyObj<DiningSetupService>;

  const floor: DiningFloor = {
    areas: [
      {
        id: 'area-1',
        name: 'Ground Floor',
        tables: [
          { id: 't1', label: '1', seats: 4 },
          { id: 't2', label: '2', seats: 6 }
        ]
      }
    ]
  };

  beforeEach(async () => {
    dining = jasmine.createSpyObj('DiningSetupService', [
      'get', 'addArea', 'renameArea', 'deleteArea', 'addTable', 'updateTable', 'deleteTable', 'addTables'
    ]);
    dining.get.and.resolveTo({ areas: [] });

    await TestBed.configureTestingModule({
      imports: [TableSetupComponent],
      providers: [{ provide: DiningSetupService, useValue: dining }]
    }).compileComponents();

    fixture = TestBed.createComponent(TableSetupComponent);
  });

  it('shows an empty floor and zero totals', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Total areas');
    expect(text).toContain('No dining areas yet');
    expect(text).toContain('Add Area');
    expect(fixture.nativeElement.querySelector('.table-summary')?.textContent).toContain('0');
  });

  it('summarises the loaded tables', async () => {
    dining.get.and.resolveTo(floor);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const summary = fixture.nativeElement.querySelector('.table-summary').textContent as string;
    expect(summary).toContain('1');
    expect(summary).toContain('2');
    expect(summary).toContain('10');
    expect(fixture.nativeElement.textContent).toContain('Ground Floor');
    expect(fixture.nativeElement.textContent).toContain('2 tables · 10 seats');
    expect(fixture.nativeElement.querySelectorAll('.table-add-card').length).toBe(1);
  });

  it('opens add table from the dotted card in that area', async () => {
    dining.get.and.resolveTo(floor);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const card: HTMLButtonElement = fixture.nativeElement.querySelector('.table-add-card');
    card.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Add table');
    expect(fixture.componentInstance.tableAreaId).toBe('area-1');
  });

  it('uses the singular when an area has one table', async () => {
    dining.get.and.resolveTo({
      areas: [{ id: 'area-1', name: 'Rooftop', tables: [{ id: 't1', label: '1', seats: 1 }] }]
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('1 table · 1 seat');
  });

  it('previews a bulk range before creating tables', async () => {
    dining.get.and.resolveTo(floor);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    fixture.componentInstance.openBulk('area-1');
    fixture.componentInstance.bulkStart = 1;
    fixture.componentInstance.bulkEnd = 12;
    fixture.componentInstance.bulkSeats = 4;
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('12 tables · 48 seats');
    expect(dining.addTables).not.toHaveBeenCalled();
  });

  it('keeps the add-table dialog open when the number is already used', async () => {
    dining.get.and.resolveTo(floor);
    dining.addTable.and.rejectWith(new HttpErrorResponse({
      status: 409,
      error: { detail: 'A table with this number already exists.' }
    }));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    fixture.componentInstance.openAddTable('area-1');
    fixture.componentInstance.tableLabel = '1';
    await fixture.componentInstance.saveTable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('A table with this number already exists.');
    expect(fixture.componentInstance.dialog()?.type).toBe('add-table');
    expect(fixture.componentInstance.tableLabel).toBe('1');
  });

  it('keeps the explanation when an area still has tables', async () => {
    dining.get.and.resolveTo(floor);
    dining.deleteArea.and.rejectWith(new HttpErrorResponse({
      status: 409,
      error: { detail: 'Delete the tables in this area, or edit them onto another area, before deleting it.' }
    }));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    fixture.componentInstance.openDeleteArea(floor.areas[0]);
    await fixture.componentInstance.confirmDeleteArea();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('edit them onto another area');
    expect(fixture.componentInstance.dialog()?.type).toBe('delete-area');
  });
});
