import { canChange } from './live-table-actions';
import { LiveTable } from '../../core/tenant/live-tables.service';
describe('live table actions',()=>{
 const table:LiveTable={tableId:'t',areaId:'a',areaName:'Floor',label:'T1',seats:4,status:'available',version:0,sessionId:null,guestCount:null};
 it('validates guest capacity and integers',()=>{expect(canChange(table,'open',4)).toBeTrue();for(const n of [0,5,1.5,NaN])expect(canChange(table,'open',n)).toBeFalse();});
 it('rejects inconsistent sessions',()=>{expect(canChange({...table,sessionId:'s'},'open',1)).toBeFalse();expect(canChange({...table,status:'occupied'},'close',1)).toBeFalse();});
 it('permits close and ready only in valid states',()=>{expect(canChange({...table,status:'occupied',sessionId:'s'},'close',1)).toBeTrue();expect(canChange({...table,status:'cleaning'},'ready',1)).toBeTrue();expect(canChange(table,'ready',1)).toBeFalse();});
 it('rejects invalid versions',()=>expect(canChange({...table,version:-1},'open',1)).toBeFalse());
});
