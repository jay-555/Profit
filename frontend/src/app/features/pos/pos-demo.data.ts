// Synthetic, immutable catalogue. No restaurant data or API dependency.
export interface DemoItem { id: string; name: string; category: string; price: number; veg: boolean; variants?: readonly {name:string; price:number}[]; extras?: readonly {name:string; price:number}[]; unavailable?: boolean; }
export const DEMO_MENU: readonly DemoItem[] = [
 {id:'paneer',name:'Paneer Butter Masala',category:'Main course',price:240,veg:true,variants:[{name:'Regular',price:240},{name:'Large',price:320}],extras:[{name:'Extra paneer',price:60},{name:'Extra butter',price:20}]},
 {id:'dal',name:'Dal Makhani',category:'Main course',price:190,veg:true},
 {id:'chicken',name:'Butter Chicken',category:'Main course',price:320,veg:false},
 {id:'tikka',name:'Paneer Tikka',category:'Starters',price:220,veg:true},
 {id:'samosa',name:'Samosa',category:'Starters',price:40,veg:true},
 {id:'naan',name:'Butter Naan',category:'Breads',price:45,veg:true},
 {id:'roti',name:'Tandoori Roti',category:'Breads',price:25,veg:true},
 {id:'rice',name:'Jeera Rice',category:'Rice & Biryani',price:150,veg:true},
 {id:'biryani',name:'Chicken Biryani',category:'Rice & Biryani',price:280,veg:false},
 {id:'lassi',name:'Sweet Lassi',category:'Beverages',price:90,veg:true},
 {id:'tea',name:'Masala Chai',category:'Beverages',price:50,veg:true},
 {id:'gulab',name:'Gulab Jamun',category:'Desserts',price:80,veg:true,unavailable:true}
];
export interface DemoLine { key:string; itemId:string; name:string; variant:string; extras:readonly string[]; unit:number; quantity:number; notes:string; }
export function addDemoLine(lines:readonly DemoLine[], item:DemoItem, variantIndex=0, extras:readonly string[]=[]): DemoLine[] {
 if(item.unavailable) return [...lines];
 const variant=item.variants?.[variantIndex];
 if(item.variants && !variant) return [...lines];
 const selected=(item.extras??[]).filter(e=>extras.includes(e.name));
 const key=JSON.stringify([item.id,variant?.name??'',selected.map(e=>e.name)]);
 const existing=lines.find(l=>l.key===key);
 if(existing) return lines.map(l=>l.key===key?{...l,quantity:Math.min(99,l.quantity+1)}:l);
 return [...lines,{key,itemId:item.id,name:item.name,variant:variant?.name??'',extras:selected.map(e=>e.name),unit:(variant?.price??item.price)+selected.reduce((s,e)=>s+e.price,0),quantity:1,notes:''}];
}
