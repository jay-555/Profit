import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MenuSetupComponent } from './menu-setup.component';

describe('MenuSetupComponent', () => {
  let fixture: ComponentFixture<MenuSetupComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MenuSetupComponent]
    }).compileComponents();

    fixture = TestBed.createComponent(MenuSetupComponent);
    fixture.detectChanges();
  });

  it('shows an empty menu', () => {
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Menu Setup');
    expect(text).toContain('No menu yet');
  });
});
