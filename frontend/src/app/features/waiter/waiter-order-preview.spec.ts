import { validWaiterOrderDetails,validWaiterTickets } from './waiter-order-preview';
import { OrderDetails,OrderHeader } from '../../core/models/order.models';
describe('Waiter order preview contract',()=>{
 const id=(n:number)=>'70000000-0000-0000-0000-'+String(n).padStart(12,'0');
 const order:OrderHeader={id:id(1),sessionId:id(2),status:'confirmed',currency:'INR',version:3};
 const details:OrderDetails={order,subtotal:260,items:[{id:id(3),menuItemId:id(4),variantId:id(5),itemName:'Paneer',variantName:'Large',taxCategory:'GST',unitPrice:125,quantity:2,notes:'Less spicy',modifiers:[{id:id(6),groupName:'Extras',optionName:'Cheese',unitPrice:5}],lineTotal:260}]};
 it('accepts stored variant, modifier, quantity and notes',()=>expect(validWaiterOrderDetails(details,order)).toBeTrue());
 it('rejects foreign session, duplicate item, invalid quantity or modifier',()=>{
   for(const value of [{...details,order:{...order,sessionId:id(9)}},{...details,items:[details.items[0],details.items[0]]},{...details,items:[{...details.items[0],quantity:0}]},{...details,items:[{...details.items[0],modifiers:[{...details.items[0].modifiers[0],unitPrice:-1}]}]}])expect(validWaiterOrderDetails(value,order)).toBeFalse();
 });
 it('validates order-level tickets including empty and duplicate states',()=>{
   const ticket={id:id(7),stationId:id(8),stationName:'Hot kitchen',status:'served',version:1};
   expect(validWaiterTickets([])).toBeTrue();expect(validWaiterTickets([ticket])).toBeTrue();
   expect(validWaiterTickets([ticket,ticket])).toBeFalse();expect(validWaiterTickets([{...ticket,status:'unknown'}])).toBeFalse();
 });
});
