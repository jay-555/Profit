import { canGroupChange, groupCapacity } from './live-table-actions';
import { LiveTable } from '../../core/tenant/live-tables.service';
describe('group actions',()=>{
 const a:LiveTable={tableId:'a',areaId:'floor',areaName:'Floor',label:'A',seats:4,status:'occupied',version:1,sessionId:'s',guestCount:4};
 const b:LiveTable={...a,tableId:'b',seats:2,status:'available',sessionId:null,guestCount:null};
 const linked:LiveTable={...b,status:'occupied',sessionId:'s',guestCount:4};
 it('merges available tables but rejects insufficient transfer capacity',()=>{expect(canGroupChange([a,b],a,'merge',b)).toBeTrue();expect(canGroupChange([a,b],a,'transfer',b)).toBeFalse();});
 it('validates remaining capacity and final table',()=>{expect(groupCapacity([a,linked],a)).toBe(6);expect(canGroupChange([a,linked],a,'release')).toBeFalse();expect(canGroupChange([a,linked],linked,'release')).toBeTrue();expect(canGroupChange([a],a,'release')).toBeFalse();});
 it('rejects occupied destination and inconsistent guest counts',()=>{expect(canGroupChange([a,linked],a,'merge',linked)).toBeFalse();expect(canGroupChange([a,{...linked,guestCount:3},b],a,'merge',b)).toBeFalse();});
});
