/* ==========================================================================
   HospitalityOS — Interactive Sample Slice Prototype
   No external frameworks; deterministic local state for visual & UX review.
   ========================================================================== */

(function () {
  'use strict';

  // --- Unified 1.75px Stroke SVG Icon Set (Zero Emojis) ---
  const ICONS = {
    menu: '<line x1="4" x2="20" y1="7" y2="7"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="17" y2="17"/>',
    x: '<line x1="18" x2="6" y1="6" y2="18"/><line x1="6" x2="18" y1="18" y2="6"/>',
    search: '<circle cx="11" cy="11" r="7.5"/><line x1="20.5" x2="16.4" y1="20.5" y2="16.4"/>',
    dashboard: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
    pos: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/><path d="m7 9 2.5 2.5L15 6"/>',
    orders: '<path d="M16 2H8a2 2 0 0 0-2 2v16l3-2 3 2 3-2 3 2V4a2 2 0 0 0-2-2Z"/><line x1="9.5" x2="14.5" y1="8" y2="8"/><line x1="9.5" x2="14.5" y1="12" y2="12"/>',
    kds: '<rect width="18" height="16" x="3" y="4" rx="2"/><line x1="3" x2="21" y1="9" y2="9"/><line x1="9" x2="9" y1="20" y2="9"/>',
    tables: '<rect width="16" height="10" x="4" y="7" rx="1.5"/><line x1="8" x2="8" y1="4" y2="7"/><line x1="16" x2="16" y1="4" y2="7"/><line x1="8" x2="8" y1="17" y2="20"/><line x1="16" x2="16" y1="17" y2="20"/>',
    utensils: '<path d="M4 3v7a3 3 0 0 0 3 3h1v8"/><path d="M8 3v5"/><path d="M12 3v5"/><path d="M17 3v18"/><path d="M17 3c2.2 0 3 2.5 3 5.5S19.2 13 17 13"/>',
    inventory: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><line x1="12" x2="12" y1="22" y2="12"/>',
    bed: '<path d="M2 5v14"/><path d="M2 9h18a2 2 0 0 1 2 2v8"/><path d="M2 16h20"/><path d="M6 9v7"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    reports: '<line x1="18" x2="18" y1="20" y2="10"/><line x1="12" x2="12" y1="20" y2="4"/><line x1="6" x2="6" y1="20" y2="14"/>',
    pin: '<path d="M12 21s-6-5.33-6-10a6 6 0 1 1 12 0c0 4.67-6 10-6 10Z"/><circle cx="12" cy="11" r="2"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    chevronDown: '<polyline points="6 9 12 15 18 9"/>',
    chevronRight: '<polyline points="9 18 15 12 9 6"/>',
    plus: '<line x1="12" x2="12" y1="5" y2="19"/><line x1="5" x2="19" y1="12" y2="12"/>',
    minus: '<line x1="5" x2="19" y1="12" y2="12"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79Z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><line x1="12" x2="12" y1="2" y2="4"/><line x1="12" x2="12" y1="20" y2="22"/><line x1="4.93" x2="6.34" y1="4.93" y2="6.34"/><line x1="17.66" x2="19.07" y1="17.66" y2="19.07"/><line x1="2" x2="4" y1="12" y2="12"/><line x1="20" x2="22" y1="12" y2="12"/><line x1="4.93" x2="6.34" y1="19.07" y2="17.66"/><line x1="17.66" x2="19.07" y1="6.34" y2="4.93"/>',
    printer: '<polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect width="12" height="8" x="6" y="14"/>',
    receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1-2-1Z"/><path d="M8 7h8"/><path d="M8 11h8"/><path d="M8 15h5"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>',
    arrowRight: '<line x1="5" x2="19" y1="12" y2="12"/><polyline points="12 5 19 12 12 19"/>'
  };

  function icon(name, size) {
    var s = size || 16;
    var path = ICONS[name] || ICONS.orders;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + path + '</svg>';
  }

  // --- Demo Tenant & Multi-Tenant Data ---
  const OUTLETS = [
    { id: 'all', name: 'All Outlets (3 Active)' },
    { id: 'royal-amber', name: 'Royal Amber – MI Road' },
    { id: 'spice-route', name: 'Spice Route – WTP' },
    { id: 'brew-hearth', name: 'Brew & Hearth – Queens Rd' }
  ];

  const STAFF_ROLES = [
    { id: 'manager', name: 'Lucky Jain', initials: 'LJ', roleLabel: 'Manager', title: 'General Manager' },
    { id: 'cashier', name: 'Ramesh Kumawat', initials: 'RK', roleLabel: 'Cashier', title: 'Counter Cashier' },
    { id: 'waiter', name: 'Mukesh Singh', initials: 'MS', roleLabel: 'Captain', title: 'Floor Captain' },
    { id: 'chef', name: 'Sanjeev Rawat', initials: 'SR', roleLabel: 'Chef', title: 'Head Chef (KDS)' }
  ];

  const TABLES = [
    { number: 'T-01', zone: 'Main Hall', seats: 2, status: 'Available' },
    { number: 'T-04', zone: 'Main Hall', seats: 6, status: 'Occupied' },
    { number: 'T-06', zone: 'Main Hall', seats: 4, status: 'Billing' },
    { number: 'T-08', zone: 'Main Hall', seats: 6, status: 'Occupied' },
    { number: 'R-01', zone: 'Terrace', seats: 4, status: 'Occupied' },
    { number: 'R-05', zone: 'Terrace', seats: 6, status: 'Available' }
  ];

  const MENU_ITEMS = [
    {
      id: 'item-1',
      name: 'Paneer Tikka Angara',
      category: 'starters',
      price: 280,
      prepMins: 18,
      isVeg: true,
      bestseller: true,
      image: 'https://images.unsplash.com/photo-1567188040759-fb8a883dc6d8?w=480&auto=format&fit=crop&q=80',
      variants: [
        { name: 'Half (4 pcs)', price: 160 },
        { name: 'Full (8 pcs)', price: 280 }
      ],
      modifiers: [
        { name: 'Extra Mint Chutney', price: 15 },
        { name: 'Sirka Onion Salad', price: 25 }
      ]
    },
    {
      id: 'item-2',
      name: 'Dal Makhani Slow-Simmer',
      category: 'mains',
      price: 260,
      prepMins: 12,
      isVeg: true,
      bestseller: true,
      image: 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?w=480&auto=format&fit=crop&q=80',
      variants: [
        { name: 'Regular Bowl', price: 260 },
        { name: 'Family Handi', price: 440 }
      ],
      modifiers: [{ name: 'Extra White Butter', price: 30 }]
    },
    {
      id: 'item-3',
      name: 'Tandoori Butter Naan',
      category: 'breads',
      price: 65,
      prepMins: 8,
      isVeg: true,
      bestseller: false,
      image: 'https://images.unsplash.com/photo-1601050690597-df0568f70950?w=480&auto=format&fit=crop&q=80',
      variants: [
        { name: 'Plain Naan', price: 50 },
        { name: 'Butter Naan', price: 65 },
        { name: 'Garlic Butter Naan', price: 85 }
      ],
      modifiers: []
    },
    {
      id: 'item-4',
      name: 'Dum Vegetable Biryani',
      category: 'mains',
      price: 240,
      prepMins: 22,
      isVeg: true,
      bestseller: true,
      image: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?w=480&auto=format&fit=crop&q=80',
      variants: [],
      modifiers: [
        { name: 'Burani Raita', price: 40 },
        { name: 'Mirchi Salan', price: 30 }
      ]
    },
    {
      id: 'item-5',
      name: 'Crispy Masala Dosa',
      category: 'starters',
      price: 180,
      prepMins: 14,
      isVeg: true,
      bestseller: false,
      image: 'https://images.unsplash.com/photo-1668236543090-82eba5ee5976?w=480&auto=format&fit=crop&q=80',
      variants: [
        { name: 'Classic Masala', price: 180 },
        { name: 'Ghee Roast', price: 210 }
      ],
      modifiers: []
    },
    {
      id: 'item-6',
      name: 'Murgh Makhani',
      category: 'mains',
      price: 360,
      prepMins: 20,
      isVeg: false,
      bestseller: true,
      image: 'https://images.unsplash.com/photo-1588166524941-3bf61a9c41db?w=480&auto=format&fit=crop&q=80',
      variants: [
        { name: 'Regular Portion', price: 360 },
        { name: 'Family Handi', price: 620 }
      ],
      modifiers: []
    },
    {
      id: 'item-7',
      name: 'Woodfire Margherita',
      category: 'pizza',
      price: 340,
      prepMins: 16,
      isVeg: true,
      bestseller: true,
      image: 'https://images.unsplash.com/photo-1604382355076-af4b0eb60143?w=480&auto=format&fit=crop&q=80',
      variants: [
        { name: '10" Regular', price: 340 },
        { name: '12" Large', price: 480 }
      ],
      modifiers: [{ name: 'Bocconcini Extra', price: 75 }]
    },
    {
      id: 'item-8',
      name: 'Smoked Paneer Burger',
      category: 'burgers',
      price: 220,
      prepMins: 14,
      isVeg: true,
      bestseller: false,
      image: 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?w=480&auto=format&fit=crop&q=80',
      variants: [],
      modifiers: [{ name: 'Peri-Peri Fries', price: 60 }]
    },
    {
      id: 'item-9',
      name: 'House Cold Coffee',
      category: 'beverages',
      price: 140,
      prepMins: 5,
      isVeg: true,
      bestseller: true,
      image: 'https://images.unsplash.com/photo-1517701604599-bb29b565090c?w=480&auto=format&fit=crop&q=80',
      variants: [
        { name: 'Classic Frappe', price: 140 },
        { name: 'Hazelnut Roast', price: 175 }
      ],
      modifiers: [{ name: 'Oat Milk', price: 50 }]
    },
    {
      id: 'item-10',
      name: 'Fresh Mint Mojito',
      category: 'beverages',
      price: 130,
      prepMins: 4,
      isVeg: true,
      bestseller: false,
      image: 'https://images.unsplash.com/photo-1551024709-8f23befc6f87?w=480&auto=format&fit=crop&q=80',
      variants: [],
      modifiers: []
    },
    {
      id: 'item-11',
      name: 'Warm Gulab Jamun',
      category: 'desserts',
      price: 150,
      prepMins: 6,
      isVeg: true,
      bestseller: false,
      image: 'https://images.unsplash.com/photo-1666190092159-3171cf0fbb12?w=480&auto=format&fit=crop&q=80',
      variants: [],
      modifiers: [{ name: 'Laccha Rabri Side', price: 45 }]
    },
    {
      id: 'item-12',
      name: 'Saffron Rasmalai (2 pc)',
      category: 'desserts',
      price: 160,
      prepMins: 5,
      isVeg: true,
      bestseller: true,
      image: 'https://images.unsplash.com/photo-1541832676-9b763b0239ab?w=480&auto=format&fit=crop&q=80',
      variants: [],
      modifiers: []
    }
  ];

  const CATEGORIES = [
    { id: 'all', name: 'All Items' },
    { id: 'starters', name: 'Starters' },
    { id: 'mains', name: 'Mains' },
    { id: 'breads', name: 'Breads' },
    { id: 'pizza', name: 'Woodfire' },
    { id: 'burgers', name: 'Burgers' },
    { id: 'beverages', name: 'Beverages' },
    { id: 'desserts', name: 'Desserts' }
  ];

  const CHART_DATA = {
    hourly: [
      { label: '09a', value: 8200, orders: 12, pct: 24, peak: false },
      { label: '10a', value: 14500, orders: 19, pct: 40, peak: false },
      { label: '11a', value: 19800, orders: 26, pct: 54, peak: false },
      { label: '12p', value: 28400, orders: 38, pct: 78, peak: false },
      { label: '01p', value: 36500, orders: 49, pct: 100, peak: true },
      { label: '02p', value: 31200, orders: 41, pct: 85, peak: false },
      { label: '03p', value: 18400, orders: 24, pct: 50, peak: false },
      { label: '04p', value: 12800, orders: 17, pct: 35, peak: false },
      { label: '05p', value: 14700, orders: 22, pct: 40, peak: false }
    ],
    weekly: [
      { label: 'Mon', value: 142000, orders: 190, pct: 58, peak: false },
      { label: 'Tue', value: 156000, orders: 210, pct: 64, peak: false },
      { label: 'Wed', value: 168000, orders: 225, pct: 69, peak: false },
      { label: 'Thu', value: 159000, orders: 215, pct: 65, peak: false },
      { label: 'Fri', value: 198000, orders: 265, pct: 81, peak: false },
      { label: 'Sat', value: 245000, orders: 320, pct: 100, peak: true },
      { label: 'Sun', value: 232000, orders: 305, pct: 95, peak: false }
    ],
    monthly: [
      { label: 'Wk 1', value: 980000, orders: 1320, pct: 75, peak: false },
      { label: 'Wk 2', value: 1120000, orders: 1480, pct: 85, peak: false },
      { label: 'Wk 3', value: 1280000, orders: 1690, pct: 98, peak: false },
      { label: 'Wk 4', value: 1310000, orders: 1720, pct: 100, peak: true }
    ]
  };

  // --- Mutable Prototype State ---
  var state = {
    view: 'dashboard', // 'dashboard' | 'pos'
    sidebarOpen: false,
    roleDropdownOpen: false,
    notifOpen: false,
    selectedOutlet: 'all',
    selectedRoleId: 'manager',
    globalSearch: '',
    chartRange: 'hourly',
    terminalTheme: 'light', // 'light' | 'dark'
    posOrderType: 'dine-in',
    posTable: 'T-04',
    posCategory: 'all',
    posSearch: '',
    posVegOnly: false,
    posPayment: 'upi',
    posServiceCharge: true,
    posCouponCode: '',
    posAppliedDiscountPct: 0,
    posGuestName: 'Aarav Sharma',
    posGuestPhone: '+91 98290 11223',
    mobileTicketOpen: false,
    setupStep: 1,
    setupPreset: 'fine-dining',
    setupCapError: false,
    setupOutletError: false,
    businessProfile: {
      tradingName: 'Amber House',
      legalName: 'Amber Heritage Dining Pvt Ltd',
      gstin: '08AAACH7489M1Z8',
      fssai: '',
      capabilities: ['dine-in', 'bar']
    },
    outletProfile: {
      address: 'MI Road, Jaipur',
      opens: '11:00',
      closes: '23:00',
      currency: 'INR',
      timezone: 'Asia/Kolkata'
    },
    configuringItem: null,
    configVariantIdx: 0,
    configModifiers: [],
    configNotes: '',
    orders: [
      { id: 'ord-1', number: '#HOS-2481', channel: 'Dine-in', table: 'T-04', customer: 'Aarav Sharma', items: '2x Paneer Tikka, 1x Dal Makhani, 4x Naan', total: 1265, pay: 'UPI', status: 'preparing', elapsed: '14m' },
      { id: 'ord-2', number: '#HOS-2482', channel: 'Dine-in', table: 'T-08', customer: 'Priya Patel', items: '2x Dum Biryani, 2x Cold Coffee', total: 786, pay: 'Card', status: 'ready', elapsed: '16m' },
      { id: 'ord-3', number: '#HOS-2483', channel: 'Delivery', table: '—', customer: 'V. Rathore', items: '1x Murgh Makhani, 3x Garlic Naan', total: 814, pay: 'UPI', status: 'preparing', elapsed: '08m' },
      { id: 'ord-4', number: '#HOS-2484', channel: 'Takeaway', table: '—', customer: 'Neha Gupta', items: '2x Margherita Pizza, 2x Mint Mojito', total: 893, pay: 'Cash', status: 'pending', elapsed: '02m' },
      { id: 'ord-5', number: '#HOS-2485', channel: 'Dine-in', table: 'T-06', customer: 'Ananya Singh', items: '1x Masala Dosa, 1x Cold Coffee', total: 352, pay: 'UPI', status: 'served', elapsed: '28m' }
    ],
    cart: [
      { key: 'c-1', item: MENU_ITEMS[0], variant: 'Full (8 pcs)', modifiers: ['Extra Mint Chutney'], unitPrice: 295, qty: 2 },
      { key: 'c-2', item: MENU_ITEMS[2], variant: 'Butter Naan', modifiers: [], unitPrice: 65, qty: 4 },
      { key: 'c-3', item: MENU_ITEMS[8], variant: 'Classic Frappe', modifiers: [], unitPrice: 140, qty: 1 }
    ],
    kdsTickets: [
      { id: 'k1', kot: '#HOS-2490', table: 'T-12', age: '01m', late: false, col: 'new', items: [{ qty: 2, name: 'Paneer Tikka Angara', note: 'Extra mint' }, { qty: 4, name: 'Butter Naan' }] },
      { id: 'k2', kot: '#HOS-2491', table: 'T-09', age: '03m', late: false, col: 'new', items: [{ qty: 1, name: 'Murgh Makhani' }, { qty: 3, name: 'Garlic Naan' }] },
      { id: 'k3', kot: '#HOS-2486', table: 'T-04', age: '14m', late: true, col: 'prep', items: [{ qty: 1, name: 'Dal Makhani', note: 'Less butter' }, { qty: 2, name: 'Dum Vegetable Biryani' }, { qty: 2, name: 'Sirka Onion' }] },
      { id: 'k4', kot: '#HOS-2487', table: 'T-02', age: '08m', late: false, col: 'prep', items: [{ qty: 1, name: 'Crispy Masala Dosa' }, { qty: 1, name: 'Filter Coffee' }] },
      { id: 'k5', kot: '#HOS-2482', table: 'T-08', age: '16m', late: true, col: 'ready', items: [{ qty: 2, name: 'Dum Vegetable Biryani' }, { qty: 2, name: 'House Cold Coffee' }] },
      { id: 'k6', kot: '#HOS-2480', table: 'T-15', age: '06m', late: false, col: 'ready', items: [{ qty: 1, name: 'Woodfire Margherita' }, { qty: 1, name: 'Saffron Rasmalai' }] }
    ],
    eightySix: [
      { id: '86-burger', name: 'Smoked Paneer Burger', reason: 'Patty batch finished', since: '13:10' },
      { id: '86-mojito', name: 'Fresh Mint Mojito', reason: 'Mint delivery late', since: '12:40' },
      { id: '86-jamun', name: 'Warm Gulab Jamun', reason: 'Sugar syrup on the stove', since: '13:28' }
    ]
  };

  function currentRole() {
    return STAFF_ROLES.find(function (r) { return r.id === state.selectedRoleId; }) || STAFF_ROLES[0];
  }

  function formatINR(num) {
    return '₹' + Number(num).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }

  function showToast(title, message) {
    var stack = document.getElementById('toast-stack');
    if (!stack) return;
    var el = document.createElement('div');
    el.className = 'toast-item';
    el.innerHTML = '<div style="font-weight:700;margin-bottom:2px;">' + title + '</div><div style="opacity:0.85;">' + message + '</div>';
    stack.appendChild(el);
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 3200);
  }

  function cartTotals() {
    var subtotal = state.cart.reduce(function (s, c) { return s + c.unitPrice * c.qty; }, 0);
    var discount = state.posAppliedDiscountPct > 0 ? Math.round(subtotal * (state.posAppliedDiscountPct / 100) * 100) / 100 : 0;
    var net = Math.max(0, subtotal - discount);
    var tax = Math.round(net * 0.05 * 100) / 100;
    var service = (state.posOrderType === 'dine-in' && state.posServiceCharge) ? Math.round(net * 0.05 * 100) / 100 : 0;
    var total = Math.round((net + tax + service) * 100) / 100;
    return { subtotal: subtotal, discount: discount, tax: tax, service: service, total: total };
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Fallback inline SVG dish placeholder if offline/network blocked
  var DISH_FALLBACK = "data:image/svg+xml;utf8," + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><rect width="320" height="200" fill="#EAE5DA"/><circle cx="160" cy="100" r="46" fill="none" stroke="#9C9283" stroke-width="2"/><circle cx="160" cy="100" r="32" fill="none" stroke="#B84A1A" stroke-width="1.5" stroke-dasharray="4 4"/></svg>'
  );

  // --- Render Sidebar ---
  function renderSidebar() {
    var role = currentRole();
    var primaryNav = [
      { id: 'dashboard', label: 'Operations Overview', icon: 'dashboard', badge: null, live: true },
      { id: 'pos', label: 'POS Terminal', icon: 'pos', badge: 'KOT', live: true },
      { id: 'orders', label: 'Active Tickets', icon: 'orders', badge: String(state.orders.length), live: false },
      { id: 'kds', label: 'Kitchen Display', icon: 'kds', badge: String(state.kdsTickets.length), live: true },
      { id: 'tables', label: 'Floor & Tables', icon: 'tables', badge: '14/24', live: false }
    ];

    var backOfficeNav = [
      { id: 'menu', label: 'Menu & Recipes', icon: 'utensils' },
      { id: 'inventory', label: 'Pantry Inventory', icon: 'inventory' },
      { id: 'crm', label: 'Guest CRM', icon: 'users' },
      { id: 'reports', label: 'Reports & GST', icon: 'reports' },
      { id: 'hotel', label: 'Hotel PMS (Add-on)', icon: 'bed' }
    ];

    function navButton(item) {
      var active = state.view === item.id;
      return '<button class="nav-item ' + (active ? 'active' : '') + (item.live ? '' : ' disabled-demo') + '" ' +
        (item.live ? 'data-nav="' + item.id + '"' : 'data-demo-nav="' + item.label + '"') +
        ' data-tooltip="' + item.label + '" aria-label="' + item.label + '">' +
        '<span class="nav-item-left">' + icon(item.icon, 18) + '<span class="nav-label">' + item.label + '</span></span>' +
        (item.badge ? '<span class="nav-badge">' + item.badge + '</span>' : '') +
      '</button>';
    }

    return '' +
      '<div class="sidebar-backdrop ' + (state.sidebarOpen ? 'open' : '') + '" data-action="close-sidebar"></div>' +
      '<aside class="sidebar ' + (state.sidebarOpen ? 'open' : '') + '" aria-label="Primary Navigation">' +
        '<div class="brand-bar">' +
          '<div class="brand-mark">' +
            '<div class="brand-monogram-wrap" data-tooltip="HospitalityOS">' +
              '<div class="brand-monogram">HOS</div>' +
            '</div>' +
            '<div class="brand-copy">' +
              '<div class="brand-name">HospitalityOS</div>' +
              '<span class="brand-sub">Multi-Outlet Suite</span>' +
            '</div>' +
          '</div>' +
          '<button class="sidebar-close-btn" data-action="close-sidebar" aria-label="Close navigation">' + icon('x', 16) + '</button>' +
        '</div>' +
        '<nav class="sidebar-nav">' +
          '<div>' +
            '<div class="nav-section-label">Frontline &amp; Operations</div>' +
            '<div class="nav-list">' + primaryNav.map(navButton).join('') + '</div>' +
          '</div>' +
          '<div>' +
            '<div class="nav-section-label">Catalog, Guests &amp; PMS</div>' +
            '<div class="nav-list">' + backOfficeNav.map(function (item) {
              return navButton({ id: item.id, label: item.label, icon: item.icon, live: false });
            }).join('') + '</div>' +
          '</div>' +
        '</nav>' +
        '<div class="sidebar-footer">' +
          '<div class="staff-card" data-tooltip="' + role.name + ' · ' + role.title + '">' +
            '<div style="display:flex;align-items:center;gap:10px;min-width:0;">' +
              '<div class="staff-avatar">' + role.initials + '</div>' +
              '<div class="staff-copy" style="min-width:0;">' +
                '<div style="font-size:12px;font-weight:700;color:var(--ink-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + role.name + '</div>' +
                '<div style="font-size:11px;color:var(--ink-muted);">' + role.title + '</div>' +
              '</div>' +
            '</div>' +
            '<span class="kot-tag staff-role">' + role.roleLabel.toUpperCase() + '</span>' +
          '</div>' +
        '</div>' +
      '</aside>';
  }

  // --- Render Header ---
  function renderHeader() {
    var role = currentRole();
    return '' +
      '<header class="app-header">' +
        '<div class="header-left">' +
          '<button class="mobile-menu-btn" data-action="open-sidebar" aria-label="Open navigation menu">' + icon('menu', 18) + '</button>' +
          '<div class="search-box">' +
            icon('search', 15) +
            '<input id="global-search" class="search-input" type="search" aria-label="Search KOTs, tables, guests" placeholder="Search KOTs, tables, guests..." value="' + escapeHtml(state.globalSearch) + '" />' +
            '<span class="kbd-hint">Ctrl+K</span>' +
          '</div>' +
        '</div>' +
        '<div class="header-right">' +
          // Quick View Switcher Pill for Sample Review
          '<div class="segment-group" role="tablist" aria-label="Sample views">' +
            '<button class="segment-btn ' + (state.view === 'dashboard' ? 'active' : '') + '" data-nav="dashboard" role="tab" aria-selected="' + (state.view === 'dashboard') + '">Dashboard</button>' +
            '<button class="segment-btn ' + (state.view === 'pos' ? 'active' : '') + '" data-nav="pos" role="tab" aria-selected="' + (state.view === 'pos') + '">POS</button>' +
            '<button class="segment-btn ' + (state.view === 'kds' ? 'active' : '') + '" data-nav="kds" role="tab" aria-selected="' + (state.view === 'kds') + '">KDS</button>' +
          '</div>' +
          // Outlet Picker (Demo Tenant Options)
          '<div class="outlet-select-wrap hide-sm">' +
            icon('pin', 14) +
            '<select id="outlet-select" class="outlet-select" aria-label="Select outlet">' +
              OUTLETS.map(function (o) {
                return '<option value="' + o.id + '"' + (state.selectedOutlet === o.id ? ' selected' : '') + '>' + o.name + '</option>';
              }).join('') +
            '</select>' +
          '</div>' +
          // Role Switcher Dropdown
          '<div style="position:relative;">' +
            '<button class="control-btn" data-action="toggle-role" aria-expanded="' + state.roleDropdownOpen + '">' +
              icon('shield', 14) +
              '<span class="hide-sm">' + role.roleLabel + '</span>' +
              icon('chevronDown', 13) +
            '</button>' +
            (state.roleDropdownOpen ? renderRolePopover() : '') +
          '</div>' +
          // Notifications Button
          '<div style="position:relative;">' +
            '<button class="control-btn" data-action="toggle-notif" aria-label="Notifications" aria-expanded="' + state.notifOpen + '">' +
              icon('bell', 16) +
              '<span style="width:7px;height:7px;border-radius:999px;background:var(--accent-primary);"></span>' +
            '</button>' +
            (state.notifOpen ? renderNotifPopover() : '') +
          '</div>' +
        '</div>' +
      '</header>';
  }

  function renderRolePopover() {
    return '' +
      '<div style="position:absolute;right:0;top:50px;width:240px;background:var(--bg-elevated);border:1px solid var(--border-strong);border-radius:var(--radius-lg);box-shadow:var(--shadow-popover);padding:8px;z-index:50;">' +
        '<div style="padding:6px 8px;border-bottom:1px solid var(--border-hairline);font-size:11px;font-weight:700;color:var(--ink-muted);text-transform:uppercase;letter-spacing:0.06em;">Staff Terminal Profile</div>' +
        '<div style="display:flex;flex-direction:column;gap:2px;margin-top:6px;">' +
          STAFF_ROLES.map(function (r) {
            var active = r.id === state.selectedRoleId;
            return '<button data-role="' + r.id + '" style="min-height:44px;padding:6px 10px;border-radius:6px;border:1px solid ' + (active ? 'var(--accent-primary)' : 'transparent') + ';background:' + (active ? 'var(--accent-tint)' : 'transparent') + ';display:flex;align-items:center;justify-content:space-between;text-align:left;width:100%;">' +
              '<div><div style="font-size:12px;font-weight:700;color:var(--ink-primary);">' + r.name + '</div><div style="font-size:11px;color:var(--ink-muted);">' + r.title + '</div></div>' +
              '<span class="kot-tag">' + r.roleLabel.toUpperCase() + '</span>' +
            '</button>';
          }).join('') +
        '</div>' +
      '</div>';
  }

  function renderNotifPopover() {
    return '' +
      '<div style="position:absolute;right:0;top:50px;width:290px;background:var(--bg-elevated);border:1px solid var(--border-strong);border-radius:var(--radius-lg);box-shadow:var(--shadow-popover);padding:12px;z-index:50;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:8px;border-bottom:1px solid var(--border-hairline);margin-bottom:8px;">' +
          '<span style="font-size:13px;font-weight:700;">Floor &amp; Pantry Alerts</span>' +
          '<span class="kot-tag">3 LIVE</span>' +
        '</div>' +
        '<div style="display:flex;flex-direction:column;gap:8px;font-size:12px;">' +
          '<div style="padding:8px;border-radius:6px;background:var(--status-danger-bg);border:1px solid var(--status-danger-border);">' +
            '<div style="font-weight:700;color:var(--status-danger-ink);">Critical Stock: Refined Maida</div>' +
            '<div style="color:var(--ink-secondary);margin-top:2px;">5 bags left (Min threshold: 30)</div>' +
          '</div>' +
          '<div style="padding:8px;border-radius:6px;background:var(--status-warning-bg);border:1px solid var(--status-warning-border);">' +
            '<div style="font-weight:700;color:var(--status-warning-ink);">Table T-06 Requesting Bill</div>' +
            '<div style="color:var(--ink-secondary);margin-top:2px;">₹1,840 open folio · 72m seated</div>' +
          '</div>' +
          '<div style="padding:8px;border-radius:6px;background:var(--bg-canvas);border:1px solid var(--border-hairline);">' +
            '<div style="font-weight:700;color:var(--ink-primary);">KOT #HOS-2482 Ready at Pass</div>' +
            '<div style="color:var(--ink-secondary);margin-top:2px;">Table T-08 · Runner assigned</div>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  // --- Render Manager Dashboard (Back-Office Warm Linen & Ink + Serif Page Title) ---
  function renderDashboard() {
    var outletObj = OUTLETS.find(function (o) { return o.id === state.selectedOutlet; }) || OUTLETS[0];
    var bars = CHART_DATA[state.chartRange];
    var filteredOrders = state.orders.filter(function (o) {
      if (!state.globalSearch.trim()) return true;
      var q = state.globalSearch.toLowerCase();
      return o.number.toLowerCase().includes(q) || o.customer.toLowerCase().includes(q) || o.table.toLowerCase().includes(q);
    });

    var statusMap = {
      pending: { cls: 'status-neutral', label: 'PENDING' },
      preparing: { cls: 'status-warning', label: 'PREPARING' },
      ready: { cls: 'status-success', label: 'READY' },
      served: { cls: 'status-info', label: 'SERVED' },
      completed: { cls: 'status-success', label: 'SETTLED' }
    };

    return '' +
      '<div class="dashboard-page">' +
        // Serif Page Header
        '<div class="dash-header">' +
          '<div class="dash-header-copy">' +
            '<div class="dash-overline">' +
              '<span style="width:7px;height:7px;border-radius:999px;background:var(--status-success-dot);"></span>' +
              '<span>Live Operations · ' + escapeHtml(outletObj.name) + '</span>' +
            '</div>' +
            '<h1 class="dash-title">Operations Overview</h1>' +
            '<p class="dash-subtitle">Live dining pace, kitchen pass, and what the counter has settled this shift.</p>' +
          '</div>' +
          '<div class="dash-actions">' +
            '<button class="btn-outline" data-demo-nav="Shift Summary Export">' + icon('receipt', 15) + '<span>Shift X-Report</span></button>' +
            '<button class="btn-accent" data-nav="pos">' + icon('pos', 16) + '<span>Open POS Terminal</span></button>' +
          '</div>' +
        '</div>' +

        // Hairline-Ruled KPI Band (No nested floating cards)
        '<section class="kpi-strip" aria-label="Key Performance Metrics">' +
          '<div class="kpi-cell">' +
            '<div class="kpi-label"><span>Gross Revenue</span><span class="kot-tag">TODAY</span></div>' +
            '<div class="kpi-value tabular-nums">₹1,84,500</div>' +
            '<div class="kpi-meta"><span class="delta-up tabular-nums">+14.2%</span><span>vs yesterday</span></div>' +
          '</div>' +
          '<div class="kpi-cell">' +
            '<div class="kpi-label"><span>Tickets Processed</span></div>' +
            '<div class="kpi-value tabular-nums">248</div>' +
            '<div class="kpi-meta tabular-nums"><span class="delta-up">+8.4%</span><span>Avg 48m turn</span></div>' +
          '</div>' +
          '<div class="kpi-cell">' +
            '<div class="kpi-label"><span>Avg Ticket Size</span></div>' +
            '<div class="kpi-value tabular-nums">₹744</div>' +
            '<div class="kpi-meta tabular-nums"><span class="delta-up">+₹42</span><span>higher combos</span></div>' +
          '</div>' +
          '<div class="kpi-cell">' +
            '<div class="kpi-label"><span>Floor Occupancy</span></div>' +
            '<div class="kpi-value tabular-nums">14 / 24</div>' +
            '<div class="kpi-meta tabular-nums"><span style="color:var(--status-warning-ink);font-weight:600;">58%</span><span>3 billing now</span></div>' +
          '</div>' +
          '<div class="kpi-cell">' +
            '<div class="kpi-label"><span>Repeat Guests</span></div>' +
            '<div class="kpi-value tabular-nums">67%</div>' +
            '<div class="kpi-meta tabular-nums"><span class="delta-up">12 new</span><span>enrolled today</span></div>' +
          '</div>' +
        '</section>' +

        // Primary 8/4 Asymmetric Grid: Revenue Pace + Channel/Settlement Mix
        '<div class="dash-grid-main">' +
          '<section class="panel">' +
            '<div class="panel-head">' +
              '<div>' +
                '<h2 class="panel-title">Revenue Pace</h2>' +
                '<p class="panel-sub">Sales volume across active dining &amp; delivery windows</p>' +
              '</div>' +
              '<div class="segment-group" role="tablist" aria-label="Chart timeframe">' +
                '<button class="segment-btn ' + (state.chartRange === 'hourly' ? 'active' : '') + '" data-chart="hourly">Today</button>' +
                '<button class="segment-btn ' + (state.chartRange === 'weekly' ? 'active' : '') + '" data-chart="weekly">7 Days</button>' +
                '<button class="segment-btn ' + (state.chartRange === 'monthly' ? 'active' : '') + '" data-chart="monthly">MTD</button>' +
              '</div>' +
            '</div>' +
            '<div class="panel-body">' +
              '<div class="chart-canvas">' +
                '<div class="chart-bars-area">' +
                  bars.map(function (b) {
                    return '<div class="chart-col ' + (b.peak ? 'peak' : '') + '">' +
                      '<div class="chart-tooltip tabular-nums">' + b.label + ' · ' + formatINR(b.value) + ' (' + b.orders + ' KOTs)</div>' +
                      '<div class="chart-track"><div class="chart-fill" style="height:' + b.pct + '%;"></div></div>' +
                      '<span class="chart-xlabel">' + b.label + '</span>' +
                    '</div>';
                  }).join('') +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="panel-foot">' +
              '<div style="display:flex;align-items:center;gap:14px;">' +
                '<span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:9px;height:9px;border-radius:2px;background:var(--ink-primary);"></span>Standard</span>' +
                '<span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:9px;height:9px;border-radius:2px;background:var(--accent-primary);"></span>Peak Window</span>' +
              '</div>' +
              '<span class="tabular-nums" style="font-weight:600;color:var(--ink-primary);">Peak: 01:00 PM (49 tickets)</span>' +
            '</div>' +
          '</section>' +

          '<section class="panel">' +
            '<div class="panel-head">' +
              '<div>' +
                '<h2 class="panel-title">Channels &amp; Tenders</h2>' +
                '<p class="panel-sub">Order mix and counter reconciliation</p>' +
              '</div>' +
              '<span class="status-pill status-success"><span class="dot"></span>Reconciled</span>' +
            '</div>' +
            '<div class="panel-body" style="display:flex;flex-direction:column;gap:20px;">' +
              '<div class="metric-row-list">' +
                renderProgressRow('Dine-in Floor', '144 KOTs · 58%', 58, 'var(--ink-primary)') +
                renderProgressRow('Takeaway Counter', '60 KOTs · 24%', 24, 'var(--accent-primary)') +
                renderProgressRow('Direct Delivery', '44 KOTs · 18%', 18, 'var(--ink-muted)') +
              '</div>' +
              '<div class="ticket-perforated" style="padding-top:16px;">' +
                '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:var(--ink-muted);margin-bottom:10px;">Payment Split</div>' +
                '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:12px;">' +
                  renderTenderCell('UPI / QR', '₹1,07,010', '58%') +
                  renderTenderCell('Card POS', '₹44,280', '24%') +
                  renderTenderCell('Cash Drawer', '₹25,830', '14%') +
                  renderTenderCell('Room Folio', '₹7,380', '4%') +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="panel-foot">' +
              '<span>GST Collected (5%)</span>' +
              '<span class="font-mono" style="font-weight:700;color:var(--ink-primary);">₹8,785.70</span>' +
            '</div>' +
          '</section>' +
        '</div>' +

        // Secondary 7/5 Grid: KOT Motif Live Orders Table + Kitchen Pass & Top Movers
        '<div class="dash-grid-secondary">' +
          '<section class="panel">' +
            '<div class="panel-head">' +
              '<div>' +
                '<h2 class="panel-title">Recent Kitchen &amp; Counter Tickets</h2>' +
                '<p class="panel-sub">Click Advance to move a ticket along the pass pipeline</p>' +
              '</div>' +
              '<span class="kot-tag">' + filteredOrders.length + ' ACTIVE</span>' +
            '</div>' +
            '<div class="table-scroll ticket-table">' +
              (filteredOrders.length === 0
                ? '<div class="empty-note">No tickets match that search. Try a table number or guest name.</div>'
                : '<table class="data-table">' +
                '<thead>' +
                  '<tr>' +
                    '<th class="col-ticket">Ticket #</th>' +
                    '<th class="col-channel">Channel</th>' +
                    '<th>Items Summary</th>' +
                    '<th class="col-total">Total</th>' +
                    '<th class="col-status">Status</th>' +
                    '<th class="col-action" style="text-align:right;">Action</th>' +
                  '</tr>' +
                '</thead>' +
                '<tbody>' +
                  filteredOrders.map(function (ord) {
                    var st = statusMap[ord.status] || statusMap.pending;
                    return '<tr>' +
                      '<td>' +
                        '<div class="font-mono cell-ellipsis" style="font-weight:700;color:var(--ink-primary);">' + ord.number + '</div>' +
                        '<div class="font-mono" style="font-size:11px;color:var(--ink-muted);">' + ord.elapsed + ' elapsed</div>' +
                      '</td>' +
                      '<td>' +
                        '<div class="cell-ellipsis" style="font-weight:600;color:var(--ink-primary);">' + ord.channel + '</div>' +
                        '<div class="cell-ellipsis" style="font-size:11px;color:var(--ink-muted);">' + (ord.table !== '—' ? 'Table ' + ord.table : ord.customer) + '</div>' +
                      '</td>' +
                      '<td><div class="cell-ellipsis" style="color:var(--ink-secondary);">' + escapeHtml(ord.items) + '</div></td>' +
                      '<td>' +
                        '<div class="tabular-nums" style="font-weight:700;color:var(--ink-primary);">' + formatINR(ord.total) + '</div>' +
                        '<div class="font-mono" style="font-size:11px;color:var(--ink-muted);">' + ord.pay + '</div>' +
                      '</td>' +
                      '<td><span class="status-pill ' + st.cls + '"><span class="dot"></span>' + st.label + '</span></td>' +
                      '<td style="text-align:right;">' +
                        '<button class="row-action" data-advance="' + ord.id + '">' +
                          (ord.status === 'completed' ? 'Settled' : 'Advance') +
                        '</button>' +
                      '</td>' +
                    '</tr>';
                  }).join('') +
                '</tbody>' +
              '</table>') +
            '</div>' +
            '<div class="ticket-cards">' +
              (filteredOrders.length === 0
                ? '<div class="empty-note">No tickets match that search.</div>'
                : filteredOrders.map(function (ord) {
                    var st = statusMap[ord.status] || statusMap.pending;
                    return '<article class="ticket-card">' +
                      '<div class="ticket-card-main">' +
                        '<div class="ticket-card-top">' +
                          '<span class="font-mono" style="font-weight:700;">' + ord.number + '</span>' +
                          '<span class="status-pill ' + st.cls + '"><span class="dot"></span>' + st.label + '</span>' +
                        '</div>' +
                        '<div style="font-size:12px;color:var(--ink-secondary);margin-top:4px;">' + ord.channel + ' · ' + (ord.table !== '—' ? 'Table ' + ord.table : escapeHtml(ord.customer)) + ' · ' + ord.elapsed + '</div>' +
                        '<div class="cell-ellipsis" style="font-size:12px;color:var(--ink-muted);margin-top:2px;">' + escapeHtml(ord.items) + '</div>' +
                        '<div class="tabular-nums" style="font-weight:700;margin-top:4px;">' + formatINR(ord.total) + ' <span class="font-mono" style="font-weight:500;color:var(--ink-muted);font-size:11px;">' + ord.pay + '</span></div>' +
                      '</div>' +
                      '<button class="row-action" data-advance="' + ord.id + '">' + (ord.status === 'completed' ? 'Settled' : 'Advance') + '</button>' +
                    '</article>';
                  }).join('')) +
            '</div>' +
          '</section>' +

          '<section class="panel">' +
            '<div class="panel-head">' +
              '<div>' +
                '<h2 class="panel-title">Kitchen Pass &amp; Top Dishes</h2>' +
                '<p class="panel-sub">Hot line queue and highest grossing items today</p>' +
              '</div>' +
              '<span class="font-mono" style="font-size:11px;font-weight:600;color:var(--ink-secondary);">Avg 14.5m prep</span>' +
            '</div>' +
            '<div class="panel-body" style="display:flex;flex-direction:column;gap:16px;">' +
              // 3-cell hairline KDS summary
              '<div style="display:grid;grid-template-columns:repeat(3,1fr);border:1px solid var(--border-hairline);border-radius:var(--radius-md);overflow:hidden;text-align:center;">' +
                '<div style="padding:10px;border-right:1px solid var(--border-hairline);">' +
                  '<div style="font-size:11px;color:var(--ink-muted);font-weight:600;">New KOT</div>' +
                  '<div class="tabular-nums" style="font-size:18px;font-weight:700;margin-top:2px;">3</div>' +
                '</div>' +
                '<div style="padding:10px;border-right:1px solid var(--border-hairline);background:var(--status-warning-bg);">' +
                  '<div style="font-size:11px;color:var(--status-warning-ink);font-weight:600;">Preparing</div>' +
                  '<div class="tabular-nums" style="font-size:18px;font-weight:700;color:var(--status-warning-ink);margin-top:2px;">5</div>' +
                '</div>' +
                '<div style="padding:10px;background:var(--status-success-bg);">' +
                  '<div style="font-size:11px;color:var(--status-success-ink);font-weight:600;">Ready</div>' +
                  '<div class="tabular-nums" style="font-size:18px;font-weight:700;color:var(--status-success-ink);margin-top:2px;">2</div>' +
                '</div>' +
              '</div>' +
              // Top 4 dishes
              '<div style="display:flex;flex-direction:column;gap:10px;">' +
                [
                  { item: MENU_ITEMS[0], count: 78, rev: 21840 },
                  { item: MENU_ITEMS[1], count: 72, rev: 18720 },
                  { item: MENU_ITEMS[3], count: 64, rev: 15360 },
                  { item: MENU_ITEMS[5], count: 48, rev: 17280 }
                ].map(function (row) {
                  return '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding-bottom:10px;border-bottom:1px dashed var(--border-hairline);">' +
                    '<div style="display:flex;align-items:center;gap:10px;min-width:0;">' +
                      '<img src="' + row.item.image + '" alt="' + escapeHtml(row.item.name) + '" width="42" height="42" onerror="this.src=\'' + DISH_FALLBACK + '\'" style="width:42px;height:42px;border-radius:6px;object-fit:cover;border:1px solid var(--border-hairline);flex-shrink:0;" />' +
                      '<div style="min-width:0;">' +
                        '<div style="display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;color:var(--ink-primary);">' +
                          '<span class="fssai-mark ' + (row.item.isVeg ? 'veg' : 'nonveg') + '"></span>' +
                          '<span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + row.item.name + '</span>' +
                        '</div>' +
                        '<div class="tabular-nums" style="font-size:11px;color:var(--ink-muted);margin-top:2px;">' + row.count + ' portions sold</div>' +
                      '</div>' +
                    '</div>' +
                    '<div class="tabular-nums" style="font-size:13px;font-weight:700;color:var(--ink-primary);flex-shrink:0;">' + formatINR(row.rev) + '</div>' +
                  '</div>';
                }).join('') +
              '</div>' +
            '</div>' +
          '</section>' +
        '</div>' +
      '</div>';
  }

  function renderProgressRow(label, meta, pct, color) {
    return '<div class="metric-row">' +
      '<div class="metric-row-top">' +
        '<span style="font-weight:600;color:var(--ink-primary);">' + label + '</span>' +
        '<span class="tabular-nums" style="font-size:12px;color:var(--ink-secondary);">' + meta + '</span>' +
      '</div>' +
      '<div class="progress-track"><div class="progress-fill" style="width:' + pct + '%;background:' + color + ';"></div></div>' +
    '</div>';
  }

  function renderTenderCell(label, amount, share) {
    return '<div style="padding:8px 10px;border:1px solid var(--border-hairline);border-radius:6px;background:var(--bg-canvas);">' +
      '<div style="font-size:11px;color:var(--ink-muted);">' + label + '</div>' +
      '<div class="tabular-nums" style="font-weight:700;color:var(--ink-primary);margin-top:2px;">' + amount + ' <span style="font-weight:500;color:var(--ink-muted);">(' + share + ')</span></div>' +
    '</div>';
  }

  // --- Render POS Terminal (Sans-Serif Only, Hairline Grid, 44px+ Touch, Optional Dark Mode) ---
  function renderPos() {
    var totals = cartTotals();
    var itemCount = state.cart.reduce(function (s, c) { return s + c.qty; }, 0);
    var filteredMenu = MENU_ITEMS.filter(function (m) {
      if (state.posCategory !== 'all' && m.category !== state.posCategory) return false;
      if (state.posVegOnly && !m.isVeg) return false;
      if (state.posSearch.trim() && !m.name.toLowerCase().includes(state.posSearch.toLowerCase().trim())) return false;
      return true;
    });

    return '' +
      '<div class="pos-shell" data-terminal-theme="' + state.terminalTheme + '">' +
        // Top POS Operational Bar
        '<div class="pos-toolbar">' +
          '<div class="pos-toolbar-left">' +
            '<span class="kot-tag" style="background:var(--accent-tint);color:var(--accent-ink);border-color:var(--accent-primary);">REGISTER #01</span>' +
            '<div class="segment-group" style="background:var(--term-muted);border-color:var(--term-border);">' +
              ['dine-in', 'takeaway', 'delivery'].map(function (t) {
                var label = t === 'dine-in' ? 'Dine-in' : (t === 'takeaway' ? 'Takeaway' : 'Delivery');
                return '<button class="segment-btn ' + (state.posOrderType === t ? 'active' : '') + '" data-order-type="' + t + '" style="min-height:38px;">' + label + '</button>';
              }).join('') +
            '</div>' +
            (state.posOrderType === 'dine-in' ? (
              '<div class="outlet-select-wrap" style="background:var(--term-surface);border-color:var(--term-border);color:var(--term-ink-primary);">' +
                '<span style="font-size:11px;color:var(--term-ink-muted);font-weight:600;">Table</span>' +
                '<select id="pos-table-select" class="outlet-select" style="color:var(--term-ink-primary);">' +
                  TABLES.map(function (tb) {
                    return '<option value="' + tb.number + '"' + (state.posTable === tb.number ? ' selected' : '') + '>' + tb.number + ' (' + tb.seats + 'p · ' + tb.status + ')</option>';
                  }).join('') +
                '</select>' +
              '</div>'
            ) : '') +
          '</div>' +
          '<div class="pos-toolbar-right">' +
            '<button class="pos-term-btn ' + (state.terminalTheme === 'dark' ? 'active' : '') + '" data-action="toggle-term-theme">' +
              icon(state.terminalTheme === 'dark' ? 'sun' : 'moon', 15) +
              '<span>' + (state.terminalTheme === 'dark' ? 'Counter Light' : 'Kitchen Dark') + '</span>' +
            '</button>' +
          '</div>' +
        '</div>' +

        // 3-Pane Hairline Workspace
        '<div class="pos-workspace">' +
          // 1. Categories Rail
          '<div class="pos-categories" role="tablist" aria-label="Menu Categories">' +
            CATEGORIES.map(function (c) {
              var count = c.id === 'all' ? MENU_ITEMS.length : MENU_ITEMS.filter(function (m) { return m.category === c.id; }).length;
              return '<button class="pos-cat-btn ' + (state.posCategory === c.id ? 'active' : '') + '" data-pos-cat="' + c.id + '">' +
                '<span>' + c.name + '</span>' +
                '<span class="pos-cat-count">' + count + '</span>' +
              '</button>';
            }).join('') +
          '</div>' +

          // 2. Center Dish Grid
          '<div class="pos-menu-pane">' +
            '<div class="pos-menu-controls">' +
              '<div style="position:relative;flex:1;min-width:190px;max-width:340px;">' +
                '<span style="position:absolute;left:12px;top:50%;transform:translateY(-50%);color:var(--term-ink-muted);pointer-events:none;display:inline-flex;">' + icon('search', 15) + '</span>' +
                '<input id="pos-search-input" class="pos-search-input" type="text" placeholder="Filter dishes..." value="' + escapeHtml(state.posSearch) + '" />' +
              '</div>' +
              '<button class="pos-term-btn ' + (state.posVegOnly ? 'active' : '') + '" data-action="toggle-veg">' +
                '<span class="fssai-mark veg"></span>' +
                '<span>Pure Veg</span>' +
              '</button>' +
            '</div>' +
            '<div class="pos-menu-scroll">' +
              '<div class="pos-grid">' +
                (filteredMenu.length === 0
                  ? '<div class="empty-note" style="grid-column:1/-1;border-right:1px solid var(--term-border);border-bottom:1px solid var(--term-border);">No dishes match that filter. Clear the search or turn off Pure Veg.</div>'
                  : '') +
                filteredMenu.map(function (item) {
                  return '<div class="pos-tile">' +
                    '<div>' +
                      '<div class="pos-tile-media">' +
                        '<img src="' + item.image + '" alt="' + escapeHtml(item.name) + '" loading="lazy" onerror="this.src=\'' + DISH_FALLBACK + '\'" />' +
                        '<div class="pos-tile-badges">' +
                          '<span class="fssai-mark ' + (item.isVeg ? 'veg' : 'nonveg') + '"></span>' +
                          (item.bestseller ? '<span class="pos-bestseller">Bestseller</span>' : '') +
                        '</div>' +
                      '</div>' +
                      '<div style="margin-top:8px;">' +
                        '<h3 class="pos-tile-title">' + escapeHtml(item.name) + '</h3>' +
                        '<p class="pos-tile-meta font-mono">' + item.prepMins + 'm prep' + (item.variants.length ? ' · ' + item.variants.length + ' sizes' : '') + '</p>' +
                      '</div>' +
                    '</div>' +
                    '<div class="pos-tile-foot">' +
                      '<span class="pos-price tabular-nums">₹' + item.price + '</span>' +
                      '<button class="pos-add-btn" data-add-item="' + item.id + '">' + icon('plus', 14) + '<span>Add</span></button>' +
                    '</div>' +
                  '</div>';
                }).join('') +
              '</div>' +
            '</div>' +
          '</div>' +

          // 3. Right Current Ticket Rail (Thermal Paper-Ticket Motif)
          '<aside class="pos-ticket-rail ' + (state.mobileTicketOpen ? 'open' : '') + '" aria-label="Current Ticket">' +
            '<div class="ticket-head">' +
              '<div class="ticket-id-strip">' +
                '<span>KOT #HOS-2492 · ' + state.posOrderType.toUpperCase() + (state.posOrderType === 'dine-in' ? ' · ' + state.posTable : '') + '</span>' +
                '<div style="display:flex;align-items:center;gap:8px;">' +
                  (state.cart.length ? '<button data-action="clear-cart" style="border:none;background:transparent;color:var(--status-danger-dot);font-size:11px;font-weight:700;min-height:44px;padding:0 8px;">Clear</button>' : '') +
                  '<button class="ticket-dismiss" data-action="close-ticket" aria-label="Close ticket">' + icon('x', 16) + '</button>' +
                '</div>' +
              '</div>' +
              '<div class="ticket-guests">' +
                '<input id="pos-guest-name" class="pos-field" type="text" aria-label="Guest name" value="' + escapeHtml(state.posGuestName) + '" placeholder="Guest name" />' +
                '<input id="pos-guest-phone" class="pos-field mono" type="tel" aria-label="Guest mobile" value="' + escapeHtml(state.posGuestPhone) + '" placeholder="Mobile" />' +
              '</div>' +
            '</div>' +
            '<div class="ticket-items">' +
              (state.cart.length === 0 ? (
                '<div style="text-align:center;padding:48px 16px;color:var(--term-ink-muted);font-size:13px;">' +
                  icon('receipt', 28) +
                  '<div style="font-weight:600;margin-top:8px;color:var(--term-ink-primary);">Ticket is empty</div>' +
                  '<div style="font-size:12px;margin-top:2px;">Tap any dish to add to KOT</div>' +
                '</div>'
              ) : state.cart.map(function (c) {
                return '<div class="ticket-line">' +
                  '<div class="ticket-line-copy">' +
                    '<div style="font-size:13px;font-weight:700;color:var(--term-ink-primary);line-height:1.3;">' + escapeHtml(c.item.name) + '</div>' +
                    (c.variant ? '<div style="font-size:11px;color:var(--term-ink-muted);">' + escapeHtml(c.variant) + '</div>' : '') +
                    (c.modifiers.length ? '<div style="font-size:11px;color:var(--accent-primary);">+ ' + escapeHtml(c.modifiers.join(', ')) + '</div>' : '') +
                    '<div class="font-mono" style="font-size:11px;color:var(--term-ink-secondary);margin-top:2px;">₹' + c.unitPrice + ' × ' + c.qty + ' = <strong>' + formatINR(c.unitPrice * c.qty) + '</strong></div>' +
                  '</div>' +
                  '<div class="stepper">' +
                    '<button class="stepper-btn" data-qty-key="' + c.key + '" data-qty-delta="-1" aria-label="Decrease quantity">' + icon('minus', 14) + '</button>' +
                    '<span class="stepper-qty">' + c.qty + '</span>' +
                    '<button class="stepper-btn" data-qty-key="' + c.key + '" data-qty-delta="1" aria-label="Increase quantity">' + icon('plus', 14) + '</button>' +
                  '</div>' +
                '</div>';
              }).join('')) +
            '</div>' +
            '<div class="ticket-footer">' +
              '<div style="display:flex;gap:6px;">' +
                '<input id="pos-coupon-input" type="text" value="' + escapeHtml(state.posCouponCode) + '" placeholder="Promo (e.g. FESTIVE15)" style="flex:1;height:44px;padding:0 10px;border:1px solid var(--term-border);border-radius:6px;background:var(--term-canvas);color:var(--term-ink-primary);font-family:var(--font-mono);font-size:12px;text-transform:uppercase;" />' +
                '<button class="pos-term-btn" data-action="apply-coupon">Apply</button>' +
              '</div>' +
              '<div style="display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--term-ink-secondary);">' +
                '<div style="display:flex;justify-content:space-between;"><span>Subtotal</span><span class="tabular-nums" style="font-weight:600;color:var(--term-ink-primary);">' + formatINR(totals.subtotal) + '</span></div>' +
                (totals.discount > 0 ? '<div style="display:flex;justify-content:space-between;color:var(--status-success-dot);"><span>Promo Discount (' + state.posAppliedDiscountPct + '%)</span><span class="tabular-nums">-' + formatINR(totals.discount) + '</span></div>' : '') +
                '<div style="display:flex;justify-content:space-between;"><span>GST (2.5% CGST + 2.5% SGST)</span><span class="tabular-nums">' + formatINR(totals.tax) + '</span></div>' +
                (state.posOrderType === 'dine-in' ? (
                  '<div style="display:flex;justify-content:space-between;align-items:center;">' +
                    '<label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">' +
                      '<input id="pos-sc-toggle" type="checkbox"' + (state.posServiceCharge ? ' checked' : '') + ' />' +
                      '<span>Service Charge (5%)</span>' +
                    '</label>' +
                    '<span class="tabular-nums">' + formatINR(totals.service) + '</span>' +
                  '</div>'
                ) : '') +
                '<div style="display:flex;justify-content:space-between;align-items:baseline;padding-top:8px;margin-top:4px;border-top:1px dashed var(--term-ticket-edge);font-size:15px;font-weight:700;color:var(--term-ink-primary);">' +
                  '<span>PAYABLE</span>' +
                  '<span class="font-mono" style="font-size:18px;">' + formatINR(totals.total) + '</span>' +
                '</div>' +
              '</div>' +
              '<div class="pay-grid">' +
                ['upi', 'card', 'cash'].map(function (pm) {
                  return '<button class="pay-btn ' + (state.posPayment === pm ? 'active' : '') + '" data-pay="' + pm + '">' + pm.toUpperCase() + '</button>';
                }).join('') +
              '</div>' +
              '<button class="btn-accent" data-action="settle-kot" style="width:100%;" ' + (state.cart.length === 0 ? 'disabled' : '') + '>' +
                icon('printer', 16) +
                '<span class="tabular-nums">Settle ' + formatINR(totals.total) + ' &amp; Print KOT</span>' +
              '</button>' +
            '</div>' +
          '</aside>' +
        '</div>' +

        // Portrait Tablet / Phone Bottom Ticket Bar
        '<div class="mobile-ticket-bar">' +
          '<div>' +
            '<div class="font-mono" style="font-size:11px;color:var(--term-ink-muted);">KOT #HOS-2492 · ' + itemCount + ' items</div>' +
            '<div class="tabular-nums" style="font-size:16px;font-weight:700;color:var(--term-ink-primary);">' + formatINR(totals.total) + '</div>' +
          '</div>' +
          '<button class="btn-accent" data-action="open-ticket">' +
            icon('receipt', 16) +
            '<span>View Ticket</span>' +
          '</button>' +
        '</div>' +
      '</div>';
  }

  // --- Variant / Modifier Configuration Modal ---
  function renderConfigModal() {
    var item = state.configuringItem;
    if (!item) return '';
    var price = item.variants.length ? item.variants[state.configVariantIdx].price : item.price;
    item.modifiers.forEach(function (m) {
      if (state.configModifiers.indexOf(m.name) !== -1) price += m.price;
    });

    return '' +
      '<div class="modal-backdrop open" data-action="close-modal">' +
        '<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="config-title" onclick="event.stopPropagation()">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;padding-bottom:12px;border-bottom:1px solid var(--border-hairline);">' +
            '<div style="display:flex;align-items:center;gap:10px;">' +
              '<span class="fssai-mark ' + (item.isVeg ? 'veg' : 'nonveg') + '"></span>' +
              '<div><h3 id="config-title" style="margin:0;font-size:16px;font-weight:700;">' + escapeHtml(item.name) + '</h3><span class="font-mono" style="font-size:11px;color:var(--ink-muted);">' + item.prepMins + 'm prep time</span></div>' +
            '</div>' +
            '<button class="control-btn" data-action="close-modal" aria-label="Close modal">' + icon('x', 16) + '</button>' +
          '</div>' +
          '<div style="margin:16px 0;display:flex;flex-direction:column;gap:14px;">' +
            (item.variants.length ? (
              '<div>' +
                '<div style="font-size:12px;font-weight:700;margin-bottom:8px;">Select Portion</div>' +
                '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">' +
                  item.variants.map(function (v, idx) {
                    var active = idx === state.configVariantIdx;
                    return '<button data-variant-idx="' + idx + '" style="min-height:44px;padding:0 12px;border-radius:8px;border:1px solid ' + (active ? 'var(--accent-primary)' : 'var(--border-hairline)') + ';background:' + (active ? 'var(--accent-tint)' : 'var(--bg-surface)') + ';display:flex;justify-content:space-between;align-items:center;font-size:12px;font-weight:600;">' +
                      '<span>' + escapeHtml(v.name) + '</span><span class="tabular-nums">₹' + v.price + '</span>' +
                    '</button>';
                  }).join('') +
                '</div>' +
              '</div>'
            ) : '') +
            (item.modifiers.length ? (
              '<div>' +
                '<div style="font-size:12px;font-weight:700;margin-bottom:8px;">Add-ons</div>' +
                '<div style="display:flex;flex-direction:column;gap:6px;">' +
                  item.modifiers.map(function (m) {
                    var checked = state.configModifiers.indexOf(m.name) !== -1;
                    return '<label style="min-height:44px;padding:0 12px;border-radius:8px;border:1px solid var(--border-hairline);display:flex;justify-content:space-between;align-items:center;font-size:13px;cursor:pointer;">' +
                      '<span style="display:flex;align-items:center;gap:8px;"><input type="checkbox" data-mod-name="' + escapeHtml(m.name) + '"' + (checked ? ' checked' : '') + ' />' + escapeHtml(m.name) + '</span>' +
                      '<span class="tabular-nums" style="font-weight:600;">+₹' + m.price + '</span>' +
                    '</label>';
                  }).join('') +
                '</div>' +
              '</div>'
            ) : '') +
          '</div>' +
          '<div style="display:flex;align-items:center;justify-content:space-between;padding-top:12px;border-top:1px dashed var(--border-hairline);">' +
            '<span class="tabular-nums" style="font-size:15px;font-weight:700;">Total: ' + formatINR(price) + '</span>' +
            '<button class="btn-accent" data-action="confirm-config">Add to Ticket</button>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  function renderKdsColumn(col, title, bumpLabel) {
    var tickets = state.kdsTickets.filter(function (t) { return t.col === col; });
    return '<section class="kds-col ' + col + '" aria-label="' + title + '">' +
      '<div class="kds-col-head"><span>' + title + '</span><span class="kds-col-count tabular-nums">' + tickets.length + '</span></div>' +
      '<div class="kds-col-body">' +
        (tickets.length === 0
          ? '<div class="kds-empty">Pass is clear</div>'
          : tickets.map(function (t) {
              return '<article class="kds-ticket' + (t.late ? ' late' : '') + '">' +
                '<div class="kds-ticket-top">' +
                  '<div class="kds-table">' + t.table + '</div>' +
                  '<div class="kds-age tabular-nums">' + t.age + '</div>' +
                '</div>' +
                '<div class="kds-kot">' + t.kot + '</div>' +
                '<ul class="kds-lines">' +
                  t.items.map(function (line) {
                    return '<li><span class="kds-qty tabular-nums">' + line.qty + '</span><span>' + escapeHtml(line.name) +
                      (line.note ? '<span class="kds-note">' + escapeHtml(line.note) + '</span>' : '') +
                    '</span></li>';
                  }).join('') +
                '</ul>' +
                '<button class="kds-bump" data-kds-bump="' + t.id + '">' + bumpLabel + '</button>' +
              '</article>';
            }).join('')) +
      '</div>' +
    '</section>';
  }

  function renderKds() {
    return '<div class="kds-shell">' +
      '<div class="kds-bar">' +
        '<div>' +
          '<div class="kds-kicker">Hot line · Royal Amber</div>' +
          '<h1 class="kds-title">Kitchen pass</h1>' +
        '</div>' +
        '<div class="kds-clock tabular-nums">13:42<span>Service clock</span></div>' +
      '</div>' +
      '<div class="kds-board">' +
        renderKdsColumn('new', 'New', 'Start') +
        renderKdsColumn('prep', 'Preparing', 'Ready') +
        renderKdsColumn('ready', 'Ready', 'Bump') +
        '<aside class="kds-col eighty" aria-label="86 list">' +
          '<div class="kds-col-head"><span>86 list</span><span class="kds-col-count tabular-nums">' + state.eightySix.length + '</span></div>' +
          '<div class="kds-col-body">' +
            (state.eightySix.length === 0
              ? '<div class="kds-empty">No dishes are 86’d</div>'
              : state.eightySix.map(function (item) {
                  return '<div class="kds-86-item">' +
                    '<div style="min-width:0;">' +
                      '<div class="kds-86-name">' + escapeHtml(item.name) + '</div>' +
                      '<div class="kds-86-meta">' + escapeHtml(item.reason) + ' · since ' + item.since + '</div>' +
                    '</div>' +
                    '<button class="kds-restore" data-unsix="' + item.id + '">Restore</button>' +
                  '</div>';
                }).join('')) +
          '</div>' +
        '</aside>' +
      '</div>' +
    '</div>';
  }

  // --- Master Render & Event Delegation ---
  var SETUP_CAPS = [
    { id: 'dine-in', name: 'Dine-in tables', line: 'Turns on the floor plan and bills at the table.', modules: ['Floor and tables'] },
    { id: 'counter', name: 'Counter / QSR', line: 'Turns on a counter register, with no floor plan.', modules: ['Counter register'] },
    { id: 'delivery', name: 'Takeaway and delivery', line: 'Turns on takeaway and delivery tickets.', modules: ['Takeaway and delivery'] },
    { id: 'bar', name: 'Bar', line: 'Turns on the bar station on the pass.', modules: ['Bar'] },
    { id: 'rooms', name: 'Rooms', line: 'Turns on the front desk and stays.', modules: ['Rooms and front desk'], locked: true },
    { id: 'cloud', name: 'Cloud kitchen', line: 'Turns on a delivery kitchen with no dining room.', modules: ['Delivery kitchen'] }
  ];
  var SETUP_PRESETS = [
    { id: 'fine-dining', name: 'Fine dining', caps: ['dine-in', 'bar'] },
    { id: 'cafe', name: 'Cafe', caps: ['dine-in', 'counter', 'delivery'] },
    { id: 'qsr', name: 'QSR', caps: ['counter', 'delivery'] },
    { id: 'cloud', name: 'Cloud kitchen', caps: ['cloud', 'delivery'] },
    { id: 'with-rooms', name: 'Restaurant with rooms', caps: ['dine-in', 'delivery', 'bar', 'rooms'] }
  ];

  function setupAllowedCaps(ids) {
    return ids.filter(function (id) {
      var cap = SETUP_CAPS.find(function (item) { return item.id === id; });
      return cap && !cap.locked;
    });
  }

  function renderSetupFocus(key) {
    render();
    if (!key) return;
    var el = document.querySelector('[data-setup-focus="' + key + '"]');
    if (el) el.focus();
  }

  function applySetupPreset(id) {
    var preset = SETUP_PRESETS.find(function (item) { return item.id === id; });
    if (!preset) return;
    state.businessProfile.capabilities = setupAllowedCaps(preset.caps);
    state.setupPreset = id;
    state.setupCapError = false;
  }

  function toggleCapability(id, on) {
    var cap = SETUP_CAPS.find(function (item) { return item.id === id; });
    if (!cap || cap.locked) return;
    var caps = state.businessProfile.capabilities.filter(function (item) { return item !== id; });
    if (on) {
      caps.push(id);
      if (id === 'cloud') caps = caps.filter(function (item) { return item !== 'dine-in' && item !== 'counter'; });
      if (id === 'dine-in' || id === 'counter') caps = caps.filter(function (item) { return item !== 'cloud'; });
    }
    state.businessProfile.capabilities = caps;
    state.setupPreset = '';
    state.setupCapError = caps.length === 0;
  }

  function renderSetup() {
    var steps = ['Business', 'Outlet', 'Floor', 'Tax', 'Menu', 'Printers', 'Staff', 'Review'];
    var step = state.setupStep;
    var rail = steps.map(function (label, index) {
      var current = index + 1 === step;
      var reachable = index < 2;
      var body = reachable
        ? '<button type="button" data-action="setup-goto" data-step="' + (index + 1) + '" data-setup-focus="step-' + (index + 1) + '"><span class="setup-index tabular-nums">' + (index + 1) + '</span><span>' + label + '</span></button>'
        : '<span class="setup-index tabular-nums">' + (index + 1) + '</span><span>' + label + '</span>';
      return '<li' + (current ? ' aria-current="step"' : '') + '>' + body + '</li>';
    }).join('');
    var presets = SETUP_PRESETS.map(function (preset) {
      var on = state.setupPreset === preset.id;
      return '<button type="button" class="setup-preset' + (on ? ' is-on' : '') + '" data-action="setup-preset" data-preset="' + preset.id + '" data-setup-focus="preset-' + preset.id + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + preset.name + '</button>';
    }).join('');
    var caps = state.businessProfile.capabilities;
    var choices = SETUP_CAPS.map(function (cap) {
      var checked = caps.indexOf(cap.id) !== -1;
      var lock = cap.locked
        ? '<span class="setup-lock" id="lock-' + cap.id + '">Available on Growth. <a href="#setup-upgrade" data-action="setup-upgrade">Upgrade</a></span>'
        : '';
      return '<label class="setup-choice' + (cap.locked ? ' is-locked' : '') + '">' +
        '<input type="checkbox" data-cap="' + cap.id + '" data-setup-focus="cap-' + cap.id + '"' +
          (checked ? ' checked' : '') +
          (cap.locked ? ' disabled aria-describedby="lock-' + cap.id + '"' : '') +
        ' />' +
        '<span><strong>' + cap.name + '</strong><span class="setup-hint">' + cap.line + '</span>' + lock + '</span>' +
      '</label>';
    }).join('');
    var modules = [];
    SETUP_CAPS.forEach(function (cap) {
      if (caps.indexOf(cap.id) === -1) return;
      cap.modules.forEach(function (mod) {
        if (modules.indexOf(mod) === -1) modules.push(mod);
      });
    });
    var summary = modules.length
      ? '<ul>' + modules.map(function (mod) { return '<li>' + mod + '</li>'; }).join('') + '</ul>'
      : '<p class="setup-hint">No modules yet.</p>';
    var cloudNote = caps.indexOf('cloud') !== -1
      ? '<p class="setup-note" id="cloud-note">A cloud kitchen has no dining room, so Dine-in tables and Counter are turned off. Delivery can stay on.</p>'
      : '';
    var capError = state.setupCapError
      ? '<p class="setup-error" role="alert">Tick at least one. The desk needs a way to serve.</p>'
      : '';
    var outletError = state.setupOutletError
      ? '<p class="setup-error" role="alert">Add the street address. This step is not kept without it.</p>'
      : '';
    var biz = state.businessProfile;
    var outlet = state.outletProfile;
    var stepBody = step === 1
      ? '<p class="setup-kicker">Business · Starter plan</p>' +
        '<h1>Open the house</h1>' +
        '<p class="setup-lead">The name on the bill, and everything this outlet actually runs. A house can be more than one.</p>' +
        '<form class="setup-form">' +
          '<label>Trading name<input name="trading" data-setup-focus="trading" autocomplete="organization" value="' + biz.tradingName + '" /></label>' +
          '<label>Legal name<input name="legal" autocomplete="organization" value="' + biz.legalName + '" /></label>' +
          '<label>GSTIN<input name="gstin" class="tabular-nums" autocapitalize="characters" spellcheck="false" value="' + biz.gstin + '" aria-describedby="gstin-hint" />' +
            '<span id="gstin-hint" class="setup-hint">15 characters. Two digits, then PAN, entity, Z, and a check character.</span></label>' +
          '<label>FSSAI<input name="fssai" class="tabular-nums" inputmode="numeric" placeholder="14 digits" value="' + biz.fssai + '" aria-describedby="fssai-hint" />' +
            '<span id="fssai-hint" class="setup-hint">14 digits from the licence. Leave it blank only if you are still applying.</span></label>' +
          '<div class="setup-presets" role="group" aria-label="Presets">' + presets + '</div>' +
          '<p class="setup-hint">A preset only ticks boxes. Change a box and the highlight clears.</p>' +
          '<fieldset>' +
            '<legend>What do you run here?</legend>' +
            choices +
          '</fieldset>' +
          cloudNote +
          capError +
          '<section class="setup-summary" aria-live="polite" aria-label="Modules this selection turns on">' +
            '<h2>Turns on</h2>' + summary +
          '</section>' +
          '<div class="setup-actions"><button type="button" class="setup-continue" data-action="setup-continue" data-setup-focus="setup-continue">Continue</button></div>' +
        '</form>'
      : '<p class="setup-kicker">Outlet · Step 2</p>' +
        '<h1>Open the house</h1>' +
        '<p class="setup-lead">Where this outlet sits, when the pass opens, and how the bill counts money.</p>' +
        '<form class="setup-form">' +
          '<label>Address<textarea name="address" data-setup-focus="address" rows="3" aria-describedby="address-hint">' + outlet.address + '</textarea>' +
            '<span id="address-hint" class="setup-hint">Street, area, and city. This is the outlet on the bill.</span></label>' +
          outletError +
          '<div class="setup-hours">' +
            '<label>Opens<input type="time" name="opens" value="' + outlet.opens + '" /></label>' +
            '<label>Closes<input type="time" name="closes" value="' + outlet.closes + '" /></label>' +
          '</div>' +
          '<label>Currency<select name="currency">' +
            ['INR', 'USD', 'EUR'].map(function (code) {
              return '<option value="' + code + '"' + (outlet.currency === code ? ' selected' : '') + '>' + code + '</option>';
            }).join('') +
          '</select></label>' +
          '<label>Timezone<select name="timezone">' +
            ['Asia/Kolkata', 'Asia/Dubai', 'Europe/London'].map(function (zone) {
              return '<option value="' + zone + '"' + (outlet.timezone === zone ? ' selected' : '') + '>' + zone + '</option>';
            }).join('') +
          '</select></label>' +
          '<div class="setup-actions">' +
            '<button type="button" class="setup-back" data-action="setup-back" data-setup-focus="setup-back">Back</button>' +
            '<button type="button" class="setup-continue" data-action="setup-continue" data-setup-focus="setup-continue">Continue</button>' +
          '</div>' +
        '</form>';
    return '<div class="setup-shell">' +
      '<nav class="setup-rail" aria-label="Setup progress">' +
        '<p class="setup-count">Step <span class="tabular-nums">' + step + '</span> of <span class="tabular-nums">8</span></p>' +
        '<div class="setup-meter" aria-hidden="true"><span style="width:' + (step * 12.5) + '%"></span></div>' +
        '<ol>' + rail + '</ol>' +
      '</nav>' +
      '<main class="setup-main">' + stepBody + '</main>' +
    '</div>';
  }

  function onSetupClick(e) {
    var actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;
    var action = actionEl.getAttribute('data-action');
    if (action === 'setup-upgrade') {
      e.preventDefault();
      showToast('Starter plan', 'Rooms unlocks on Growth. This sample stays on Starter.');
      return;
    }
    if (action === 'setup-preset') {
      applySetupPreset(actionEl.getAttribute('data-preset'));
      renderSetupFocus('preset-' + state.setupPreset);
      return;
    }
    if (action === 'setup-goto') {
      var next = Number(actionEl.getAttribute('data-step'));
      if (next === 2 && !state.businessProfile.capabilities.length) {
        state.setupStep = 1;
        state.setupCapError = true;
        renderSetupFocus('setup-continue');
        return;
      }
      state.setupStep = next;
      renderSetupFocus(next === 2 ? 'address' : 'trading');
      return;
    }
    if (action === 'setup-back') {
      state.setupStep = 1;
      renderSetupFocus('trading');
      return;
    }
    if (action === 'setup-continue') {
      if (state.setupStep === 1) {
        if (!state.businessProfile.capabilities.length) {
          state.setupCapError = true;
          renderSetupFocus('setup-continue');
          return;
        }
        state.setupCapError = false;
        state.setupStep = 2;
        renderSetupFocus('address');
        return;
      }
      if (!state.outletProfile.address.trim()) {
        state.setupOutletError = true;
        renderSetupFocus('address');
        return;
      }
      state.setupOutletError = false;
      showToast('Sample only', 'Outlet kept in this sample. The desk is not wired yet.');
    }
  }

  function render() {
    var root = document.getElementById('app');
    if (!root) return;
    if (state.view === 'setup') {
      root.className = 'setup-root';
      root.innerHTML = renderSetup();
      return;
    }
    root.className = 'app-shell';
    var viewClass = state.view === 'pos' ? 'is-terminal' : (state.view === 'kds' ? 'is-kitchen' : '');
    var viewHtml = state.view === 'pos' ? renderPos() : (state.view === 'kds' ? renderKds() : renderDashboard());
    root.innerHTML =
      renderSidebar() +
      '<div class="main-column">' +
        renderHeader() +
        '<main class="viewport ' + viewClass + '">' +
          viewHtml +
        '</main>' +
      '</div>' +
      renderConfigModal();

    bindInputs();
    syncOverlays();
  }

  var overlayPrev = { sidebar: false, ticket: false, modal: false };

  function syncOverlays() {
    var sidebar = document.querySelector('.sidebar');
    var main = document.querySelector('.main-column');
    var ticket = document.querySelector('.pos-ticket-rail');
    var narrowNav = window.matchMedia('(max-width: 768px)').matches;
    var narrowTicket = window.matchMedia('(max-width: 899px)').matches;
    var modalOpen = !!state.configuringItem;

    if (sidebar) {
      if (modalOpen || (narrowNav && !state.sidebarOpen)) sidebar.setAttribute('inert', '');
      else sidebar.removeAttribute('inert');
      if (narrowNav && state.sidebarOpen) {
        sidebar.setAttribute('role', 'dialog');
        sidebar.setAttribute('aria-modal', 'true');
      } else {
        sidebar.setAttribute('role', 'navigation');
        sidebar.removeAttribute('aria-modal');
      }
    }
    if (main) {
      if (modalOpen || (narrowNav && state.sidebarOpen)) main.setAttribute('inert', '');
      else main.removeAttribute('inert');
    }
    if (ticket) {
      if (narrowTicket && !state.mobileTicketOpen) ticket.setAttribute('inert', '');
      else ticket.removeAttribute('inert');
    }

    if (state.sidebarOpen && narrowNav && !overlayPrev.sidebar) {
      var closeNav = document.querySelector('.sidebar-close-btn');
      if (closeNav) closeNav.focus();
    } else if (!state.sidebarOpen && overlayPrev.sidebar) {
      var menuBtn = document.querySelector('.mobile-menu-btn');
      if (menuBtn) menuBtn.focus();
    }
    if (state.mobileTicketOpen && narrowTicket && !overlayPrev.ticket) {
      var closeTicket = document.querySelector('.ticket-dismiss');
      if (closeTicket) closeTicket.focus();
    }
    if (modalOpen && !overlayPrev.modal) {
      var closeModal = document.querySelector('[aria-label="Close modal"]');
      if (closeModal) closeModal.focus();
    }
    overlayPrev.sidebar = !!(state.sidebarOpen && narrowNav);
    overlayPrev.ticket = !!(state.mobileTicketOpen && narrowTicket);
    overlayPrev.modal = modalOpen;
  }

  function trapTab(e, root) {
    if (!root) return;
    var nodes = root.querySelectorAll('button:not([disabled]), input:not([disabled]), select, textarea, a[href]');
    if (!nodes.length) return;
    var first = nodes[0];
    var last = nodes[nodes.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function bindInputs() {
    var gSearch = document.getElementById('global-search');
    if (gSearch) {
      gSearch.addEventListener('input', function (e) {
        state.globalSearch = e.target.value;
        var pos = e.target.selectionStart;
        render();
        var next = document.getElementById('global-search');
        if (next) { next.focus(); next.setSelectionRange(pos, pos); }
      });
    }

    var outletSel = document.getElementById('outlet-select');
    if (outletSel) {
      outletSel.addEventListener('change', function (e) {
        state.selectedOutlet = e.target.value;
        var found = OUTLETS.find(function (o) { return o.id === state.selectedOutlet; });
        showToast('Outlet Switched', found ? found.name : state.selectedOutlet);
        render();
      });
    }

    var posTableSel = document.getElementById('pos-table-select');
    if (posTableSel) {
      posTableSel.addEventListener('change', function (e) {
        state.posTable = e.target.value;
        render();
      });
    }

    var posSearch = document.getElementById('pos-search-input');
    if (posSearch) {
      posSearch.addEventListener('input', function (e) {
        state.posSearch = e.target.value;
        var pos = e.target.selectionStart;
        render();
        var next = document.getElementById('pos-search-input');
        if (next) { next.focus(); next.setSelectionRange(pos, pos); }
      });
    }

    var couponIn = document.getElementById('pos-coupon-input');
    if (couponIn) {
      couponIn.addEventListener('input', function (e) {
        state.posCouponCode = e.target.value;
      });
    }

    var scToggle = document.getElementById('pos-sc-toggle');
    if (scToggle) {
      scToggle.addEventListener('change', function (e) {
        state.posServiceCharge = !!e.target.checked;
        render();
      });
    }

    var gName = document.getElementById('pos-guest-name');
    if (gName) gName.addEventListener('input', function (e) { state.posGuestName = e.target.value; });
    var gPhone = document.getElementById('pos-guest-phone');
    if (gPhone) gPhone.addEventListener('input', function (e) { state.posGuestPhone = e.target.value; });
  }

  document.addEventListener('change', function (e) {
    if (state.view !== 'setup') return;
    var cap = e.target.getAttribute && e.target.getAttribute('data-cap');
    if (cap) {
      toggleCapability(cap, e.target.checked);
      renderSetupFocus('cap-' + cap);
      return;
    }
    if (e.target.name === 'currency') state.outletProfile.currency = e.target.value;
    if (e.target.name === 'timezone') state.outletProfile.timezone = e.target.value;
  });

  document.addEventListener('input', function (e) {
    if (state.view !== 'setup' || !e.target.name) return;
    var biz = { trading: 'tradingName', legal: 'legalName', gstin: 'gstin', fssai: 'fssai' };
    if (biz[e.target.name]) state.businessProfile[biz[e.target.name]] = e.target.value;
    if (e.target.name === 'address') {
      state.outletProfile.address = e.target.value;
      if (state.setupOutletError && e.target.value.trim()) state.setupOutletError = false;
    }
    if (e.target.name === 'opens') state.outletProfile.opens = e.target.value;
    if (e.target.name === 'closes') state.outletProfile.closes = e.target.value;
  });

  document.addEventListener('click', function (e) {
    if (state.view === 'setup') {
      onSetupClick(e);
      return;
    }
    var target = e.target.closest('[data-action], [data-nav], [data-demo-nav], [data-role], [data-chart], [data-advance], [data-order-type], [data-pos-cat], [data-add-item], [data-qty-key], [data-pay], [data-variant-idx], [data-mod-name], [data-kds-bump], [data-unsix]');
    if (!target) {
      if (state.roleDropdownOpen || state.notifOpen) {
        state.roleDropdownOpen = false;
        state.notifOpen = false;
        render();
      }
      return;
    }

    var action = target.getAttribute('data-action');
    if (action === 'open-sidebar') { state.sidebarOpen = true; render(); return; }
    if (action === 'close-sidebar') { state.sidebarOpen = false; render(); return; }
    if (action === 'toggle-role') { state.roleDropdownOpen = !state.roleDropdownOpen; state.notifOpen = false; render(); return; }
    if (action === 'toggle-notif') { state.notifOpen = !state.notifOpen; state.roleDropdownOpen = false; render(); return; }
    if (action === 'toggle-term-theme') { state.terminalTheme = state.terminalTheme === 'light' ? 'dark' : 'light'; render(); return; }
    if (action === 'toggle-veg') { state.posVegOnly = !state.posVegOnly; render(); return; }
    if (action === 'open-ticket') { state.mobileTicketOpen = true; render(); return; }
    if (action === 'close-ticket') { state.mobileTicketOpen = false; render(); return; }
    if (action === 'clear-cart') { state.cart = []; state.posAppliedDiscountPct = 0; render(); return; }
    if (action === 'close-modal') { state.configuringItem = null; render(); return; }
    if (action === 'apply-coupon') {
      var code = state.posCouponCode.trim().toUpperCase();
      if (code === 'FESTIVE15') {
        state.posAppliedDiscountPct = 15;
        showToast('Coupon Applied', 'FESTIVE15 · 15% discount active');
      } else if (code === 'ROYAL10') {
        state.posAppliedDiscountPct = 10;
        showToast('Coupon Applied', 'ROYAL10 · 10% discount active');
      } else {
        showToast('Try FESTIVE15', 'Demo coupon FESTIVE15 gives 15% off.');
      }
      render();
      return;
    }
    if (action === 'settle-kot') {
      var totals = cartTotals();
      var nextNum = '#HOS-' + (2492 + state.orders.length);
      state.orders.unshift({
        id: 'ord-' + Date.now(),
        number: nextNum,
        channel: state.posOrderType === 'dine-in' ? 'Dine-in' : (state.posOrderType === 'takeaway' ? 'Takeaway' : 'Delivery'),
        table: state.posOrderType === 'dine-in' ? state.posTable : '—',
        customer: state.posGuestName || 'Walk-in Guest',
        items: state.cart.map(function (c) { return c.qty + 'x ' + c.item.name; }).join(', '),
        total: totals.total,
        pay: state.posPayment.toUpperCase(),
        status: 'preparing',
        elapsed: '01m'
      });
      state.cart = [];
      state.posAppliedDiscountPct = 0;
      state.mobileTicketOpen = false;
      showToast('KOT Printed & Settled', nextNum + ' dispatched to Kitchen Pass.');
      render();
      return;
    }
    if (action === 'confirm-config' && state.configuringItem) {
      var item = state.configuringItem;
      var variant = item.variants.length ? item.variants[state.configVariantIdx] : null;
      var unitPrice = variant ? variant.price : item.price;
      item.modifiers.forEach(function (m) {
        if (state.configModifiers.indexOf(m.name) !== -1) unitPrice += m.price;
      });
      var key = item.id + '|' + (variant ? variant.name : '') + '|' + state.configModifiers.slice().sort().join(',');
      var existing = state.cart.find(function (c) { return c.key === key; });
      if (existing) {
        existing.qty += 1;
      } else {
        state.cart.push({ key: key, item: item, variant: variant ? variant.name : '', modifiers: state.configModifiers.slice(), unitPrice: unitPrice, qty: 1 });
      }
      state.configuringItem = null;
      render();
      return;
    }

    var bumpId = target.getAttribute('data-kds-bump');
    if (bumpId) {
      var flow = { new: 'prep', prep: 'ready' };
      var ticket = state.kdsTickets.find(function (t) { return t.id === bumpId; });
      if (ticket) {
        if (ticket.col === 'ready') {
          state.kdsTickets = state.kdsTickets.filter(function (t) { return t.id !== bumpId; });
          showToast('Bumped', ticket.kot + ' left the pass');
        } else {
          ticket.col = flow[ticket.col] || ticket.col;
          showToast('Pass moved', ticket.table + ' is ' + (ticket.col === 'prep' ? 'on the fire' : 'ready to run'));
        }
        render();
      }
      return;
    }

    var unsix = target.getAttribute('data-unsix');
    if (unsix) {
      var restored = state.eightySix.find(function (item) { return item.id === unsix; });
      state.eightySix = state.eightySix.filter(function (item) { return item.id !== unsix; });
      if (restored) showToast('Back on the menu', restored.name + ' is no longer 86’d');
      render();
      return;
    }

    var nav = target.getAttribute('data-nav');
    if (nav) {
      state.view = nav;
      state.sidebarOpen = false;
      state.roleDropdownOpen = false;
      state.notifOpen = false;
      render();
      return;
    }

    var demoNav = target.getAttribute('data-demo-nav');
    if (demoNav) {
      showToast('Sample Scope', demoNav + ' is outside this 2-screen sample slice.');
      return;
    }

    var roleId = target.getAttribute('data-role');
    if (roleId) {
      state.selectedRoleId = roleId;
      state.roleDropdownOpen = false;
      showToast('Profile Switched', 'Active role: ' + currentRole().roleLabel);
      render();
      return;
    }

    var chart = target.getAttribute('data-chart');
    if (chart) { state.chartRange = chart; render(); return; }

    var advId = target.getAttribute('data-advance');
    if (advId) {
      var seq = ['pending', 'preparing', 'ready', 'served', 'completed'];
      var ord = state.orders.find(function (o) { return o.id === advId; });
      if (ord) {
        var idx = seq.indexOf(ord.status);
        if (idx >= 0 && idx < seq.length - 1) {
          ord.status = seq[idx + 1];
          showToast('Ticket Updated', ord.number + ' moved to ' + ord.status.toUpperCase());
          render();
        }
      }
      return;
    }

    var otype = target.getAttribute('data-order-type');
    if (otype) { state.posOrderType = otype; render(); return; }

    var cat = target.getAttribute('data-pos-cat');
    if (cat) { state.posCategory = cat; render(); return; }

    var addId = target.getAttribute('data-add-item');
    if (addId) {
      var mItem = MENU_ITEMS.find(function (m) { return m.id === addId; });
      if (mItem) {
        if (mItem.variants.length || mItem.modifiers.length) {
          state.configuringItem = mItem;
          state.configVariantIdx = 0;
          state.configModifiers = [];
          render();
        } else {
          var ex = state.cart.find(function (c) { return c.key === mItem.id; });
          if (ex) ex.qty += 1;
          else state.cart.push({ key: mItem.id, item: mItem, variant: '', modifiers: [], unitPrice: mItem.price, qty: 1 });
          render();
        }
      }
      return;
    }

    var qtyKey = target.getAttribute('data-qty-key');
    if (qtyKey) {
      var delta = parseInt(target.getAttribute('data-qty-delta'), 10);
      var cItem = state.cart.find(function (c) { return c.key === qtyKey; });
      if (cItem) {
        cItem.qty += delta;
        if (cItem.qty <= 0) {
          state.cart = state.cart.filter(function (c) { return c.key !== qtyKey; });
        }
        render();
      }
      return;
    }

    var pay = target.getAttribute('data-pay');
    if (pay) { state.posPayment = pay; render(); return; }

    var vIdx = target.getAttribute('data-variant-idx');
    if (vIdx !== null) { state.configVariantIdx = parseInt(vIdx, 10); render(); return; }

    var modName = target.getAttribute('data-mod-name');
    if (modName) {
      if (state.configModifiers.indexOf(modName) !== -1) {
        state.configModifiers = state.configModifiers.filter(function (x) { return x !== modName; });
      } else {
        state.configModifiers.push(modName);
      }
      render();
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Tab') {
      var trapRoot = null;
      if (state.configuringItem) trapRoot = document.querySelector('.modal-card');
      else if (state.sidebarOpen && window.matchMedia('(max-width: 768px)').matches) trapRoot = document.querySelector('.sidebar');
      else if (state.mobileTicketOpen && window.matchMedia('(max-width: 899px)').matches) trapRoot = document.querySelector('.pos-ticket-rail');
      if (trapRoot) trapTab(e, trapRoot);
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      var el = document.getElementById('global-search');
      if (el) el.focus();
    }
    if (e.key === 'Escape') {
      state.sidebarOpen = false;
      state.roleDropdownOpen = false;
      state.notifOpen = false;
      state.mobileTicketOpen = false;
      state.configuringItem = null;
      render();
    }
  });

  (function applyPreviewHash() {
    var h = (location.hash || '').replace(/^#/, '');
    if (!h) return;
    if (h.indexOf('setup') !== -1) state.view = 'setup';
    else if (h.indexOf('kds') !== -1) state.view = 'kds';
    else if (h.indexOf('pos') !== -1 || h.indexOf('ticket') !== -1 || h.indexOf('modal') !== -1) state.view = 'pos';
    if (h.indexOf('dark') !== -1) state.terminalTheme = 'dark';
    if (h.indexOf('drawer') !== -1) state.sidebarOpen = true;
    if (h.indexOf('ticket') !== -1) state.mobileTicketOpen = true;
    if (h.indexOf('modal') !== -1) {
      state.configuringItem = MENU_ITEMS[0];
      state.configVariantIdx = 1;
      state.configModifiers = ['Extra Mint Chutney'];
    }
    if (h.indexOf('empty') !== -1) state.globalSearch = 'zzzz-none';
  })();

  render();

  if ((location.hash || '').indexOf('scrolled') !== -1) {
    var vp = document.querySelector('.viewport');
    if (vp) vp.scrollTop = 420;
  }
})();
