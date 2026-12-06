import { validTickets } from './kot-dispatch.component';
describe('Kitchen dispatch response validation',()=>{
 const ticket={id:'10000000-0000-0000-0000-000000000001',stationId:'20000000-0000-0000-0000-000000000001',stationName:'Kitchen',status:'queued',version:0};
 it('accepts a valid ticket',()=>expect(validTickets([ticket])).toBeTrue());
 it('rejects empty and malformed responses',()=>{for(const value of [null,{},[],[null],[{...ticket,id:'bad'}],[{...ticket,stationName:' '}],[{...ticket,status:'unknown'}],[{...ticket,version:-1}],[{...ticket,version:0.5}]])expect(validTickets(value)).toBeFalse();});
 it('rejects duplicate ticket and station identities',()=>{expect(validTickets([ticket,ticket])).toBeFalse();expect(validTickets([ticket,{...ticket,id:'10000000-0000-0000-0000-000000000002'}])).toBeFalse();});
});
